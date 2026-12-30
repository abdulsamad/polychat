// Run with: pnpm test mock-model
// The scripted models go through the app's real tool loop and stream handling. Nothing may be fetched.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { ChatStreamPart } from 'utils';
import { getMockModelId, mockScenarios, type MockScenario } from 'utils/src/mock-model';
import { fetchProviderModels, isProviderKeyRejected } from '@/hooks/useByokModelAvailability';
import { streamByokText } from './byok-providers';
import { readReplyPart } from './reply-stream';

type Options = Parameters<typeof streamByokText>[0];

const originalFetch = globalThis.fetch;
let fetched: string[] = [];

beforeEach(() => {
  fetched = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    throw new Error('The mock must not use the network');
  }) as typeof fetch;
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
});

afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = originalFetch;
  assert.deepEqual(fetched, []);
});

const ask = (scenario: MockScenario, options: Partial<Options> = {}) =>
  streamByokText({
    today: '2026-12-30',
    readsPdfs: true,
    model: getMockModelId(options.provider ?? 'openai', scenario),
    provider: 'openai',
    apiKey: 'mock',
    profile: 'normal',
    language: 'en' as Options['language'],
    prompt: 'Hello',
    ...options,
  });

/** Runs the timers that the work waits for until it is done. */
const finish = async <T>(work: Promise<T>, tickMs = 1000) => {
  let isDone = false;
  const settled = work.finally(() => {
    isDone = true;
  });
  settled.catch(() => {});
  while (!isDone) {
    mock.timers.tick(tickMs);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return settled;
};

const readAll = async (stream: ReadableStream<ChatStreamPart>) => {
  const parts: ChatStreamPart[] = [];
  for await (const part of stream as unknown as AsyncIterable<ChatStreamPart>) parts.push(part);
  return parts;
};

const run = async (scenario: MockScenario, options?: Partial<Options>, tickMs?: number) =>
  finish(readAll(await ask(scenario, options)), tickMs);

const textOf = (parts: ChatStreamPart[]) =>
  parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
const errorsOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'error' ? [part.error] : []));

for (const scenario of ['plain', 'long', 'slow'] as const) {
  test(`${scenario}: the text arrives in parts and ends with its usage`, async () => {
    const parts = await run(scenario);
    assert.deepEqual(errorsOf(parts), []);
    assert.ok(parts.filter(({ type }) => type === 'text').length > 5);
    assert.ok(textOf(parts).length > (scenario === 'long' ? 3000 : 20));
    const metadata = parts.find((part) => part.type === 'metadata')?.metadata;
    // One for each word, after 20 for the prompt.
    const words = textOf(parts).match(/\S+/g)?.length ?? 0;
    assert.equal(metadata?.usage?.totalTokens, 20 + words);
    assert.equal(metadata?.finishReason, 'stop');
  });
}

test('thinking: it comes before the text and is counted', async () => {
  const parts = await run('thinking');
  const types = parts.map(({ type }) => type);
  assert.ok(types.includes('reasoning'));
  assert.ok(types.lastIndexOf('reasoning') < types.indexOf('reasoning-end'));
  assert.ok(types.indexOf('reasoning-end') < types.indexOf('text'));
  const metadata = parts.find((part) => part.type === 'metadata')?.metadata;
  const words = parts.map((part) => (part.type === 'reasoning' ? part.text : '')).join('');
  assert.equal(metadata?.usage?.reasoningTokens, words.match(/\S+/g)?.length);
});

test('reply-limit: the reply ends as one that was too long', async () => {
  const parts = await run('reply-limit');
  assert.deepEqual(errorsOf(parts), []);
  assert.ok(textOf(parts));
  const metadata = parts.find((part) => part.type === 'metadata')?.metadata;
  assert.equal(metadata?.finishReason, 'length');
});

test('tool-call: Python runs once, then the model answers', async () => {
  const ran: string[] = [];
  const parts = await run('tool-call', {
    python: {
      files: [],
      names: new Map(),
      run: async (code) => {
        ran.push(code);
        return { output: '42' };
      },
    },
  });
  assert.deepEqual(ran, ['print(6 * 7)']);
  assert.deepEqual(errorsOf(parts), []);
  assert.match(textOf(parts), /work that out\.\s+Python has run/);
  assert.equal(parts.filter(({ type }) => type === 'request').length, 2);
});

test('tool-call: without Python the reply says so', async () => {
  assert.match(textOf(await run('tool-call')), /no Python/);
});

/** Longer ticks would make every pause a long silence. */
const SHORT_TICK_MS = 20;

const searching: Partial<Options> = {
  provider: 'openrouter',
  modelConfig: { webSearch: true },
  webAccess: { search: true, links: false },
};

test('search: each search is told while it runs, and named and listed once it has', async () => {
  const parts = await run('search', searching, SHORT_TICK_MS);
  assert.deepEqual(errorsOf(parts), []);
  const web = parts.flatMap((part) =>
    part.type === 'web-activity'
      ? [part.activity ? `${part.activity}: ${part.detail}` : 'over']
      : part.type === 'search-query'
        ? [`searched: ${part.query}`]
        : part.type === 'source'
          ? ['source']
          : []
  );
  assert.deepEqual(web, [
    'search: latest update release date',
    'over',
    'searched: latest update release date',
    'source',
    'source',
    'search: latest update price',
    'over',
    'searched: latest update price',
    ...Array(9).fill('source'),
  ]);
});

test('quiet: a silence shows as thinking, never as a search, until something comes', async () => {
  const parts = await run('quiet', searching, SHORT_TICK_MS);
  assert.deepEqual(errorsOf(parts), []);
  const types = parts.map((part) =>
    part.type === 'web-activity' ? (part.activity ?? 'over') : part.type
  );
  assert.equal(types.filter((type) => type === 'thinking').length, 1);
  assert.ok(!types.includes('search'));
  assert.ok(types.indexOf('thinking') < types.indexOf('over'));
  assert.ok(types.indexOf('over') < types.indexOf('text'));
  assert.equal(parts.filter(({ type }) => type === 'source').length, 3);
});

test('quiet: a reply that was let go of without Stop leaves no timer that throws', async () => {
  const reader = (await ask('quiet', searching)).getReader();
  await finish(reader.read(), SHORT_TICK_MS);
  await reader.cancel();
  mock.timers.tick(10_000);
});

test('thinking: a pause after it has begun adds no second line', async () => {
  const parts = await run('thinking', searching, 3000);
  const begunAt = parts.findIndex(({ type }) => type === 'reasoning');
  assert.ok(begunAt >= 0);
  assert.ok(!parts.slice(begunAt).some(({ type }) => type === 'web-activity'));
});

test('quiet: with search off, or with a provider that tells, a silence shows nothing more', async () => {
  for (const options of [
    { provider: 'openrouter' },
    { ...searching, provider: 'anthropic' },
  ] as const) {
    const parts = await run('slow', options, SHORT_TICK_MS);
    assert.ok(!parts.some(({ type }) => type === 'web-activity'));
  }
});

test('rate-limit: it is retried, then the person is told to wait', async () => {
  const parts = await run('rate-limit');
  assert.deepEqual(errorsOf(parts), ['OpenAI is limiting requests. Wait a moment, then retry.']);
  // The SDK waits 2 and then 4 seconds. The clock starts at 0.
  assert.ok(Date.now() >= 6000);
});

test('bad-key: it is not retried, and the error names the provider the key was entered for', async () => {
  assert.deepEqual(errorsOf(await run('bad-key')), [
    'OpenAI rejected the API key. Check it in Settings.',
  ]);
  assert.ok(Date.now() < 2000);
  assert.deepEqual(errorsOf(await run('bad-key', { provider: 'mistral' })), [
    'Mistral rejected the API key. Check it in Settings.',
  ]);
});

test('cut-off: the text so far stays, and the error does not blame a key that worked', async () => {
  const parts = await run('cut-off');
  assert.equal(textOf(parts), 'The connection breaks right');
  assert.deepEqual(errorsOf(parts), ['OpenAI stopped before the reply was done. Try again.']);
  assert.equal(parts.at(-1)?.type, 'error');
});

test('silent: after some text, the idle limit ends the wait', async () => {
  const reader = (await ask('silent')).getReader();
  const parts: ChatStreamPart[] = [];
  const readToEnd = async () => {
    for (;;) {
      const read = await readReplyPart(reader);
      if ('stopped' in read) return read.stopped;
      if (read.done) return 'done';
      parts.push(read.value);
    }
  };
  assert.equal(await finish(readToEnd()), 'idle');
  assert.equal(textOf(parts), 'This reply stops in the middle of');
});

for (const scenario of ['slow', 'silent'] as const) {
  test(`${scenario}: Stop ends the reply's own stream`, async () => {
    const stop = new AbortController();
    const reader = (await ask(scenario, { signal: stop.signal })).getReader();
    const readToEnd = async () => {
      const parts: ChatStreamPart[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return parts;
        parts.push(value);
        if (value.type === 'text') stop.abort();
      }
    };
    const parts = await finish(readToEnd());
    assert.ok(stop.signal.aborted);
    assert.ok(!parts.some(({ type }) => type === 'metadata'));
  });
}

for (const provider of [
  'google',
  'openai',
  'anthropic',
  'mistral',
  'deepseek',
  'openrouter',
] as const) {
  test(`${provider}: the key lists every scenario, and each answers under its id`, async () => {
    assert.equal(await isProviderKeyRejected(provider, 'mock'), false);
    const models = await fetchProviderModels(provider, 'mock', new AbortController().signal);
    assert.deepEqual(
      models.map(({ name }) => name),
      Object.keys(mockScenarios).map((name) => getMockModelId(provider, name as MockScenario))
    );
    assert.ok(models.every((model) => model.provider === provider && model.type === 'text'));
    // With search on, as some providers' tools come from the real client.
    const parts = await run('plain', {
      provider,
      webAccess: { search: true, links: false },
      modelConfig: { webSearch: true } as Options['modelConfig'],
    });
    assert.match(textOf(parts), /scripted reply/);
    const metadata = parts.find((part) => part.type === 'metadata')?.metadata;
    assert.equal(metadata?.modelId, getMockModelId(provider, 'plain'));
  });
}
