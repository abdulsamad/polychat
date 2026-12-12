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

// The usage chunk OpenAI streams last when include_usage is on.
const usageChunk = (prompt: number, completion: number) => ({
  ...chunk({}),
  choices: [],
  usage: {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
  },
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
    usageChunk(10, 5),
  ]);

const textReply = (text: string) =>
  sse([chunk({ role: 'assistant', content: text }), chunk({}, 'stop'), usageChunk(20, 8)]);

const imageReply = (usage?: object) =>
  Response.json({ created: 1, data: [{ b64_json: PNG_BASE64 }], ...(usage ? { usage } : {}) });

const metadataOf = (parts: ChatStreamPart[]) =>
  parts.find((part) => part.type === 'metadata')?.metadata;

const progressOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'image-progress' ? [part.pending] : []));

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
      return imageReply({ input_tokens: 50, output_tokens: 1000, total_tokens: 1050 });
    }
    return index === 0 ? toolCallReply() : textReply('Here is your fox.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  // The placeholder appears while the picture is made and goes once it arrives.
  assert.deepEqual(progressOf(parts), [1, 0]);
  assert.ok(
    parts.findIndex((part) => part.type === 'image-progress') <
      parts.findIndex((part) => part.type === 'file')
  );
  // Both chat steps plus the image model's tokens.
  const usage = metadataOf(parts)?.usage;
  assert.equal(usage?.inputTokens, 10 + 20 + 50);
  assert.equal(usage?.outputTokens, 5 + 8 + 1000);
  assert.equal(usage?.totalTokens, 15 + 28 + 1050);
  assert.equal(metadataOf(parts)?.imageUsageUnreported, undefined);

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

test('an image without reported usage is flagged and left out of the totals', async () => {
  stubFetch(({ url }, index) => {
    if (url.endsWith('/images/generations')) return imageReply();
    return index === 0 ? toolCallReply() : textReply('Here is your fox.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.ok(parts.some((part) => part.type === 'file'));
  assert.equal(metadataOf(parts)?.usage?.totalTokens, 15 + 28);
  assert.equal(metadataOf(parts)?.imageUsageUnreported, true);
});

test('a failed image clears its placeholder and the model still replies', async () => {
  stubFetch(({ url }, index) => {
    if (url.endsWith('/images/generations')) {
      return Response.json({ error: { message: 'blocked by safety system' } }, { status: 400 });
    }
    return index === 0 ? toolCallReply() : textReply('I could not draw that.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.deepEqual(progressOf(parts), [1, 0]);
  assert.ok(!parts.some((part) => part.type === 'file'));
  assert.ok(!parts.some((part) => part.type === 'error'));
  assert.equal(parts.find((part) => part.type === 'text')?.text, 'I could not draw that.');
  assert.equal(metadataOf(parts)?.imageUsageUnreported, undefined);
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

test('progress alone does not block the retry without tools after a failed image', async () => {
  const calls = stubFetch(({ url, body }, index) => {
    if (url.endsWith('/images/generations')) {
      return Response.json({ error: { message: 'blocked by safety system' } }, { status: 400 });
    }
    if (index === 0) return toolCallReply();
    return body.tools
      ? Response.json({ error: { message: 'tool messages not supported' } }, { status: 400 })
      : textReply('Plain answer.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.equal(calls.length, 4);
  assert.equal(calls[3].body.tools, undefined);
  assert.ok(!parts.some((part) => part.type === 'error'));
  assert.equal(parts.find((part) => part.type === 'text')?.text, 'Plain answer.');
  assert.equal(progressOf(parts).at(-1), 0);
});

test('a tool call that never runs (step cut off at the length limit) clears its placeholder', async () => {
  stubFetch(() =>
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
      chunk({}, 'length'),
      usageChunk(10, 5),
    ])
  );

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  assert.deepEqual(progressOf(parts), [1, 0]);
  assert.ok(!parts.some((part) => part.type === 'file'));
});

test('a thinking level reaches each provider in its own request field', async () => {
  const send = async (
    provider: 'openai' | 'openrouter' | 'anthropic' | 'google',
    model: string,
    reasoning?: 'none' | 'low' | 'high'
  ) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        model,
        provider,
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en-US',
        prompt: 'Hi',
        modelConfig: { reasoning },
        maxRetries: 0,
      })
    ).catch(() => []);
    return calls[0].body;
  };

  assert.equal((await send('openai', 'gpt-5', 'low')).reasoning_effort, 'low');
  assert.deepEqual((await send('openrouter', 'openai/gpt-5', 'high')).reasoning, {
    effort: 'high',
  });
  assert.deepEqual((await send('anthropic', 'claude-sonnet-4-5', 'none')).thinking, {
    type: 'disabled',
  });
  const gemini = await send('google', 'gemini-3-pro', 'high');
  assert.equal(gemini.generationConfig.thinkingConfig.thinkingLevel, 'high');
  // Auto sends nothing, so the provider's own default applies.
  assert.equal((await send('openai', 'gpt-5')).reasoning_effort, undefined);
  assert.equal((await send('openrouter', 'openai/gpt-5')).reasoning, undefined);
});

test('ignored sampling is left out and the reply limit stays within the model', async () => {
  const send = async (model: string, modelConfig: Record<string, unknown>) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        model,
        provider: 'anthropic',
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en-US',
        prompt: 'Hi',
        modelConfig,
        maxRetries: 0,
      })
    ).catch(() => []);
    return calls[0].body;
  };
  // The Normal profile sets a temperature; a model that always thinks would not use it.
  assert.equal((await send('claude-opus-5-5', {})).temperature, undefined);
  assert.equal((await send('claude-sonnet-4-5', {})).temperature, 0.5);
  // 16K on a model that writes at most 8,192 tokens is sent as 8,192.
  assert.equal((await send('claude-3-5-sonnet-latest', { maxTokens: 16_000 })).max_tokens, 8192);
});
