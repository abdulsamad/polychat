// Run like compare-slots.test.ts, plus a require shim because the AI SDK bundles CommonJS code:
//   esbuild apps/client/app/utils/byok-providers.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
//     --outfile=/tmp/byok-providers.test.mjs
//   node --test /tmp/byok-providers.test.mjs
// The real OpenAI client runs against a stubbed fetch, so no API key or network is used.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ChatStreamPart } from 'utils';
import { streamByokText } from './byok-providers';

// A 1x1 PNG, so the SDK detects image/png from the bytes.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const chunk = (delta: object, finishReason: string | null = null) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'gpt-test',
  choices: [{ index: 0, delta, finish_reason: finishReason }],
});

const sse = (events: object[]) =>
  new Response(
    [...events.map((event) => `data: ${JSON.stringify(event)}\n\n`), 'data: [DONE]\n\n'].join(''),
    { headers: { 'Content-Type': 'text/event-stream' } }
  );

const toolCallReply = () =>
  sse([
    chunk({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'call_1',
          type: 'function',
          function: { name: 'generate_image', arguments: '{"prompt":"a red fox"}' },
        },
      ],
    }),
    chunk({}, 'tool_calls'),
  ]);

const textReply = (text: string) =>
  sse([chunk({ role: 'assistant', content: text }), chunk({}, 'stop')]);

interface Call {
  url: string;
  body: Record<string, any>;
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const stubFetch = (respond: (call: Call, index: number) => Response) => {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), body: JSON.parse(String(init?.body ?? '{}')) };
    calls.push(call);
    return respond(call, calls.length - 1);
  }) as typeof fetch;
  return calls;
};

const readAll = async (stream: ReadableStream<ChatStreamPart>) => {
  const parts: ChatStreamPart[] = [];
  for await (const part of stream as unknown as AsyncIterable<ChatStreamPart>) parts.push(part);
  return parts;
};

const chat = (imageTool?: Parameters<typeof streamByokText>[0]['imageTool']) =>
  streamByokText({
    model: 'gpt-test',
    provider: 'openai',
    apiKey: 'sk-test-not-a-real-key',
    profile: 'default' as Parameters<typeof streamByokText>[0]['profile'],
    language: 'en-US' as Parameters<typeof streamByokText>[0]['language'],
    prompt: 'Draw a red fox',
    imageTool,
    maxRetries: 0,
  });

test('a text model draws through generate_image, then writes its reply', async () => {
  const calls = stubFetch(({ url }, index) => {
    if (url.endsWith('/images/generations')) {
      return Response.json({ created: 1, data: [{ b64_json: PNG_BASE64 }] });
    }
    return index === 0 ? toolCallReply() : textReply('Here is your fox.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  const file = parts.find((part) => part.type === 'file');
  assert.deepEqual(file, {
    type: 'file',
    file: { base64: PNG_BASE64, mediaType: 'image/png', name: 'gpt-image-test.png' },
  });
  assert.equal(
    parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(''),
    'Here is your fox.'
  );
  assert.ok(!parts.some((part) => part.type === 'error'));

  const [firstChat, imageCall, secondChat] = calls;
  assert.equal(firstChat.body.tools[0].function.name, 'generate_image');
  assert.equal(imageCall.body.model, 'gpt-image-test');
  assert.equal(imageCall.body.prompt, 'a red fox');
  // The model is told the image exists, but never receives its bytes.
  assert.ok(!JSON.stringify(secondChat.body.messages).includes(PNG_BASE64));
  assert.match(JSON.stringify(secondChat.body.messages), /already shown to the user/);
  assert.equal(calls.length, 3);
});

test('a model that rejects tools is asked again without the image tool', async () => {
  const calls = stubFetch(({ body }) =>
    body.tools
      ? Response.json(
          { error: { message: 'tools are not supported for this model' } },
          { status: 400 }
        )
      : textReply('Plain answer.')
  );

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.tools);
  assert.equal(calls[1].body.tools, undefined);
  assert.ok(!parts.some((part) => part.type === 'error'));
  assert.equal(parts.find((part) => part.type === 'text')?.text, 'Plain answer.');
});

test('without the image tool, a rejected request is reported, not retried', async () => {
  const calls = stubFetch(() =>
    Response.json({ error: { message: 'bad request' } }, { status: 400 })
  );

  const parts = await readAll(await chat());

  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.tools, undefined);
  assert.equal(parts.at(-1)?.type, 'error');
});

test('a rejected API key is reported, not retried without the tool', async () => {
  const calls = stubFetch(() =>
    Response.json({ error: { message: 'invalid key' } }, { status: 401 })
  );

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.equal(calls.length, 1);
  assert.deepEqual(parts, [
    { type: 'error', error: 'OpenAI rejected the API key. Check it in Settings.' },
  ]);
});
