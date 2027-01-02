// Runs a comparison with real effects, as in useCompareWorkspace.test.ts, on a faked provider.
import { resetStorage } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ClerkProvider } from '@clerk/react-router';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';

import { enqueuePersistence, waitForPersistence } from '@/store';
import { setSessionProviderKey } from '@/utils/byok-vault';
import {
  loseProviderCode,
  SLOW_LOAD_MS,
  slowProviderCode,
} from '@/utils/provider-code.test-helper';
import { isLoneWin } from '@/utils/compare-metrics';
import {
  deleteCompareRuns,
  getAnonymousWorkspaceAccount,
  getCompareRuns,
  getCompareVotes,
  type CompareSlotSettings,
  type ICompareRun,
  setActiveWorkspaceAccount,
} from '@/utils/storage';
import useCompareRun, { type CompareEntry, type CompareStartOptions } from './useCompareRun';

const listening = { addEventListener: () => {}, removeEventListener: () => {} };
const items = new Map<string, string>();
const storage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};
const document = { ...listening, nodeType: 9, nodeName: '#document', visibilityState: 'visible' };
const window = {
  ...listening,
  document,
  localStorage: storage,
  sessionStorage: storage,
  location: { pathname: '/compare', search: '', hash: '', href: 'http://localhost/compare' },
  HTMLIFrameElement: class {},
};
const requestAnimationFrame = (run: () => void) => setTimeout(run, 0);
Object.assign(globalThis, {
  window,
  document,
  localStorage: storage,
  sessionStorage: storage,
  requestAnimationFrame,
});

/** Nobody is signed in. */
const clerk = {
  loaded: true,
  status: 'ready',
  client: {},
  user: null,
  session: null,
  organization: null,
  load: async () => {},
  addListener: (listener: (resources: object) => void) => {
    listener({ client: {}, user: null, session: null, organization: null });
    return () => {};
  },
  on: (_event: string, callback: (status: string) => void, options?: { notify?: boolean }) => {
    if (options?.notify) callback('ready');
  },
  off: () => {},
  __internal_updateProps: () => {},
};
const container = { ...listening, nodeType: 1, tagName: 'DIV', ownerDocument: document };

const accountId = getAnonymousWorkspaceAccount();
let root: Root | undefined;
let page: ReturnType<typeof useCompareRun> | undefined;
/** What the panes were told of a column's settings, in order. */
let paneSettings: [string, CompareSlotSettings][] = [];
const Page = () => {
  page = useCompareRun({
    onSettingsChange: (columnId, settings) => paneSettings.push([columnId, settings]),
  });
  return null;
};

const reply = `data: ${JSON.stringify({
  id: 'gen-1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'm',
  choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello.' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10 },
})}\n\ndata: [DONE]\n\n`;

const until = async <T>(find: () => Promise<T | undefined> | T | undefined, what: string) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await delay(5)) {
    const found = await find();
    if (found) return found;
  }
  return assert.fail(`Never came: ${what}`);
};

const { fetch } = globalThis;
let sent = 0;
/** The output limits sent, in order, by model. */
let limits: [string, number | undefined][] = [];
/** Given the model, its own response in place of the usual one. */
let respond: ((model: string, signal?: AbortSignal | null) => Response | undefined) | undefined;
beforeEach(async () => {
  await waitForPersistence();
  await resetStorage();
  setActiveWorkspaceAccount(accountId);
  setSessionProviderKey(accountId, 'openrouter', 'sk-or-fake');
  sent = 0;
  limits = [];
  paneSettings = [];
  respond = undefined;
  globalThis.fetch = (async (url, init) => {
    if (!String(url).includes('/chat/completions')) return Response.json({ data: [] });
    sent += 1;
    const { model, max_tokens } = JSON.parse(String(init?.body));
    limits.push([model, max_tokens]);
    return (
      respond?.(model, init?.signal) ??
      new Response(reply, { headers: { 'content-type': 'text/event-stream' } })
    );
  }) as typeof globalThis.fetch;
});
afterEach(async () => {
  root?.unmount();
  root = page = undefined;
  await waitForPersistence();
  globalThis.fetch = fetch;
});

/** Opens the page and starts a comparison of these models. */
const begin = async (
  names: readonly string[],
  options?: CompareStartOptions,
  extra?: Partial<CompareEntry>
) => {
  root = createRoot(container as never);
  root.render(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ClerkProvider,
        { publishableKey: `pk_test_${btoa('test.clerk.accounts.dev$')}`, Clerk: clerk } as never,
        createElement(Provider, { store: createStore() }, createElement(Page))
      )
    )
  );
  const { start } = await until(() => page, 'the page');
  const entries = names.map(
    (name) =>
      ({
        model: { name, text: name, provider: 'openrouter', type: 'text' },
        ...extra,
      }) as CompareEntry
  );
  assert.ok(start('Hi', entries, options), 'It started');
};

/** The columns of one comparison of two models, as saved once both have ended. */
const compare = async () => {
  await begin(['openai/gpt-5', 'mistralai/mistral-large']);
  const run = await until(async () => (await getCompareRuns()).at(0), 'the saved run');
  return run.columns;
};

// First, as the providers' code stays loaded from the second test on.
test("a comparison whose code can't load sends nothing, and says why", async (t) => {
  t.after(loseProviderCode());
  const columns = await compare();
  assert.equal(sent, 0);
  for (const { status, error } of columns) {
    assert.equal(status, 'failed');
    assert.match(error ?? '', /so nothing was sent/);
  }
});

test("code that loads at the second try is waited for, and is not the models' time", async () => {
  slowProviderCode();
  const columns = await compare();
  assert.equal(sent, 2);
  for (const { status, totalMs } of columns) {
    assert.equal(status, 'done');
    assert.ok(totalMs != null && totalMs < SLOW_LOAD_MS, `${totalMs}ms`);
  }
});

test('an answer that was cut off or stopped is never picked, rated or saved as complete', async () => {
  respond = (model, signal) => {
    if (model === 'openai/gpt-5') {
      return new Response(reply.replace('"finish_reason":"stop"', '"finish_reason":"length"'), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (model !== 'mistralai/mistral-small') return undefined;
    // It writes its text and then nothing more, until it is stopped.
    const [text] = reply
      .replace('"finish_reason":"stop"', '"finish_reason":null')
      .split('data: [DONE]');
    const body = new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode(text));
        // Node's own fetch may reject more than once on an abort; the page only needs the end.
        signal?.addEventListener('abort', () => controller.close(), { once: true });
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
  await begin(['openai/gpt-5', 'mistralai/mistral-small', 'mistralai/mistral-large']);
  const columns = await until(() => {
    const shown = page?.run?.columns;
    return shown?.[1].content && shown[0].status === 'done' && shown[2].status === 'done'
      ? shown
      : undefined;
  }, 'two answers, and the text of the third');
  const [cutOff, stopped, complete] = columns;

  // While one still runs: a vote now must not take it for a complete opponent.
  await page!.vote(complete.model, complete.id);
  assert.deepEqual(
    (await getCompareVotes())[0].results.map(({ stopped: isStopped }) => isStopped),
    [undefined, true, undefined]
  );
  page!.stopColumn(stopped.id);
  await until(() => page?.run?.columns[1].status === 'stopped' || undefined, 'the stop');

  for (const { id, model } of [cutOff, stopped]) {
    await page!.vote(model, id);
    page!.rate(id, 'clarity', 5);
  }
  await page!.vote('tie');
  page!.rate(complete.id, 'clarity', 4);
  const run = await until(
    async () => (await getCompareRuns()).find((one) => one.columns[2].rubric),
    'the saved rating'
  );
  assert.equal(run.winnerColumnId, complete.id);
  assert.deepEqual(
    run.columns.map(({ rubric }) => rubric),
    [undefined, undefined, { clarity: 4 }]
  );
  const vote = await until(
    async () => (await getCompareVotes()).find(({ results }) => results[2].rubric),
    'the saved vote'
  );
  assert.equal(vote.winnerColumnId, complete.id);
  assert.deepEqual(
    vote.results.map(({ finishReason, stopped: isStopped, failed }) => [
      finishReason,
      isStopped,
      failed,
    ]),
    [
      ['length', undefined, false],
      [undefined, true, false],
      ['stop', undefined, false],
    ]
  );
});

test('a run that ends while its vote is being saved still updates that vote', async () => {
  let end: (() => void) | undefined;
  respond = (model) => {
    if (model !== 'mistralai/mistral-large') return undefined;
    return new Response(
      new ReadableStream({
        start: (controller) => {
          end = () => {
            controller.enqueue(new TextEncoder().encode(reply));
            controller.close();
          };
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    );
  };
  await begin(['openai/gpt-5', 'mistralai/mistral-large']);
  const [done] = await until(
    () => (page?.run?.columns[0].status === 'done' && end ? page.run.columns : undefined),
    'the first answer'
  );
  let release: (() => void) | undefined;
  const held = enqueuePersistence(() => new Promise<void>((resolve) => (release = resolve)));
  const voted = page!.vote(done.model, done.id);
  end!();
  await until(() => page?.run?.columns[1].status === 'done' || undefined, 'the second answer');
  release!();
  await Promise.all([held, voted]);
  const vote = await until(
    async () => (await getCompareVotes()).find(({ results }) => !results[1].stopped),
    'the vote with both answers'
  );
  assert.equal(vote.results[1].finishReason, 'stop');
});

const text = (body: BodyInit) =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } });
const failing = () => Response.json({ error: { message: 'No.' } }, { status: 400 });
const settled = () =>
  until(
    () =>
      page?.run?.columns.every(({ status }) => status !== 'waiting' && status !== 'streaming')
        ? page.run.columns
        : undefined,
    'the end of the run'
  );

test('an answer whose stream closes without a reason has ended early', async () => {
  const [cut] = reply.replace('"finish_reason":"stop"', '"finish_reason":null').split('data: [D');
  respond = (model) =>
    model === 'openai/gpt-5'
      ? text(cut)
      : model === 'mistralai/mistral-small'
        ? text(reply.replace('"finish_reason":"stop"', '"finish_reason":"eos"'))
        : undefined;
  await begin(['openai/gpt-5', 'mistralai/mistral-small', 'mistralai/mistral-large']);
  const columns = await settled();
  assert.deepEqual(
    columns.map(({ content, finishReason }) => [content, finishReason]),
    [
      ['Hello.', 'other'],
      // A normal ending in words of the server's own.
      ['Hello.', 'stop'],
      ['Hello.', 'stop'],
    ]
  );
  await page!.vote(columns[0].model, columns[0].id);
  assert.equal(page!.run?.winner, null);
});

test('a rating and a retry while the vote is being saved still reach it', async () => {
  respond = (model) => (model === 'mistralai/mistral-large' ? failing() : undefined);
  await begin(['openai/gpt-5', 'mistralai/mistral-small', 'mistralai/mistral-large']);
  const [best, , failed] = await settled();
  assert.equal(failed.status, 'failed');
  respond = undefined;

  let release: (() => void) | undefined;
  const held = enqueuePersistence(() => new Promise<void>((resolve) => (release = resolve)));
  const voted = page!.vote(best.model, best.id);
  page!.rate(best.id, 'clarity', 4);
  page!.retryColumn(failed.id);
  await until(() => page?.run?.columns[2].status === 'done' || undefined, 'the retried answer');
  release!();
  await Promise.all([held, voted]);
  const vote = await until(
    async () =>
      (await getCompareVotes()).find(({ results }) => results[0].rubric && !results[2].failed),
    'the vote with the rating and the retried answer'
  );
  assert.deepEqual(vote.results[0].rubric, { clarity: 4 });
  assert.deepEqual(
    vote.results.map(({ columnId }) => columnId),
    page!.run?.columns.map(({ id }) => id)
  );
});

test('a video that becomes ready or expires after the vote is not saved as failed', async () => {
  await begin(['openai/gpt-5', 'mistralai/mistral-large']);
  await settled();
  const video = { url: '', alt: '', status: 'ready', jobId: 'job', provider: 'openrouter' };
  const stored = (id: string, extra: object) => ({
    id,
    model: `maker/${id}`,
    modelLabel: id,
    provider: 'openrouter',
    content: '',
    video,
    status: 'done',
    ...extra,
  });
  const run = {
    id: 'videos',
    timestamp: 1,
    prompt: 'Hi',
    outputType: 'video',
    winner: null,
    columns: [
      stored('ready', {}),
      stored('failed', { status: 'failed', error: 'Lost.', video: { ...video, status: 'failed' } }),
    ],
  } as unknown as ICompareRun;
  page!.open(run);
  await until(() => page?.run?.id === run.id || undefined, 'the videos');
  await page!.vote(run.columns[0].model, 'ready');
  const saved = async () => (await getCompareVotes()).find(({ id }) => id === run.id);
  assert.equal((await saved())?.results[1].failed, true);

  page!.updateColumnVideo('failed', { ...run.columns[0].video! }, 900);
  const vote = await until(async () => {
    const found = await saved();
    return found?.results[1].failed === false ? found : undefined;
  }, 'the vote with the finished video');
  assert.equal(vote.results[1].totalMs, 900);

  // Gone by now, which says nothing about the model. The rating shows that the vote was written.
  page!.updateColumnVideo('ready', { ...run.columns[0].video!, status: 'expired' });
  await until(() => page?.run?.columns[0].video?.status === 'expired' || undefined, 'the expiry');
  page!.rate('failed', 'clarity', 3);
  const rated = await until(async () => {
    const found = await saved();
    return found?.results[1].rubric ? found : undefined;
  }, 'the vote with the rating');
  assert.deepEqual(
    rated.results.map(({ failed }) => failed),
    [false, false]
  );
});

const CUT = 'openai/gpt-5';
const OTHER = 'mistralai/mistral-large';
const answer = (words: string, reason: string | null, cost: number) =>
  `data: ${JSON.stringify({
    id: 'gen-1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'm',
    choices: [{ index: 0, delta: { role: 'assistant', content: words }, finish_reason: reason }],
    usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10, cost },
  })}\n\ndata: [DONE]\n\n`;

/** A reply to the cut-off model that waits until the test ends it, or the page stops it. */
const heldReply = () => {
  let end: ((body: string) => void) | undefined;
  respond = (model, signal) => {
    if (model !== CUT) return undefined;
    const body = new ReadableStream({
      start: (controller) => {
        const close = () => controller.close();
        end = (text) => {
          signal?.removeEventListener('abort', close);
          controller.enqueue(new TextEncoder().encode(text));
          close();
        };
        signal?.addEventListener('abort', close, { once: true });
      },
    });
    return text(body);
  };
  return { asked: () => until(() => end, 'the retry') };
};

/** A settled comparison whose first answer was cut off, and saved as such. */
const beginCutOff = async (...extra: [CompareStartOptions?, Partial<CompareEntry>?]) => {
  respond = (model) => (model === CUT ? text(answer('Old', 'length', 0.01)) : undefined);
  await begin([CUT, OTHER], ...extra);
  const index = await settled().then((columns) => columns.findIndex(({ model }) => model === CUT));
  await until(async () => (await getCompareRuns()).length || undefined, 'the saved run');
  const { id } = page!.run!.columns[index];
  return { id, column: () => page!.run!.columns[index], other: page!.run!.columns[1 - index] };
};
const savedColumn = async (id: string) =>
  (await getCompareRuns()).flatMap(({ columns }) => columns).find((column) => column.id === id);

test('a cut-off answer is retried in its pane, and stays saved until the new one is there', async () => {
  const { id, column, other } = await beginCutOff();
  const held = heldReply();
  page!.raiseLimit(id, 8000);
  // A second press before the page has drawn must not be billed.
  page!.raiseLimit(id, 8000);
  const end = await held.asked();
  await until(() => column().status === 'waiting' || undefined, 'the attempt');
  assert.deepEqual([column().content, column().settings], ['', { maxTokens: 8000 }]);
  assert.deepEqual(paneSettings, [[id, { maxTokens: 8000 }]]);
  assert.deepEqual(
    limits.filter(([model]) => model === CUT),
    [
      [CUT, 3000],
      [CUT, 8000],
    ]
  );

  // A vote meanwhile is saved with the answer that is still the run's, as a reload would find it.
  await page!.vote(other.model, other.id);
  const voted = await until(
    async () => (await getCompareRuns()).find(({ winner }) => winner),
    'the vote in history'
  );
  const kept = voted.columns.find((one) => one.id === id)!;
  assert.deepEqual([kept.content, kept.status, kept.settings], ['Old', 'done', undefined]);
  const resultOf = async () =>
    (await getCompareVotes())[0].results.find(({ columnId }) => columnId === id)!;
  assert.deepEqual(
    [(await resultOf()).finishReason, (await resultOf()).stopped],
    ['length', undefined]
  );

  end(answer('New and whole', 'stop', 0.04));
  const saved = await until(async () => {
    const found = await savedColumn(id);
    return found?.content === 'New and whole' ? found : undefined;
  }, 'the new answer in history');
  assert.deepEqual(saved.settings, { maxTokens: 8000 });
  assert.equal(saved.costUsd, 0.04);
  assert.deepEqual(
    saved.replaced?.map(({ costUsd }) => costUsd),
    [0.01]
  );
  assert.equal('raisedFrom' in saved, false);

  // The vote never saw the new answer, so it goes on judging the old one, now and once reopened.
  for (const score of [4, 5]) {
    page!.rate(other.id, 'clarity', score);
    await until(
      async () =>
        (await getCompareVotes())[0].results.some(({ rubric }) => rubric?.clarity === score) ||
        undefined,
      'the rating in the vote'
    );
    assert.equal((await resultOf()).finishReason, 'length');
    const stored = await until(
      async () =>
        (await getCompareRuns()).find(({ columns }) =>
          columns.some(({ rubric }) => rubric?.clarity === score)
        ),
      'the rating in history'
    );
    assert.equal(isLoneWin(stored), true);
    page!.open(stored);
    await until(() => page!.run?.isFromHistory, 'the saved run');
  }
  // Voting again does see it.
  await page!.vote(other.model, other.id);
  assert.equal((await resultOf()).finishReason, 'stop');
});

test('a cut-off answer is not retried once the run is voted on', async () => {
  const { id, column, other } = await beginCutOff();
  await page!.vote(other.model, other.id);
  await until(() => page!.run?.winner, 'the vote');
  page!.raiseLimit(id, 8000);
  // The panes are told at once, before anything is sent.
  assert.deepEqual(paneSettings, []);
  await settled();
  assert.equal(column().content, 'Old');
});

test('a comparison deleted and closed during a retry does not come back when it ends', async () => {
  const { id } = await beginCutOff();
  const held = heldReply();
  page!.raiseLimit(id, 8000);
  const end = await held.asked();
  const runId = page!.run!.id;
  page!.close();
  await enqueuePersistence(() => deleteCompareRuns([runId]));
  try {
    end(answer('Late', 'stop', 0.04));
  } catch {
    // Closing the run ended the request already.
  }
  await until(() => page!.run === null, 'the closed run');
  await waitForPersistence();
  assert.deepEqual(await getCompareRuns(), []);
  assert.equal(paneSettings.length, 1);
});

test('a retry that is cut off again replaces the answer, and every replaced one counts', async () => {
  const { id, column } = await beginCutOff();
  for (const [limit, cost] of [
    [8000, 0.02],
    [null, 0.03],
  ] as const) {
    respond = () => text(answer(`Up to ${limit}`, 'length', cost));
    page!.raiseLimit(id, limit);
    await until(() => column().content === `Up to ${limit}` || undefined, 'the longer answer');
    await settled();
  }
  assert.deepEqual(column().settings, { maxTokens: null });
  assert.equal(limits.at(-1)?.[1], undefined);
  assert.equal(column().costUsd, 0.03);
  assert.deepEqual(
    column().replaced?.map(({ costUsd }) => costUsd),
    [0.01, 0.02]
  );
});

test('the earlier answer and its limit come back when a retry fails, breaks off or is stopped', async () => {
  const { id, column } = await beginCutOff();
  const isBack = (times: number) =>
    until(
      () => (paneSettings.length === times * 2 && column().content === 'Old') || undefined,
      'the earlier answer'
    );
  respond = failing;
  page!.raiseLimit(id, 8000);
  await isBack(1);
  assert.deepEqual(paneSettings.at(-1), [id, {}]);
  assert.deepEqual([column().settings, column().replaced], [undefined, undefined]);

  // It reported its price before it broke off, so it was paid for.
  respond = () => text(answer('Half', null, 0.02));
  page!.raiseLimit(id, 8000);
  await isBack(2);
  assert.equal(column().costUsd, 0.01);
  assert.deepEqual(
    column().replaced?.map(({ costUsd }) => costUsd),
    [0.02]
  );

  for (const [times, stop] of [
    [3, () => page!.stopColumn(id)],
    [4, () => page!.stop()],
  ] as const) {
    const held = heldReply();
    page!.raiseLimit(id, 8000);
    await held.asked();
    stop();
    await isBack(times);
    assert.equal(column().finishReason, 'length');
  }
});

test('a comparison started during a retry keeps its own panes, and the old answer stays saved', async () => {
  const { id } = await beginCutOff();
  const held = heldReply();
  page!.raiseLimit(id, 8000);
  await held.asked();
  const before = page!.run!.id;
  respond = undefined;
  const entries = [CUT, OTHER].map(
    (name) =>
      ({ model: { name, text: name, provider: 'openrouter', type: 'text' } }) as CompareEntry
  );
  assert.ok(page!.start('Next', entries));
  await until(() => page!.run!.id !== before || undefined, 'the next run');
  await settled();
  await until(async () => (await getCompareRuns()).length === 2 || undefined, 'both runs');
  assert.equal(paneSettings.length, 1);
  assert.equal((await savedColumn(id))?.content, 'Old');
});

test('samples and suites are not retried with another limit', async () => {
  const { id } = await beginCutOff(undefined, { sample: 1 });
  page!.raiseLimit(id, 8000);
  assert.equal(limits.length, 2);
  root?.unmount();
  page = undefined;
  const suite = { suiteId: 's', suiteName: 'S', suiteRunId: 'r', index: 0, total: 1 };
  const second = await beginCutOff({ suite });
  page!.raiseLimit(second.id, 8000);
  assert.equal(limits.length, 4);
  assert.deepEqual(paneSettings, []);
});
