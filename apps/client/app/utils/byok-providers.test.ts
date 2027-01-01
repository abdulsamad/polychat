// Run like compare-slots.test.ts, plus a require shim because the AI SDK bundles CommonJS code:
//   esbuild apps/client/app/utils/byok-providers.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
//     --outfile=/tmp/byok-providers.test.mjs
//   node --test /tmp/byok-providers.test.mjs
// The real OpenAI client runs against a stubbed fetch, so no API key or network is used.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ChatStreamPart, ImageAttachment } from 'utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { DOCX_MEDIA_TYPE, PDF_MEDIA_TYPE } from '@/utils';
import { PythonLibraryError } from './python/results';
import { relations, wordFile, zip } from './python/workbook.test-helper';
import { generateByokImage, generateByokJson, streamByokText } from './byok-providers';
import { generateByokVideo } from './byok-video';
import { forgetSearchRefusals } from './search-refusals';
import { getGeneratedImage, getGeneratedText, getGeneratedVideo } from './api-calls';
import { buildContextMessages } from './chat-context';
import { listChatPictures, type ChatPicture } from './chat-pictures';
import { collectPythonFiles, getRunnablePythonNote } from './python/chat-files';
import { getAllowedWebAccess, getWebAccess, isWebSearchOn } from './model-capabilities';
import { sortEarlierFiles } from './message-actions';
import { PROJECT_CHARS, writeProjectText } from './project-files';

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
    today: '2026-12-26',
    readsPdfs: true,
    model: 'gpt-test',
    provider: 'openai',
    apiKey: 'sk-test-not-a-real-key',
    profile: 'default' as Parameters<typeof streamByokText>[0]['profile'],
    language: 'en' as Parameters<typeof streamByokText>[0]['language'],
    prompt: 'Draw a red fox',
    imageTool,
    maxRetries: 0,
  });

test('text after a tool call does not end the time of the tool', async () => {
  stubFetch((_call, index) => {
    if (index) return textReply('It is 1.');
    const call = { name: 'run_python', arguments: '{"code":"print(1)"}' };
    return sse([
      chunk({
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'a', type: 'function', function: call }],
      }),
      chunk({ content: '\n' }),
      chunk({}, 'tool_calls'),
    ]);
  });
  const parts = await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'test/model',
      provider: 'openrouter',
      apiKey: 'sk-test-not-a-real-key',
      profile: 'default' as Parameters<typeof streamByokText>[0]['profile'],
      language: 'en' as Parameters<typeof streamByokText>[0]['language'],
      prompt: 'Run it',
      python: { files: [], names: new Map(), run: async () => ({ output: '1' }) },
      maxRetries: 0,
    })
  );
  const spent = parts.flatMap((part) =>
    part.type === 'phase' ? part.phase : part.type === 'text' ? 'writing' : []
  );
  const text = spent.indexOf('writing', spent.indexOf('tools'));
  assert.deepEqual(spent.slice(text, text + 3), ['writing', 'tools', 'waiting']);
});

test('a text model draws through generate_image, then writes its reply', async () => {
  const calls = stubFetch(({ url }, index) => {
    if (url.endsWith('/images/generations')) {
      return imageReply({ input_tokens: 50, output_tokens: 1000, total_tokens: 1050 });
    }
    return index === 0 ? toolCallReply() : textReply('Here is your fox.');
  });

  const parts = await readAll(await chat({ model: 'gpt-image-test' }));

  // What the reply's time goes to: writing the call, making the picture, waiting for the answer.
  const phases = parts.flatMap((part) => (part.type === 'phase' ? [part.phase] : []));
  assert.deepEqual(phases.slice(0, 2), ['writing', 'tools']);
  assert.equal(phases.at(-1), 'waiting');
  // The placeholder appears while the picture is made and goes once it arrives.
  assert.deepEqual(progressOf(parts), [1, 0]);
  assert.ok(
    parts.findIndex((part) => part.type === 'image-progress') <
      parts.findIndex((part) => part.type === 'file')
  );
  // Both chat steps plus the image model's tokens.
  const usage = metadataOf(parts)?.usage;
  assert.equal(usage?.inputTokens, 10 + 20 + 50);
  assert.equal(metadataOf(parts)?.firstInputTokens, 10);
  assert.equal(usage?.outputTokens, 5 + 8 + 1000);
  assert.equal(usage?.totalTokens, 15 + 28 + 1050);
  // Each request on its own, the picture after the one that asked for it.
  assert.deepEqual(
    parts.flatMap((part) =>
      part.type === 'request'
        ? [
            [
              part.request.actions,
              part.request.model,
              part.request.inputTokens,
              part.request.outputTokens,
            ],
          ]
        : []
    ),
    [
      [['ask-picture'], 'gpt-test', 10, 5],
      [['picture'], 'gpt-image-test', 50, 1000],
      [['answer'], 'gpt-test', 20, 8],
    ]
  );
  // Those can't be priced as the chat model's.
  assert.equal(metadataOf(parts)?.hasUnpricedPicture, true);
  assert.equal(metadataOf(parts)?.imageUsageUnreported, undefined);

  const file = parts.find((part) => part.type === 'file');
  assert.deepEqual(file, {
    type: 'file',
    file: {
      base64: PNG_BASE64,
      mediaType: 'image/png',
      name: 'gpt-image-test.png',
      description: 'a red fox',
    },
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

test('OpenRouter gets the chat id with every request of a reply, and no other provider does', async () => {
  const send = async (provider: 'openrouter' | 'openai', imageModel: string) => {
    const requests: { url: string; session: string | null; body: string }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({
        url,
        session: new Headers(init?.headers).get('x-session-id'),
        body: String(init?.body),
      });
      if (url.includes('/images')) return imageReply();
      return requests.length === 1 ? toolCallReply() : textReply('Here is your fox.');
    }) as typeof fetch;
    const parts = await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: 'gpt-test',
        provider,
        apiKey: 'sk-test-not-a-real-key',
        profile: 'normal',
        language: 'en' as Parameters<typeof streamByokText>[0]['language'],
        prompt: 'Draw a red fox',
        imageTool: { model: imageModel as never },
        maxRetries: 0,
        sessionId: 'chat-1',
      })
    );
    assert.ok(!parts.some((part) => part.type === 'error'));
    assert.equal(requests.length, 3);
    assert.ok(requests.some(({ url }) => url.includes('/images')));
    return requests;
  };

  for (const { session } of await send('openrouter', 'some/image')) assert.equal(session, 'chat-1');
  for (const { session, body } of await send('openai', 'gpt-image-test')) {
    assert.equal(session, null);
    assert.ok(!body.includes('chat-1'));
  }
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
  assert.equal(metadataOf(parts)?.hasUnpricedPicture, undefined);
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
        today: '2026-12-26',
        readsPdfs: true,
        model,
        provider,
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en',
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

test('Gemini gets no penalties, in models the SDK does not list yet too', async () => {
  const send = async (provider: 'google' | 'openai', model: string, profile: string) => {
    const calls = stubFetch(() => new Response(null, { status: 400 }));
    await webChat(provider, model, { profile: profile as never })
      .then(readAll)
      .catch(() => undefined);
    return calls[0].body;
  };
  for (const profile of ['developer', 'doctor', 'legal-advisor']) {
    for (const model of ['gemini-helium', 'gemini-3.5-flash-lite']) {
      const { generationConfig } = await send('google', model, profile);
      assert.equal(typeof generationConfig.temperature, 'number', model);
      assert.equal(generationConfig.frequencyPenalty, undefined, model);
      assert.equal(generationConfig.presencePenalty, undefined, model);
    }
  }
  assert.equal((await send('openai', 'gpt-test', 'developer')).frequency_penalty, 0.2);
});

test('Claude is asked to cache the chat before the new prompt, and nothing else is', async () => {
  const send = async (provider: 'anthropic' | 'openrouter' | 'openai', model: string) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model,
        provider,
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en',
        messages: buildContextMessages(
          [
            { role: 'user', content: 'q0' },
            { role: 'assistant', content: 'a0' },
          ],
          'q1',
          undefined,
          { hosted: false }
        ),
        maxRetries: 0,
      })
    ).catch(() => []);
    return calls[0].body;
  };

  const claude = await send('anthropic', 'claude-opus-5-6');
  assert.deepEqual(claude.messages[1].content, [
    { type: 'text', text: 'a0', cache_control: { type: 'ephemeral' } },
  ]);
  assert.equal(JSON.stringify(claude).split('cache_control').length - 1, 1);
  for (const [provider, model] of [
    ['openrouter', 'anthropic/claude-opus-5.6'],
    ['openai', 'gpt-5'],
  ] as const) {
    assert.ok(!/cache_control|isCacheable/.test(JSON.stringify(await send(provider, model))));
  }
});

test('a prompt with a link adds a tool for one turn, so nothing is cached for it', async () => {
  const send = async (prompt: string) => {
    const calls = stubFetch(() => textReply('Hi'));
    const history = [
      { role: 'user' as const, content: 'q0' },
      { role: 'assistant' as const, content: 'a0' },
    ];
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: 'claude-opus-5-6',
        provider: 'anthropic',
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en',
        messages: buildContextMessages(history, prompt, undefined, { hosted: false }),
        webAccess: { search: true, links: true },
        maxRetries: 0,
      })
    ).catch(() => []);
    return JSON.stringify(calls[0].body);
  };
  assert.match(await send('And now?'), /cache_control/);
  const linked = await send('Read https://example.com/post');
  assert.match(linked, /web_fetch/);
  assert.doesNotMatch(linked, /cache_control/);
});

test('ignored sampling is left out and the reply limit stays within the model', async () => {
  const send = async (model: string, modelConfig: Record<string, unknown>) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model,
        provider: 'anthropic',
        apiKey: 'test-not-a-real-key',
        profile: 'normal',
        language: 'en',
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

const webChat = (
  provider: NonNullable<Parameters<typeof streamByokText>[0]['provider']>,
  model: string,
  {
    prompt = 'What changed this week?',
    webSearch = false,
    webAccess = { search: true, links: true },
    ...rest
  }: {
    prompt?: string;
    webSearch?: boolean;
    webAccess?: Parameters<typeof streamByokText>[0]['webAccess'];
  } & Partial<Omit<Parameters<typeof streamByokText>[0], 'prompt' | 'webAccess'>>
) =>
  streamByokText({
    today: '2026-12-26',
    readsPdfs: true,
    model,
    provider,
    apiKey: 'test-not-a-real-key',
    profile: 'normal',
    language: 'en',
    prompt,
    modelConfig: { webSearch },
    webAccess,
    maxRetries: 0,
    ...rest,
  });

const toolTypes = (body: Record<string, any>) =>
  (body.tools ?? []).map((tool: Record<string, any>) => tool.type ?? Object.keys(tool)[0]);

test('every provider gets the date in its instructions', async () => {
  for (const [provider, model] of [
    ['openai', 'gpt-6.2-sol'],
    ['anthropic', 'claude-opus-5-5'],
    ['google', 'gemini-3.8-flash'],
    ['openrouter', 'openai/gpt-5'],
  ] as const) {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(await webChat(provider, model, {})).catch(() => []);
    assert.match(JSON.stringify(calls[0].body), /Today is Saturday, December 26, 2026\./, provider);
  }
});

test("a project's instructions reach every provider, and without them nothing changes", async () => {
  for (const [provider, model] of [
    ['openai', 'gpt-6.2-sol'],
    ['anthropic', 'claude-opus-5-5'],
    ['google', 'gemini-3.8-flash'],
    ['openrouter', 'openai/gpt-5'],
  ] as const) {
    const send = async (rest: object) => {
      const calls = stubFetch(() => textReply('Hi'));
      await readAll(await webChat(provider, model, rest)).catch(() => []);
      return JSON.stringify(calls[0].body);
    };
    const inProject = { projectInstructions: 'Two weeks in April.' };
    assert.match(await send(inProject), /Project's instructions:\\nTwo weeks in April\./, provider);
    assert.equal(await send(inProject), await send(inProject));
    assert.equal(await send({ projectInstructions: undefined }), await send({}));
    assert.doesNotMatch(await send({}), /project/);
  }
});

test('memories reach every provider the same on every turn, and without them nothing changes', async () => {
  for (const [provider, model] of [
    ['openai', 'gpt-6.2-sol'],
    ['anthropic', 'claude-opus-5-5'],
    ['google', 'gemini-3.8-flash'],
    ['openrouter', 'openai/gpt-5'],
  ] as const) {
    const send = async (rest: object) => {
      const calls = stubFetch(() => textReply('Hi'));
      await readAll(await webChat(provider, model, rest)).catch(() => []);
      return JSON.stringify(calls[0].body);
    };
    const plain = await send({});
    const memories = ['I drink tea.', 'I live in Pune.'];
    const sent = await send({ memories });
    assert.ok(sent.includes(JSON.stringify('- "I drink tea."\n- "I live in Pune."').slice(1, -1)));
    assert.equal(await send({ memories }), sent, provider);
    assert.equal(await send({ memories: undefined }), plain, provider);
    assert.equal(await send({ memories: [] }), plain, provider);
    assert.doesNotMatch(plain, /memor(y|ies) for all/);
  }
});

test('free models get memories in a field of their own, and without them the same bytes', async () => {
  const send = async (rest: object) => {
    const calls = stubFetch(() => new Response(null, { status: 500 }));
    await getGeneratedText({
      model: 'gemini-3.5-flash-lite',
      prompt: 'Hi',
      profile: 'normal',
      language: 'en',
      getToken: async () => 'token',
      ...rest,
    } as never).catch(() => undefined);
    return calls[0].body;
  };
  const plain = await send({});
  assert.ok(!('memories' in plain));
  assert.equal(JSON.stringify(await send({ memories: undefined })), JSON.stringify(plain));
  const { memories, ...others } = await send({ memories: ['I drink tea.'] });
  assert.deepEqual(memories, ['I drink tea.']);
  assert.deepEqual(others, plain);
});

test('free models get the instructions in a field of their own, only when there are some', async () => {
  const send = async (rest: object) => {
    const calls = stubFetch(() => new Response(null, { status: 500 }));
    await getGeneratedText({
      model: 'gemini-3.5-flash-lite',
      prompt: 'Hi',
      profile: 'normal',
      language: 'en',
      getToken: async () => 'token',
      ...rest,
    } as never).catch(() => undefined);
    return calls[0].body;
  };
  const plain = await send({});
  assert.ok(!('projectInstructions' in plain));
  // Nor do they hear which project search was allowed in.
  assert.deepEqual(
    await send({ modelConfig: { searchAllowedIn: 'p1' } }),
    await send({ modelConfig: {} })
  );
  const { projectInstructions, ...others } = await send({ projectInstructions: 'Two weeks.' });
  assert.equal(projectInstructions, 'Two weeks.');
  assert.deepEqual(others, plain);
});

test('linked pages are read wherever the model can, and search only when the chat turns it on', async () => {
  const send = async (...args: Parameters<typeof webChat>) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(await webChat(...args)).catch(() => []);
    return calls[0].body;
  };
  const link = 'Summarise https://example.com/post please';

  // No link and search off: no web tools at all.
  assert.deepEqual(toolTypes(await send('anthropic', 'claude-sonnet-4-6', {})), []);
  // Claude 4.6 on takes the newer tools; older Claude the basic ones.
  assert.deepEqual(toolTypes(await send('anthropic', 'claude-sonnet-4-6', { prompt: link })), [
    'web_fetch_20260318',
  ]);
  assert.deepEqual(
    toolTypes(await send('anthropic', 'claude-3-7-sonnet-latest', { webSearch: true })),
    ['web_search_20250305']
  );
  const claude = await send('anthropic', 'claude-opus-5-5', { prompt: link, webSearch: true });
  assert.deepEqual(toolTypes(claude), ['web_search_20260318', 'web_fetch_20260318']);
  assert.equal(claude.tools[0].max_uses, 5);

  // Gemini reads links through URL context and searches through Google Search.
  assert.deepEqual(
    toolTypes(await send('google', 'gemini-3.8-flash', { prompt: link, webSearch: true })),
    ['googleSearch', 'urlContext']
  );

  // OpenRouter searches through its server tool and has no link reader.
  assert.deepEqual(
    toolTypes(
      await send('openrouter', 'openai/gpt-5', {
        prompt: link,
        webSearch: true,
        webAccess: { search: true, links: false },
      })
    ),
    ['openrouter:web_search']
  );

  // The switch does nothing on a model that cannot search.
  assert.deepEqual(
    toolTypes(
      await send('anthropic', 'claude-3-haiku-20240307', {
        webSearch: true,
        webAccess: { search: false, links: false },
      })
    ),
    []
  );
});

const anthropicSse = (events: object[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });

test('a Claude web search streams its progress, then each page once as a source', async () => {
  const result = (url: string, title: string) => ({
    type: 'web_search_result',
    url,
    title,
    encrypted_content: 'x',
    page_age: null,
  });
  stubFetch(() =>
    anthropicSse([
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-6',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"query":"news"}' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'web_search_tool_result',
          tool_use_id: 'srvtoolu_1',
          content: [
            result('https://a.example/one', 'One'),
            result('https://b.example/two', 'Two'),
            result('https://a.example/one', 'One again'),
          ],
        },
      },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'Here.' } },
      { type: 'content_block_stop', index: 2 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 5 },
      },
      { type: 'message_stop' },
    ])
  );

  const parts = await readAll(await webChat('anthropic', 'claude-sonnet-4-6', { webSearch: true }));
  const web = parts.filter((part) => part.type === 'web-activity' || part.type === 'source');
  assert.deepEqual(web, [
    { type: 'web-activity', activity: 'search', detail: 'news' },
    { type: 'web-activity' },
    { type: 'source', source: { url: 'https://a.example/one', title: 'One' } },
    { type: 'source', source: { url: 'https://b.example/two', title: 'Two' } },
  ]);
  assert.deepEqual(
    parts.filter((part) => part.type === 'search-query'),
    [{ type: 'search-query', query: 'news' }]
  );
  assert.ok(parts.some((part) => part.type === 'text' && part.text === 'Here.'));
});

test('a Claude reply cites the whole text block its citation is on', async () => {
  stubFetch(() =>
    anthropicSse([
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-6',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'In short: ' } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'text', text: '', citations: [] },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: {
          type: 'citations_delta',
          citation: {
            type: 'web_search_result_location',
            url: 'https://a.example/one',
            title: 'One',
            cited_text: 'It rained.',
            encrypted_index: 'x',
          },
        },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'text_delta', text: 'it rained 🌧️ all week' },
      },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: '.' } },
      { type: 'content_block_stop', index: 2 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 5 },
      },
      { type: 'message_stop' },
    ])
  );

  const parts = await readAll(await webChat('anthropic', 'claude-sonnet-4-6', { webSearch: true }));
  const text = parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
  const citations = parts.filter((part) => part.type === 'citation');
  assert.deepEqual(citations, [
    {
      type: 'citation',
      citation: {
        url: 'https://a.example/one',
        start: 10,
        end: 10 + 'it rained 🌧️ all week'.length,
      },
    },
  ]);
  const [{ citation }] = citations as Extract<ChatStreamPart, { type: 'citation' }>[];
  assert.equal(text.slice(citation.start, citation.end), 'it rained 🌧️ all week');
  // The cited page is a source even when the search results did not list it.
  assert.ok(
    parts.some((part) => part.type === 'source' && part.source.url === 'https://a.example/one')
  );
});

test('OpenRouter citations land on the range it gives, counted in characters', async () => {
  stubFetch(() =>
    sse([
      chunk({ role: 'assistant', content: '🌍 Earth is round ' }),
      chunk({
        content: '[nasa.gov](https://nasa.gov/earth).',
        annotations: [
          {
            type: 'url_citation',
            url_citation: {
              url: 'https://nasa.gov/earth',
              title: 'Earth',
              // Characters, not string offsets: the globe counts once.
              start_index: 17,
              end_index: 51,
            },
          },
        ],
      }),
      chunk({}, 'stop'),
      usageChunk(5, 5),
    ])
  );

  const parts = await readAll(await webChat('openrouter', 'openai/gpt-5', { webSearch: true }));
  const text = parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
  const citations = parts.filter((part) => part.type === 'citation') as Extract<
    ChatStreamPart,
    { type: 'citation' }
  >[];
  assert.equal(citations.length, 1);
  const { citation } = citations[0];
  assert.equal(citation.url, 'https://nasa.gov/earth');
  assert.equal(text.slice(citation.start, citation.end), '[nasa.gov](https://nasa.gov/earth)');
});

test('Gemini grounding results come back as sources', async () => {
  stubFetch(
    () =>
      new Response(
        `data: ${JSON.stringify({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'Answer.' }] },
              finishReason: 'STOP',
              groundingMetadata: {
                webSearchQueries: ['lisbon weather', 'lisbon weather'],
                groundingSupports: [
                  {
                    segment: { startIndex: 0, endIndex: 7, text: 'Answer.' },
                    groundingChunkIndices: [0],
                  },
                  // A sentence the reply does not contain is left out.
                  { segment: { text: 'Not in the reply.' }, groundingChunkIndices: [0] },
                ],
                groundingChunks: [
                  {
                    web: {
                      uri: 'https://vertexaisearch.cloud.google.com/r/1',
                      title: 'example.com',
                    },
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
        })}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
  );
  const parts = await readAll(await webChat('google', 'gemini-3.8-flash', { webSearch: true }));
  assert.deepEqual(
    parts.filter((part) => part.type === 'source'),
    [
      {
        type: 'source',
        source: { url: 'https://vertexaisearch.cloud.google.com/r/1', title: 'example.com' },
      },
    ]
  );
  // Gemini names its searches only in the grounding data, and each is listed once.
  assert.deepEqual(
    parts.filter((part) => part.type === 'search-query'),
    [{ type: 'search-query', query: 'lisbon weather' }]
  );
  // A grounded sentence is found by its text, since Gemini counts its positions in bytes.
  assert.deepEqual(
    parts.filter((part) => part.type === 'citation'),
    [
      {
        type: 'citation',
        citation: { url: 'https://vertexaisearch.cloud.google.com/r/1', start: 0, end: 7 },
      },
    ]
  );
});

test('a DeepSeek search shows from its start, which its SDK leaves out', async () => {
  const search = { type: 'web_search_call', id: 'ws_1' };
  const message = { type: 'message', id: 'msg_1', role: 'assistant', content: [] };
  const response = { id: 'resp_1', created_at: 1, model: 'deepseek-v4-pro' };
  stubFetch(() =>
    responsesSse([
      { type: 'response.created', response },
      { type: 'response.output_item.added', output_index: 0, item: search },
      { type: 'response.reasoning_text.delta', item_id: 'rs_1', delta: 'Meanwhile.' },
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { ...search, status: 'completed', action: { type: 'search', query: 'news' } },
      },
      { type: 'response.output_item.added', output_index: 1, item: message },
      { type: 'response.output_text.delta', item_id: 'msg_1', delta: 'Here.' },
      { type: 'response.output_item.done', output_index: 1, item: message },
      { type: 'response.completed', response: { ...response, status: 'completed' } },
    ])
  );
  const parts = await readAll(
    await webChat('deepseek', 'deepseek-v4-pro', {
      webSearch: true,
      webAccess: { search: true, links: false, searchUsesResponsesApi: true },
    })
  );
  assert.ok(!parts.some(({ type }) => type === 'error'));
  const types = parts.map(({ type }) => type);
  assert.deepEqual(
    parts.find(({ type }) => type === 'web-activity'),
    { type: 'web-activity', activity: 'search' }
  );
  assert.ok(types.indexOf('web-activity') < types.indexOf('reasoning'));
  assert.deepEqual(parts.filter(({ type }) => type === 'web-activity').at(-1), {
    type: 'web-activity',
  });
  assert.deepEqual(
    parts.filter(({ type }) => type === 'search-query'),
    [{ type: 'search-query', query: 'news' }]
  );
});

test('Gemini 3 tells of its searches and page reads when our tools go along', async () => {
  const event = (parts: object[], finishReason?: string) =>
    `data: ${JSON.stringify({
      candidates: [{ content: { role: 'model', parts }, ...(finishReason && { finishReason }) }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
    })}\n\n`;
  const used = (id: string, toolType: string, args: object) => [
    event([{ toolCall: { id, toolType, args } }]),
    event([{ toolResponse: { id, toolType, response: {} } }]),
  ];
  stubFetch(
    () =>
      new Response(
        [
          ...used('one', 'GOOGLE_SEARCH_WEB', { queries: ['lisbon weather', 'lisbon rain'] }),
          ...used('two', 'URL_CONTEXT', { urls: ['https://example.com/post'] }),
          event([{ text: 'Answer.' }], 'STOP'),
        ].join(''),
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
  );
  const parts = await readAll(await webChat('google', 'gemini-3.8-flash', { webSearch: true }));
  assert.deepEqual(
    parts.filter(({ type }) => type === 'web-activity' || type === 'search-query'),
    [
      { type: 'web-activity', activity: 'search', detail: 'lisbon weather' },
      { type: 'web-activity' },
      { type: 'search-query', query: 'lisbon weather' },
      { type: 'search-query', query: 'lisbon rain' },
      { type: 'web-activity', activity: 'read', detail: 'https://example.com/post' },
      { type: 'web-activity' },
    ]
  );
  assert.ok(parts.some((part) => part.type === 'text' && part.text === 'Answer.'));
  assert.ok(!parts.some(({ type }) => type === 'error'));
});

test('only a link in the new message is read, not one from earlier in the chat', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'claude-sonnet-4-6',
      provider: 'anthropic',
      apiKey: 'test-not-a-real-key',
      profile: 'normal',
      language: 'en',
      messages: [
        { role: 'user', content: 'Summarise https://example.com/post' },
        { role: 'assistant', content: 'It says hello.' },
        { role: 'user', content: 'Thanks. Now write a haiku.' },
      ],
      webAccess: { search: true, links: true },
      maxRetries: 0,
    })
  ).catch(() => []);
  assert.deepEqual(toolTypes(calls[0].body), []);
});

test('a linked page Claude could not open is reported, not listed as a source', async () => {
  stubFetch(() =>
    anthropicSse([
      {
        type: 'message_start',
        message: {
          id: 'msg_2',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-6',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'server_tool_use', id: 'srvtoolu_2', name: 'web_fetch', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"url":"https://example.com/post"}' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'web_fetch_tool_result',
          tool_use_id: 'srvtoolu_2',
          content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' },
        },
      },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'Sorry.' } },
      { type: 'content_block_stop', index: 2 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 3 },
      },
      { type: 'message_stop' },
    ])
  );
  const parts = await readAll(
    await webChat('anthropic', 'claude-sonnet-4-6', { prompt: 'Read https://example.com/post' })
  );
  const web = parts.filter(
    (part) => part.type === 'web-activity' || part.type === 'source' || part.type === 'unread-link'
  );
  assert.deepEqual(web, [
    { type: 'web-activity', activity: 'read', detail: 'https://example.com/post' },
    { type: 'web-activity' },
    { type: 'unread-link', url: 'https://example.com/post' },
  ]);
});

test('a rate limit is still named after the retries run out', async () => {
  const calls = stubFetch(() =>
    Response.json(
      { error: { message: 'rate limited' } },
      { status: 429, headers: { 'retry-after-ms': '0' } }
    )
  );

  const parts = await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'gpt-test',
      provider: 'openai',
      apiKey: 'sk-test-not-a-real-key',
      profile: 'default' as Parameters<typeof streamByokText>[0]['profile'],
      language: 'en' as Parameters<typeof streamByokText>[0]['language'],
      prompt: 'Hi',
      maxRetries: 1,
    })
  );

  assert.equal(calls.length, 2);
  assert.deepEqual(parts, [
    { type: 'error', error: 'OpenAI is limiting requests. Wait a moment, then retry.' },
  ]);
});

test('OpenAI and DeepSeek search through their Responses API, and only while search is on', async () => {
  const send = async (...args: Parameters<typeof webChat>) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(await webChat(...args)).catch(() => []);
    return calls[0];
  };
  const link = 'Summarise https://example.com/post please';
  const openai = {
    search: true,
    links: false,
    searchOpensLinks: true,
    searchUsesResponsesApi: true,
  };

  // Search off: the Chat API as before, even with a link, since a link alone would bill a search.
  const plain = await send('openai', 'gpt-5', { prompt: link, webAccess: openai });
  assert.match(plain.url, /\/chat\/completions$/);
  assert.deepEqual(toolTypes(plain.body), []);

  // Search on: the Responses API with the web search tool, capped, and not stored by OpenAI.
  const search = await send('openai', 'gpt-5', { webSearch: true, webAccess: openai });
  assert.match(search.url, /\/responses$/);
  assert.deepEqual(toolTypes(search.body), ['web_search']);
  assert.equal(search.body.store, false);
  assert.equal(search.body.max_tool_calls, 5);
  assert.equal(search.body.include?.includes('web_search_call.action.sources') ?? false, false);

  const deepseek = await send('deepseek', 'deepseek-v4-pro', {
    webSearch: true,
    webAccess: { search: true, links: false, mayLackSources: true, searchUsesResponsesApi: true },
  });
  assert.match(deepseek.url, /\/responses$/);
  assert.deepEqual(toolTypes(deepseek.body), ['web_search']);
});

const responsesSse = (events: object[]) =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });

test('an OpenAI search shows while it runs, then the reply lists the pages it cited', async () => {
  const citation = {
    type: 'url_citation',
    url: 'https://react.dev/blog',
    title: 'React Blog',
    start_index: 0,
    end_index: 8,
  };
  stubFetch(() =>
    responsesSse([
      {
        type: 'response.created',
        response: { id: 'resp_1', created_at: 1, model: 'gpt-5', service_tier: null },
      },
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'web_search_call', id: 'ws_1', status: 'in_progress' },
      },
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'web_search_call',
          id: 'ws_1',
          status: 'completed',
          action: { type: 'search', query: 'react 20' },
        },
      },
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          status: 'in_progress',
          content: [],
        },
      },
      {
        type: 'response.output_text.delta',
        item_id: 'msg_1',
        output_index: 1,
        content_index: 0,
        delta: 'React 20 shipped.',
        logprobs: [],
      },
      {
        type: 'response.output_text.annotation.added',
        item_id: 'msg_1',
        output_index: 1,
        content_index: 0,
        annotation_index: 0,
        annotation: citation,
      },
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          status: 'completed',
          content: [
            {
              type: 'output_text',
              text: 'React 20 shipped.',
              annotations: [citation],
              logprobs: [],
            },
          ],
        },
      },
      {
        type: 'response.completed',
        response: {
          id: 'resp_1',
          created_at: 1,
          model: 'gpt-5',
          incomplete_details: null,
          service_tier: null,
          usage: {
            input_tokens: 10,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens: 5,
            output_tokens_details: { reasoning_tokens: 0 },
          },
        },
      },
    ])
  );

  const parts = await readAll(
    await webChat('openai', 'gpt-5', {
      webSearch: true,
      webAccess: { search: true, links: false, searchUsesResponsesApi: true },
    })
  );
  const web = parts.filter((part) => part.type === 'web-activity' || part.type === 'source');
  assert.deepEqual(web, [
    { type: 'web-activity', activity: 'search' },
    { type: 'web-activity' },
    { type: 'source', source: { url: 'https://react.dev/blog', title: 'React Blog' } },
  ]);
  // OpenAI names the query in the search result, not the call.
  assert.deepEqual(
    parts.filter((part) => part.type === 'search-query'),
    [{ type: 'search-query', query: 'react 20' }]
  );
  // The citation covers the range OpenAI gave within the reply.
  assert.deepEqual(
    parts.filter((part) => part.type === 'citation'),
    [{ type: 'citation', citation: { url: 'https://react.dev/blog', start: 0, end: 8 } }]
  );
  assert.equal(
    parts.find((part) => part.type === 'error'),
    undefined
  );
});

// Firecrawl: the model is OpenAI's client on a stubbed fetch, and so is Firecrawl's API.
const toolCalls = (calls: [name: string, args: object][], text = '') =>
  sse([
    chunk({
      role: 'assistant',
      ...(text && { content: text }),
      tool_calls: calls.map(([name, args], index) => ({
        index,
        id: `call_${name}_${index}_${Math.random()}`,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      })),
    }),
    chunk({}, 'tool_calls'),
    usageChunk(5, 5),
  ]);

const firecrawlChat = async (
  prompt: string,
  model: (call: Call, step: number) => Response,
  firecrawl: (call: Call) => Response,
  options: Partial<Parameters<typeof streamByokText>[0]> = {}
) => {
  let step = 0;
  const calls = stubFetch((call) =>
    call.url.startsWith('https://api.firecrawl.dev/') ? firecrawl(call) : model(call, step++)
  );
  const parts = await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'mistral-large-latest',
      provider: 'openai',
      apiKey: 'test-not-a-real-key',
      firecrawlKey: 'fc-not-a-real-key',
      imageSearchKey: 'fc-not-a-real-key',
      profile: 'normal',
      language: 'en',
      prompt,
      modelConfig: { webSearch: true },
      maxRetries: 0,
      ...options,
    })
  );
  return {
    parts,
    modelCalls: calls.filter(({ url }) => !url.includes('firecrawl')),
    webCalls: calls.filter(({ url }) => url.includes('firecrawl')),
    text: parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''),
    of: (type: ChatStreamPart['type']) => parts.filter((part) => part.type === type),
  };
};

const found = (...urls: string[]) =>
  Response.json({ success: true, data: { web: urls.map((url) => ({ url, title: 'Found' })) } });
const page = (markdown: string, statusCode = 200) =>
  Response.json({ success: true, data: { markdown, metadata: { title: 'Page', statusCode } } });

test('Firecrawl searches, reads a found page, and lists both once as sources', async () => {
  const { modelCalls, webCalls, text, of } = await firecrawlChat(
    'What is new?',
    (_, step) =>
      step === 0
        ? toolCalls([['web_search', { query: 'news' }]], 'Let me look.')
        : step === 1
          ? toolCalls([['web_fetch', { url: 'https://a.example/post' }]])
          : textReply('Here it is.'),
    ({ url }) => (url.endsWith('/search') ? found('https://a.example/post') : page('Fresh news'))
  );
  assert.equal(text, 'Let me look.\n\nHere it is.');
  assert.deepEqual(
    webCalls.map(({ url }) => url.split('/v2')[1]),
    ['/search', '/scrape']
  );
  assert.deepEqual(webCalls[1].body.parsers, [{ type: 'pdf', maxPages: 10 }]);
  assert.deepEqual(of('source'), [
    { type: 'source', source: { url: 'https://a.example/post', title: 'Found' } },
  ]);
  assert.deepEqual(of('search-query'), [{ type: 'search-query', query: 'news' }]);
  assert.match(JSON.stringify(modelCalls[2].body.messages), /Fresh news/);
  // The Firecrawl key goes to Firecrawl only.
  assert.doesNotMatch(JSON.stringify(modelCalls), /fc-not-a-real-key/);
});

test('while two searches run at once, the line goes on until both are over', async () => {
  const search = (query: string): [string, object] => ['web_search', { query }];
  const { parts } = await firecrawlChat(
    'Compare the two.',
    (_, step) => (step ? textReply('Done.') : toolCalls([search('slow'), search('fast')])),
    () => found('https://a.example/one'),
    {}
  );
  const web = parts.flatMap((part) => (part.type === 'web-activity' ? [part.detail] : []));
  assert.equal(web.length, 4);
  // Nothing is over while another still runs.
  assert.deepEqual(web.slice(0, 2), ['slow', 'fast']);
  assert.ok(web[2]);
  assert.equal(web[3], undefined);
});

test('Firecrawl opens only pages the person linked or a search found', async () => {
  const { webCalls, of } = await firecrawlChat(
    'Read https://linked.example/a.',
    (_, step) =>
      step === 0
        ? toolCalls([
            ['web_fetch', { url: 'https://linked.example/a' }],
            ['web_fetch', { url: 'https://evil.example/?chat=secret' }],
          ])
        : textReply('Done.'),
    () => page('Text')
  );
  assert.deepEqual(
    webCalls.map(({ body }) => body.url),
    ['https://linked.example/a']
  );
  assert.deepEqual(of('error'), []);
});

test('Firecrawl never gets a fragment the model added to a known page', async () => {
  const { webCalls } = await firecrawlChat(
    'Read https://a.example/post and https://app.example/#/docs',
    (_, step) =>
      step === 0
        ? toolCalls([
            ['web_fetch', { url: 'https://a.example/post#chat=secret' }],
            ['web_fetch', { url: 'https://app.example/#/docs' }],
          ])
        : textReply('Done.'),
    () => page('Text')
  );
  assert.deepEqual(
    webCalls.map(({ body }) => body.url),
    ['https://a.example/post', 'https://app.example/#/docs']
  );
});

test('a model that never stops searching is held to the limits and made to answer', async () => {
  const { modelCalls, webCalls, text, of } = await firecrawlChat(
    'Dig',
    ({ body }, step) =>
      body.tool_choice === 'none'
        ? textReply('Answer.')
        : toolCalls([['web_search', { query: `q${step}` }]]),
    () => found('https://a.example/')
  );
  assert.equal(webCalls.length, 5);
  assert.equal(modelCalls.length, 10);
  assert.equal(text, 'Answer.');
  // A search past the limit never ran, so it is not named.
  assert.equal(of('search-query').length, 5);
});

test('Firecrawl failures are named and the reply still arrives', async () => {
  const search = (firecrawl: () => Response) =>
    firecrawlChat(
      'Look',
      (_, step) => (step ? textReply('Answer.') : toolCalls([['web_search', { query: 'q' }]])),
      firecrawl
    );
  for (const [status, problem] of [
    [401, 'key-rejected'],
    [402, 'no-credits'],
    [429, 'rate-limited'],
    [500, 'unreachable'],
  ] as const) {
    const { text, of } = await search(() => Response.json({ success: false }, { status }));
    assert.deepEqual(of('web-problem'), [{ type: 'web-problem', problem }]);
    assert.equal(text, 'Answer.');
    assert.deepEqual(of('search-query'), []);
  }
  const offline = await search(() => {
    throw new TypeError('Failed to fetch');
  });
  assert.deepEqual(offline.of('web-problem'), [{ type: 'web-problem', problem: 'unreachable' }]);
});

test('a page Firecrawl could not open is reported, even when it answers 200', async () => {
  for (const answer of [
    () => Response.json({ success: false, error: 'DNS resolution failed' }),
    () => page('Not found', 404),
  ]) {
    const { of } = await firecrawlChat(
      'Read https://gone.example/a',
      (_, step) =>
        step ? textReply('Sorry.') : toolCalls([['web_fetch', { url: 'https://gone.example/a' }]]),
      answer
    );
    assert.deepEqual(of('unread-link'), [{ type: 'unread-link', url: 'https://gone.example/a' }]);
    assert.deepEqual(of('source'), []);
  }
});

test('a page Firecrawl refuses or fails on is blamed on the page, not the key or the service', async () => {
  const read = (answer: () => Response) =>
    firecrawlChat(
      'Read https://a.example/post',
      (_, step) =>
        step ? textReply('Sorry.') : toolCalls([['web_fetch', { url: 'https://a.example/post' }]]),
      answer
    );
  for (const status of [403, 408, 500]) {
    const { of } = await read(() =>
      Response.json({ success: false, error: 'This page failed' }, { status })
    );
    assert.deepEqual(of('web-problem'), []);
    assert.deepEqual(of('unread-link'), [{ type: 'unread-link', url: 'https://a.example/post' }]);
  }
  for (const [status, problem] of [
    [401, 'key-rejected'],
    [502, 'unreachable'],
  ] as const) {
    const { of } = await read(() => new Response('Bad gateway', { status }));
    assert.deepEqual(of('web-problem'), [{ type: 'web-problem', problem }]);
  }
});

test('a page read on a second try is not reported as unopened', async () => {
  let reads = 0;
  const { of } = await firecrawlChat(
    'Read https://a.example/post',
    (_, step) =>
      step < 2
        ? toolCalls([['web_fetch', { url: 'https://a.example/post' }]])
        : textReply('Here it is.'),
    () =>
      reads++
        ? page('Text')
        : Response.json({ success: false, error: 'Timed out' }, { status: 408 })
  );
  assert.equal(reads, 2);
  assert.deepEqual(of('unread-link'), []);
  assert.equal(of('source').length, 1);
});

test('a long page is never cut through an emoji', async () => {
  const { modelCalls } = await firecrawlChat(
    'Read https://a.example/post',
    (_, step) =>
      step ? textReply('Done.') : toolCalls([['web_fetch', { url: 'https://a.example/post' }]]),
    () => page(`${'a'.repeat(19_999)}\u{1F600} and more`)
  );
  const sent = JSON.stringify(modelCalls[1].body.messages);
  assert.match(sent, /The rest of this page was left out/);
  assert.doesNotMatch(sent, /ud83d/i);
});

test('Firecrawl works, and stops, in browsers without AbortSignal.any', async () => {
  const any = AbortSignal.any;
  Reflect.deleteProperty(AbortSignal, 'any');
  try {
    const { createFirecrawlTools } = await import('./firecrawl');
    const stop = new AbortController();
    const signals: AbortSignal[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (_, init) => {
      signals.push(init!.signal!);
      return found('https://a.example/');
    };
    try {
      const { web_search } = createFirecrawlTools({
        apiKey: 'fc-not-a-real-key',
        linkedUrls: [],
        maxSearches: 1,
        maxImageSearches: 1,
        maxPageReads: 1,
        signal: stop.signal,
      });
      const output = await web_search.execute!({ query: 'q' }, {} as never);
      assert.equal((output as { problem?: string }).problem, undefined);
      stop.abort();
      assert.equal(signals[0].aborted, true);
    } finally {
      globalThis.fetch = realFetch;
    }
  } finally {
    AbortSignal.any = any;
  }
});

test('a model that cannot call tools answers without Firecrawl, and says so', async () => {
  const { text, of, webCalls } = await firecrawlChat(
    'Look',
    ({ body }) =>
      body.tools
        ? Response.json({ error: { message: 'no tools' } }, { status: 400 })
        : textReply('From memory.'),
    () => found()
  );
  assert.equal(text, 'From memory.');
  assert.equal(webCalls.length, 0);
  assert.deepEqual(of('web-problem'), [{ type: 'web-problem', problem: 'no-tools' }]);
});

test("Firecrawl replaces Claude's own web tools rather than joining them", async () => {
  const calls = stubFetch(() => textReply('Hi'));
  await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'claude-sonnet-4-6',
      provider: 'anthropic',
      apiKey: 'test-not-a-real-key',
      firecrawlKey: 'fc-not-a-real-key',
      imageSearchKey: 'fc-not-a-real-key',
      profile: 'normal',
      language: 'en',
      prompt: 'Read https://example.com/post',
      modelConfig: { webSearch: true, searchWith: 'firecrawl' },
      webAccess: { search: true, links: true },
      maxRetries: 0,
    })
  ).catch(() => []);
  const tools = calls[0].body.tools as { name: string; input_schema?: object }[];
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['web_search', 'web_fetch', 'image_search']
  );
  assert.ok(tools.every(({ input_schema }) => input_schema));
});

const pictures = (...items: object[]) =>
  Response.json({ success: true, creditsUsed: 2, data: { images: items } });
const picture = (name: string) => ({
  imageUrl: `https://img.example/${name}.jpg`,
  url: `https://pages.example/${name}`,
  title: `A ${name}`,
});

test('an image search shows its pictures, and the model never gets their addresses', async () => {
  const { modelCalls, webCalls, of } = await firecrawlChat(
    'Show me a cat',
    (_, step) =>
      step === 0 ? toolCalls([['image_search', { query: 'cat' }]]) : textReply('Here are some.'),
    () =>
      pictures(
        picture('cat'),
        picture('cat'),
        { ...picture('plain'), imageUrl: 'http://img.example/plain.jpg' },
        { ...picture('script'), url: 'javascript:alert(1)' },
        { title: 'No address' }
      )
  );
  assert.deepEqual(webCalls[0].body.sources, ['images']);
  assert.equal(webCalls[0].body.safe, true);
  assert.deepEqual(of('found-images'), [
    {
      type: 'found-images',
      images: [
        {
          url: 'https://img.example/cat.jpg',
          pageUrl: 'https://pages.example/cat',
          title: 'A cat',
          query: 'cat',
        },
      ],
    },
  ]);
  assert.deepEqual(of('web-activity')[0], {
    type: 'web-activity',
    activity: 'images',
    detail: 'cat',
  });
  assert.equal(of('source').length, 0);
  const told = JSON.stringify(modelCalls[1].body.messages);
  assert.match(told, /pages\.example\/cat/);
  assert.doesNotMatch(told, /img\.example/);
});

test('image searches stop at three, and count as searches', async () => {
  const { modelCalls, webCalls } = await firecrawlChat(
    'Show me everything',
    ({ body }, step) =>
      body.tool_choice === 'none'
        ? textReply('Done.')
        : toolCalls([[step < 5 ? 'image_search' : 'web_search', { query: `q${step}` }]]),
    ({ body }) => (body.sources ? pictures(picture('cat')) : found('https://a.example/'))
  );
  assert.equal(webCalls.filter(({ body }) => body.sources).length, 3);
  assert.equal(webCalls.length, 5);
  assert.match(JSON.stringify(modelCalls.at(-1)!.body.messages), /No image searches left/);
});

test('an image search that finds nothing, or fails, tells the model', async () => {
  const told = async (firecrawl: () => Response) => {
    const { modelCalls, of } = await firecrawlChat(
      'Show me a cat',
      (_, step) =>
        step === 0 ? toolCalls([['image_search', { query: 'cat' }]]) : textReply('None, sorry.'),
      firecrawl
    );
    assert.equal(of('found-images').length, 0);
    return { model: JSON.stringify(modelCalls[1].body.messages), problems: of('web-problem') };
  };
  assert.match((await told(() => pictures())).model, /No pictures were found/);
  const broke = await told(() => Response.json({ success: false, error: 'Pay' }, { status: 402 }));
  assert.match(broke.model, /Pay/);
  assert.deepEqual(broke.problems, [{ type: 'web-problem', problem: 'no-credits' }]);
});

test('Firecrawl credits are counted for every call that reports them', async () => {
  const { of } = await firecrawlChat(
    'Read https://a.example/gone',
    (_, step) =>
      step === 0
        ? toolCalls([
            ['web_search', { query: 'news' }],
            ['web_fetch', { url: 'https://a.example/gone' }],
          ])
        : textReply('Done.'),
    ({ url }) =>
      url.endsWith('/search')
        ? Response.json({ success: true, creditsUsed: 2, data: { web: [] } })
        : // An error page is still a page read.
          Response.json({
            success: true,
            data: { markdown: 'Not found', metadata: { statusCode: 404, creditsUsed: 1 } },
          })
  );
  assert.deepEqual(
    of('web-credits')
      .map((part) => (part.type === 'web-credits' ? part.credits : 0))
      .sort(),
    [1, 2]
  );
});

test('built-in search tells the model to link pages when asked for photos', async () => {
  const sent = async (
    provider: Parameters<typeof webChat>[0],
    model: string,
    options: Parameters<typeof webChat>[2]
  ) => {
    const calls = stubFetch(() => new Response('{"error":{"message":"stop"}}', { status: 400 }));
    await readAll(await webChat(provider, model, options)).catch(() => []);
    return JSON.stringify(calls[0].body);
  };
  const note = /never answer with only a refusal/;
  const listed = /listed as links under your reply/;
  for (const [provider, model] of [
    ['anthropic', 'claude-sonnet-4-6'],
    ['google', 'gemini-2.5-flash-lite'],
    ['openrouter', 'some/model'],
    ['openai', 'gpt-5.2'],
  ] as const) {
    const webAccess = getWebAccess(provider, model);
    const body = await sent(provider, model, { webSearch: true, webAccess });
    assert.match(body, note, provider);
    assert.match(body, listed, provider);
    assert.doesNotMatch(await sent(provider, model, { webAccess }), note, `${provider}, off`);
  }
  // DeepSeek's searches may come back without pages to list.
  const deepseek = await sent('deepseek', 'deepseek-v4-pro', {
    webSearch: true,
    webAccess: getWebAccess('deepseek', 'deepseek-v4-pro'),
  });
  assert.match(deepseek, note);
  assert.doesNotMatch(deepseek, listed);

  const openAi = { webSearch: true, webAccess: getWebAccess('openai', 'gpt-5.2') };
  // The translator would search instead of translating the request.
  const translator = await sent('openai', 'gpt-5.2', { ...openAi, profile: 'grammar-corrector' });
  assert.doesNotMatch(translator, note);
  // Real photos are searched for, not made.
  const withImages = await sent('openai', 'gpt-5.2', {
    ...openAi,
    imageTool: { model: 'gpt-image-1' },
  });
  assert.match(withImages, /existing photos of real things, search the web instead/);
  // With search off there is nothing to search with.
  const searchOff = await sent('openai', 'gpt-5.2', {
    webAccess: openAi.webAccess,
    imageTool: { model: 'gpt-image-1' },
  });
  assert.match(searchOff, /generate_image/);
  assert.doesNotMatch(searchOff, /search the web instead/);
});

test('pictures come from Firecrawl while the provider searches the web, and only when it can', async () => {
  const pictureChat = async (
    provider: Parameters<typeof webChat>[0],
    model: string,
    options: Partial<Parameters<typeof webChat>[2]> = {}
  ) => {
    let step = 0;
    const calls = stubFetch((call) => {
      if (call.url.includes('firecrawl')) return pictures(picture('cat'));
      if (provider !== 'openrouter') return new Response('{"error":{}}', { status: 401 });
      return step++ ? textReply('Here.') : toolCalls([['image_search', { query: 'cat' }]]);
    });
    const parts = await readAll(
      await webChat(provider, model, {
        prompt: 'Put a cat photo in the chat',
        webSearch: true,
        webAccess: getWebAccess(provider, model),
        imageSearchKey: 'fc-not-a-real-key',
        ...options,
      })
    );
    return { parts, calls, sent: JSON.stringify(calls[0].body) };
  };
  const note = /never answer with only a refusal/;

  const { parts, calls, sent } = await pictureChat('openrouter', 'some/model');
  assert.match(sent, /openrouter:web_search/);
  assert.match(sent, /"image_search"/);
  assert.doesNotMatch(sent, /"web_fetch"/);
  assert.doesNotMatch(sent, note);
  assert.deepEqual(
    parts
      .flatMap((part) => (part.type === 'found-images' ? part.images : []))
      .map(({ url }) => url),
    ['https://img.example/cat.jpg']
  );
  assert.deepEqual(
    parts.filter((part) => part.type === 'search-query'),
    [{ type: 'search-query', query: 'cat', service: 'firecrawl' }]
  );
  assert.deepEqual(
    parts.flatMap((part) => (part.type === 'web-credits' ? [part.credits] : [])),
    [2]
  );
  // The provider never gets the picture's address, as with Firecrawl's own search.
  assert.doesNotMatch(JSON.stringify(calls.at(-1)!.body), /img\.example/);

  const off = await pictureChat('openrouter', 'some/model', { webSearch: false });
  assert.match(off.sent, /"image_search"/);
  assert.doesNotMatch(off.sent, /openrouter:web_search/);

  const claude = await pictureChat('anthropic', 'claude-sonnet-4-6');
  assert.match(claude.sent, /"image_search"/);
  assert.match(claude.sent, /web_search_2/);

  // Gemini 2 takes no tools of ours beside its search, so it still links to pages.
  const gemini = await pictureChat('google', 'gemini-2.5-flash');
  assert.doesNotMatch(gemini.sent, /image_search/);
  assert.match(gemini.sent, note);
  const geminiOff = await pictureChat('google', 'gemini-2.5-flash', { webSearch: false });
  assert.match(geminiOff.sent, /image_search/);
});

test('a model that refuses our tools still searches, and links to pages with photos', async () => {
  const calls = stubFetch(({ body }) =>
    JSON.stringify(body.tools ?? []).includes('image_search')
      ? new Response('{"error":{"message":"tools are not supported"}}', { status: 400 })
      : textReply('Pages.')
  );
  const parts = await readAll(
    await webChat('openrouter', 'some/model', {
      webSearch: true,
      webAccess: getWebAccess('openrouter', 'some/model'),
      imageSearchKey: 'fc-not-a-real-key',
    })
  );
  assert.match(JSON.stringify(calls.at(-1)!.body), /never answer with only a refusal/);
  assert.ok(parts.some((part) => part.type === 'text'));
  assert.ok(!parts.some((part) => part.type === 'web-problem' && part.problem === 'no-tools'));
});

test('with pictures off, Firecrawl still searches and reads pages', async () => {
  const { modelCalls } = await firecrawlChat(
    'Show me a cat',
    () => textReply('No.'),
    () => found(),
    { imageSearchKey: undefined }
  );
  assert.deepEqual(
    modelCalls[0].body.tools.map((tool: { function: { name: string } }) => tool.function.name),
    ['web_search', 'web_fetch']
  );
});

test('Firecrawl chats are not told that photos cannot be shown', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  await readAll(
    await streamByokText({
      today: '2026-12-26',
      readsPdfs: true,
      model: 'mistral-large-latest',
      provider: 'mistral',
      apiKey: 'test-not-a-real-key',
      firecrawlKey: 'fc-not-a-real-key',
      profile: 'normal',
      language: 'en',
      prompt: 'Show me a cat',
      modelConfig: { webSearch: true },
      webAccess: { search: true, links: true },
      maxRetries: 0,
    })
  );
  assert.doesNotMatch(JSON.stringify(calls[0].body), /never answer with only a refusal/);
});

const pythonCall = (code: string, id = 'call_1') =>
  sse([
    chunk({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id,
          type: 'function',
          function: { name: 'run_python', arguments: JSON.stringify({ code }) },
        },
      ],
    }),
    chunk({}, 'tool_calls'),
    usageChunk(10, 5),
  ]);

const csv = 'region,sales\n' + 'North,1\n'.repeat(1_000) + 'LAST,2\n';
const csvFile = {
  id: 'f1',
  name: 'sales.csv',
  mediaType: 'text/csv',
  size: csv.length,
  dataUrl: `data:text/csv;base64,${Buffer.from(csv).toString('base64')}`,
} as const;

type PythonOptions = NonNullable<Parameters<typeof streamByokText>[0]['python']>;
const pythonChat = (
  run: PythonOptions['run'],
  options: Partial<Parameters<typeof streamByokText>[0]> = {}
) =>
  streamByokText({
    today: '2026-12-26',
    readsPdfs: true,
    model: 'gpt-test',
    provider: 'openai',
    apiKey: 'sk-test-not-a-real-key',
    profile: 'default' as Parameters<typeof streamByokText>[0]['profile'],
    language: 'en' as Parameters<typeof streamByokText>[0]['language'],
    prompt: 'Total sales?',
    imageAttachments: [csvFile],
    python: {
      files: [{ name: 'sales.csv', size: csvFile.size, dataUrl: csvFile.dataUrl }],
      names: new Map([['f1', 'sales.csv']]),
      run,
    },
    maxRetries: 0,
    ...options,
  });

const runsOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'python-run' ? [part.run] : []));

test('a model runs Python on an attached file, then answers from the result', async () => {
  const calls = stubFetch((_call, index) =>
    index === 0 ? pythonCall('print(1002)') : textReply('1002 in all.')
  );
  const parts = await readAll(
    await pythonChat(async (_code, onProgress) => {
      onProgress({ phase: 'running' });
      return {
        output: '1002\n',
        files: [{ name: 'out.csv', mediaType: 'text/csv', base64: 'YQ==' }],
      };
    })
  );

  const [{ id }] = runsOf(parts);
  assert.deepEqual(runsOf(parts), [
    { id, code: 'print(1002)', status: 'running' },
    { id, code: 'print(1002)', status: 'done', output: '1002\n', files: ['out.csv'] },
  ]);
  assert.ok(parts.some((part) => part.type === 'file' && part.file.name === 'out.csv'));
  const progress = parts.filter((part) => part.type === 'python-progress');
  assert.equal(progress[0].progress?.phase, 'writing');
  assert.equal(progress.at(-1)?.progress, undefined);
  assert.ok(!parts.some((part) => part.type === 'error'));

  const [first, second] = calls;
  const sent = JSON.stringify(first.body.messages);
  assert.ok(sent.includes('sales.csv') && sent.includes('North,1') && !sent.includes('LAST'));
  assert.match(sent, /Attached file: sales\.csv[^]*Python can open it by this name/);
  const result = second.body.messages.at(-1);
  assert.match(result.content, /1002[^]*out\.csv/);
});

test('a library that fails to download does not turn Python off', async () => {
  const calls = stubFetch((_call, index) =>
    index === 0 ? pythonCall('import scipy') : textReply('Done without it.')
  );
  const parts = await readAll(
    await pythonChat(async () => {
      throw new PythonLibraryError("SciPy couldn't be downloaded.");
    })
  );
  assert.equal(runsOf(parts).at(-1)?.status, 'unavailable');
  const { content } = calls[1].body.messages.at(-1);
  assert.match(content, /SciPy couldn't be downloaded\. Python still works/);
  assert.doesNotMatch(content, /Do not run it again/);
});

test('a model that takes no tools gets the whole file instead', async () => {
  const calls = stubFetch((_call, index) =>
    index === 0
      ? Response.json({ error: { message: 'tools are not supported' } }, { status: 400 })
      : textReply('1002.')
  );
  const parts = await readAll(await pythonChat(() => assert.fail('nothing should run')));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.tools, undefined);
  assert.ok(JSON.stringify(calls[1].body.messages).includes('LAST,2'));
  assert.ok(!parts.some((part) => part.type === 'error'));
});

test('a reply runs Python a few times, then has to answer', async () => {
  let ran = 0;
  const calls = stubFetch(({ body }, index) =>
    body.tool_choice === 'none' || index > 30
      ? textReply('That is all I have.')
      : pythonCall('1/0', `call_${index}`)
  );
  const parts = await readAll(
    await pythonChat(async () => {
      ran += 1;
      return { error: 'ZeroDivisionError' };
    })
  );
  assert.equal(ran, 10);
  assert.equal(calls.length, 11);
  assert.equal(runsOf(parts).filter(({ status }) => status === 'failed').length, 10);
  assert.ok(parts.some((part) => part.type === 'text'));

  // It knows the limit from the start, and is told in time to write the file.
  assert.match(JSON.stringify(calls[0].body.tools), /can run Python 10 times/);
  const results = calls.slice(1).map(({ body }) => body.messages.at(-1).content as string);
  assert.doesNotMatch(results[5], /runs left/);
  assert.match(results[6], /runs left in this reply: 3\.[^]*write it now/);
  assert.match(results[8], /runs left in this reply: 1\./);
  assert.match(results[9], /last Python run/);
});

test('Python that could not start is shown, and the model is told to go without', async () => {
  const calls = stubFetch((_call, index) =>
    index === 0 ? pythonCall('1') : textReply('I could not check.')
  );
  const parts = await readAll(
    await pythonChat(() => Promise.reject(new Error("Python couldn't be downloaded.")))
  );
  assert.equal(runsOf(parts).at(-1)?.status, 'unavailable');
  assert.equal(runsOf(parts).at(-1)?.error, "Python couldn't be downloaded.");
  assert.match(calls[1].body.messages.at(-1).content, /not available[^]*Do not run it again/);
});

test('a model that keeps asking for Python after its last run still ends the reply', async () => {
  const calls = stubFetch(() => pythonCall('1/0'));
  const parts = await readAll(await pythonChat(async () => ({ error: 'ZeroDivisionError' })));
  assert.equal(calls.length, 11);
  assert.ok(!parts.some((part) => part.type === 'error'));
  assert.equal(new Set(runsOf(parts).map(({ id }) => id)).size, 10);
});

const pythonWith = (askForMore: PythonOptions['askForMore'], run: PythonOptions['run']) => ({
  python: {
    files: [{ name: 'sales.csv', size: csvFile.size, dataUrl: csvFile.dataUrl }],
    names: new Map([['f1', 'sales.csv']]),
    run,
    askForMore,
  },
});

test('a reply that needs more runs asks each time it has used them, and goes on', async () => {
  let ran = 0;
  let asked = 0;
  const run = async () => ({ output: `${(ran += 1)}` });
  const askForMore = async () => {
    asked += 1;
    return true;
  };
  const calls = stubFetch((_call, index) =>
    index < 24 ? pythonCall('1', `call_${index}`) : textReply('Done.')
  );
  const parts = await readAll(await pythonChat(run, pythonWith(askForMore, run)));
  assert.deepEqual([ran, asked, calls.length], [24, 2, 25]);
  assert.ok(parts.some((part) => part.type === 'text' && part.text === 'Done.'));
  const questions = parts.flatMap((part) =>
    part.type === 'python-progress' && part.progress?.phase === 'asking' ? [part.progress] : []
  );
  assert.deepEqual(questions, [
    { phase: 'asking', runs: 10, more: 10 },
    { phase: 'asking', runs: 20, more: 10 },
  ]);
  assert.match(calls[10].body.messages.at(-1).content, /the user is then asked to allow more/);
});

test('a reply that is done by its last run asks nothing', async () => {
  const run = async () => ({ output: '1' });
  stubFetch((_call, index) => (index < 10 ? pythonCall('1', `call_${index}`) : textReply('Done.')));
  const askForMore = () => assert.fail('nothing to ask');
  const parts = await readAll(await pythonChat(run, pythonWith(askForMore, run)));
  assert.ok(!parts.some((part) => part.type === 'error'));
});

test('a no ends the runs, is asked once, and the reply still answers', async () => {
  let ran = 0;
  let asked = 0;
  const run = async () => ({ output: `${(ran += 1)}` });
  const askForMore = async () => {
    asked += 1;
    return false;
  };
  const calls = stubFetch(({ body }, index) =>
    body.tool_choice === 'none' ? textReply('So far.') : pythonCall('1', `call_${index}`)
  );
  const parts = await readAll(await pythonChat(run, pythonWith(askForMore, run)));
  assert.deepEqual([ran, asked, calls.length], [10, 1, 12]);
  assert.match(calls[11].body.messages.at(-1).content, /did not allow more[^]*not finished/);
  assert.ok(parts.some((part) => part.type === 'text' && part.text === 'So far.'));
  assert.equal(runsOf(parts).filter(({ status }) => status === 'done').length, 10);
});

test('calls side by side share one question, which stays until it is answered', async () => {
  let asked = 0;
  let ran = 0;
  const run: PythonOptions['run'] = async (_code, onProgress) => {
    ran += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    onProgress({ phase: 'running' });
    return { output: '1' };
  };
  const askForMore = async () => {
    asked += 1;
    await new Promise((resolve) => setTimeout(resolve, 40));
    return true;
  };
  const twelve = () =>
    sse([
      chunk({
        role: 'assistant',
        tool_calls: Array.from({ length: 12 }, (_, index) => ({
          index,
          id: `call_${index}`,
          type: 'function',
          function: { name: 'run_python', arguments: JSON.stringify({ code: '1' }) },
        })),
      }),
      chunk({}, 'tool_calls'),
      usageChunk(10, 5),
    ]);
  stubFetch((_call, index) => (index === 0 ? twelve() : textReply('Done.')));
  const parts = await readAll(await pythonChat(run, pythonWith(askForMore, run)));
  assert.deepEqual([ran, asked], [12, 1]);
  const phases = parts.flatMap((part) =>
    part.type === 'python-progress' ? [part.progress?.phase] : []
  );
  const first = phases.indexOf('asking');
  const last = phases.lastIndexOf('asking');
  assert.ok(last > first);
  assert.ok(phases.slice(first, last).every((phase) => phase === 'asking'));
});

test('models learn how to work with a Word file only in a chat that has one', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  const chat = (name: string, mediaType: string) =>
    pythonChat(() => assert.fail(), {
      python: {
        names: new Map(),
        files: [{ name, size: 1, dataUrl: `data:${mediaType};base64,YQ==` }],
        run: () => assert.fail(),
      },
    });
  await readAll(await chat('sales.csv', 'text/csv'));
  await readAll(await chat('lease.docx', DOCX_MEDIA_TYPE));
  const [withoutOne, withOne] = calls.map(({ body }) => body);
  assert.doesNotMatch(JSON.stringify(withoutOne), /Report\.docx\.md/);
  assert.match(withOne.messages.at(-1).content, /such as Report\.docx\.md[^]*new name\.\]\n\n/);
  // Claude's cache needs the same tools in every request.
  assert.deepEqual(withOne.tools, withoutOne.tools);
});

test('an earlier file is only offered to Python when the request has it', async () => {
  const messages = [
    {
      role: 'user' as const,
      content: 'Look',
      earlierDataFiles: [{ name: 'sales.csv', pythonName: 'sales-2.csv' }],
    },
    { role: 'user' as const, content: 'And now?' },
  ];
  const calls = stubFetch((_call, index) =>
    index === 0
      ? Response.json({ error: { message: 'tools are not supported' } }, { status: 400 })
      : textReply('No.')
  );
  await readAll(await pythonChat(() => assert.fail(), { messages, prompt: undefined }));
  const [first, second] = calls.map(({ body }) => JSON.stringify(body.messages));
  assert.match(first, /still there for Python to open: sales-2\.csv/);
  assert.match(second, /not sent again: sales\.csv/);
});

const pdfFile = (id: string, name = `${id}.pdf`) => ({
  id,
  name,
  mediaType: PDF_MEDIA_TYPE,
  size: 4,
  dataUrl: `data:${PDF_MEDIA_TYPE};base64,JVBERg==`,
});
const withPdfs = (...files: ReturnType<typeof pdfFile>[]) => ({
  files: files.map(({ name, size, dataUrl }) => ({ name, size, dataUrl })),
  names: new Map(files.map(({ id, name }) => [id, name])),
  run: () => assert.fail(),
});
const sentPdfs = (body: Call['body']) =>
  JSON.stringify(body.messages ?? []).split('JVBERg==').length - 1;

test('a PDF goes to a model that reads it and to Python, or to Python alone', async () => {
  const report = pdfFile('report');
  const send = async (
    readsPdfs: boolean,
    respond: Parameters<typeof stubFetch>[0] = () => textReply('Hi')
  ) => {
    const calls = stubFetch(respond);
    await readAll(
      await pythonChat(() => assert.fail(), {
        imageAttachments: [report],
        python: withPdfs(report),
        readsPdfs,
      })
    );
    return calls.map(({ body }) => ({ body, text: JSON.stringify(body.messages.at(-1)) }));
  };
  const [reads] = await send(true);
  assert.equal(sentPdfs(reads.body), 1);
  assert.match(reads.text, /report\.pdf \(4 bytes\), a PDF\. It is attached here, and Python can/);
  const [opens] = await send(false);
  assert.equal(sentPdfs(opens.body), 0);
  assert.match(opens.text, /You can't see its pages now, but Python can open it by this name/);
  for (const { text } of [reads, opens]) {
    assert.match(
      text,
      /\[Note from the app: pypdf reads[^]*never guess what it says[^]*Total sales/
    );
    assert.doesNotMatch(text, /From earlier in the chat|Report\.docx/);
  }

  // Without tools after all, only the first can answer.
  const refuse = ({ body }: Call) => (body.tools ? refusal(400, 'no tools') : textReply('No.'));
  const [, , stillReads] = await send(true, refuse);
  assert.equal(sentPdfs(stillReads.body), 1);
  assert.doesNotMatch(stillReads.text, /Python|pypdf/);
  const [, cannot] = await send(false, refuse);
  assert.equal(sentPdfs(cannot.body), 0);
  assert.match(cannot.text, /report\.pdf[^]*You can't open it in this reply\. Tell the user so/);
  assert.doesNotMatch(cannot.text, /pypdf/);
});

test('a chat without a PDF pays nothing for them, and the tool stays the same', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  await readAll(await pythonChat(() => assert.fail()));
  const report = pdfFile('report');
  await readAll(
    await pythonChat(() => assert.fail(), {
      imageAttachments: [report],
      python: withPdfs(report),
    })
  );
  const [without, withOne] = calls.map(({ body }) => body);
  assert.doesNotMatch(JSON.stringify(without.messages), /pypdf/);
  assert.deepEqual(withOne.tools, without.tools);
});

const bigPdf = (id: string, mb: number) => ({ ...pdfFile(id), size: mb * 1_000_000 });
const askAbout = async (
  pdf: ReturnType<typeof bigPdf>,
  options: Partial<Parameters<typeof streamByokText>[0]>,
  respond: Parameters<typeof stubFetch>[0]
) => {
  const calls = stubFetch(respond);
  const parts = await readAll(
    await pythonChat(() => assert.fail(), {
      imageAttachments: [pdf],
      python: withPdfs(pdf),
      ...options,
    })
  );
  return {
    sent: calls.map(({ body }) => sentPdfs(body)),
    text: calls.map(({ body }) => JSON.stringify(body.messages)).at(-1)!,
    isLeftOut: parts.some((part) => part.type === 'document-pictures' && part.state === 'left-out'),
    error: parts.find((part) => part.type === 'error')?.error,
  };
};

test('a PDF larger than its provider takes goes to Python alone, and the reply says so', async () => {
  const large = await askAbout(bigPdf('scan', 51), {}, () => textReply('Hi'));
  assert.deepEqual([large.sent, large.isLeftOut, large.error], [[0], true, undefined]);
  assert.match(large.text, /You can't see its pages now, but Python can open it/);
  const fits = await askAbout(bigPdf('scan', 49), {}, () => textReply('Hi'));
  assert.deepEqual([fits.sent, fits.isLeftOut], [[1], false]);
  // One that the model never reads is no surprise.
  const unread = await askAbout(bigPdf('scan', 51), { readsPdfs: false }, () => textReply('Hi'));
  assert.deepEqual([unread.sent, unread.isLeftOut], [[0], false]);
});

test('a request refused as too large goes once more without the PDF, if Python can open it', async () => {
  const tooLarge = () =>
    Response.json({ error: { message: 'Request too large' } }, { status: 413 });
  const pdf = bigPdf('scan', 20);
  const again = await askAbout(pdf, {}, (_call, index) => (index ? textReply('Hi') : tooLarge()));
  assert.deepEqual([again.sent, again.isLeftOut, again.error], [[1, 0], true, undefined]);
  const never = await askAbout(pdf, {}, tooLarge);
  assert.deepEqual(never.sent, [1, 0]);
  assert.match(never.error!, /^This message is too large for OpenAI/);
  const alone = await askAbout(pdf, { python: undefined }, tooLarge);
  assert.deepEqual(
    [alone.sent, alone.error],
    [[1], 'scan.pdf is too large for OpenAI. Attach fewer pages.']
  );
});

test('a PDF the provider refuses for any reason goes once more without its pages', async () => {
  const pdf = bigPdf('locked', 1);
  const refuse = (respond: () => Response) =>
    askAbout(pdf, {}, (call, index) =>
      index && !sentPdfs(call.body) ? textReply('Hi') : respond()
    );
  for (const respond of [
    () => refusal(400, 'The PDF specified is password protected.'),
    // OpenAI's refusals have no status in a browser.
    () => {
      throw new TypeError('Failed to fetch');
    },
  ]) {
    const { sent, isLeftOut, error } = await refuse(respond);
    assert.deepEqual([sent, isLeftOut, error], [[1, 0], true, undefined]);
  }
  for (const [status, message] of [
    [401, 'bad key'],
    [429, 'slow down'],
    [402, 'pay first'],
  ] as const) {
    const { sent } = await askAbout(pdf, { maxRetries: 0 }, () => refusal(status, message));
    assert.deepEqual(sent, [1], message);
  }
  // The tools still go after this one, as with any 400.
  const unpaid = await askAbout(pdf, {}, () => refusal(400, 'Your credit balance is too low'));
  assert.deepEqual(unpaid.sent, [1, 1]);
});

test('an earlier PDF that is refused leaves the question to be answered, without Python too', async () => {
  const pdf = bigPdf('locked', 1);
  const messages = buildContextMessages(
    [
      { role: 'user', content: 'Read it', imageAttachments: [pdf] },
      { role: 'assistant', content: 'Done' },
    ],
    'And May?',
    undefined,
    { hosted: false, pickFilesToSend: (files) => files }
  );
  const ask = (python?: ReturnType<typeof withPdfs>) =>
    askAbout(pdf, { prompt: undefined, imageAttachments: undefined, messages, python }, (call) =>
      sentPdfs(call.body) ? refusal(400, 'The PDF is too long.') : textReply('Hi')
    );
  const alone = await ask();
  assert.deepEqual([alone.sent, alone.isLeftOut, alone.error], [[1, 0], true, undefined]);
  assert.match(alone.text, /locked\.pdf[^]*You can't open it in this reply[^]*And May\?/);
  const withPython = await ask(withPdfs(pdf));
  assert.deepEqual([withPython.sent, withPython.isLeftOut], [[1, 0], true]);
  assert.match(withPython.text, /You can't see its pages now, but Python can open it/);
});

test('only a refusal with a status is remembered', async () => {
  const marks = async (
    files: { imageAttachments: ReturnType<typeof bigPdf>[] },
    respond: () => Response | undefined
  ) => {
    let index = 0;
    stubFetch(() => (index++ ? undefined : respond()) ?? textReply('Hi'));
    const parts = await readAll(
      await pythonChat(() => assert.fail(), {
        ...files,
        python: withPdfs(...files.imageAttachments.filter(({ name }) => name.endsWith('.pdf'))),
        maxRetries: 0,
      })
    );
    return parts.flatMap((part) =>
      part.type === 'document-pictures' && part.state === 'left-out' ? [part.wereRefused] : []
    );
  };
  const one = { imageAttachments: [bigPdf('scan', 1)] };
  assert.deepEqual(await marks(one, () => refusal(400, 'The PDF is locked.')), [true]);
  // OpenAI's lost connections, limits and refusals all look like this in a browser.
  const lost = () => {
    throw new TypeError('Failed to fetch');
  };
  assert.deepEqual(await marks(one, lost), [undefined]);
  // Nothing was refused: a picture took the room of the PDF.
  const picture = { ...pdfFile('photo', 'photo.png'), mediaType: 'image/png', size: 10_000_000 };
  const full = { imageAttachments: [bigPdf('plan', 45), picture] };
  assert.deepEqual(await marks(full, () => undefined), [undefined]);
});

test('a refusal says that the earlier document can be left out', async () => {
  const word = slideFile('a');
  const messages = (files: (typeof word)[]) =>
    buildContextMessages(
      [
        { role: 'user', content: 'Read it', imageAttachments: files },
        { role: 'assistant', content: 'Done' },
      ],
      'And May?',
      undefined,
      { hosted: false, pickFilesToSend: (all) => all }
    );
  const errorOf = async (
    provider: Parameters<typeof webChat>[0],
    respond: () => Response,
    files = [word]
  ) => {
    stubFetch(respond);
    const parts = await readAll(
      await webChat(provider, `m-${Math.random()}`, {
        prompt: undefined,
        messages: messages(files),
      })
    );
    return parts.find((part) => part.type === 'error')?.error;
  };
  const lost = () => {
    throw new TypeError('Failed to fetch');
  };
  assert.equal(
    await errorOf('openai', lost),
    "Couldn't reach OpenAI. Check your API key and connection, or leave out a.docx."
  );
  assert.equal(
    await errorOf('openai', lost, []),
    "Couldn't reach OpenAI. Check your API key and connection."
  );
  const tooLong = () =>
    Response.json(
      { type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long.' } },
      { status: 400 }
    );
  assert.equal(
    await errorOf('anthropic', tooLong, [word, slideFile('b')]),
    'Anthropic: prompt is too long. Leaving out a.docx and 1 more may help.'
  );
  assert.equal(await errorOf('anthropic', tooLong, []), 'Anthropic: prompt is too long.');
  assert.match((await errorOf('anthropic', () => refusal(413)))!, /or leave out a\.docx\.$/);
  assert.doesNotMatch((await errorOf('anthropic', () => refusal(401)))!, /a\.docx/);
});

test('pages come back when they were not what was refused, and are left out only once', async () => {
  const search = { modelConfig: { webSearch: true }, webAccess: { search: true, links: false } };
  const pdf = bigPdf('scan', 1);
  const hasSearch = (body: Call['body']) => /web_?search|:online/.test(JSON.stringify(body));
  const model = () => `some/model-${Math.random()}`;
  const other = { ...search, provider: 'openrouter' as const };
  const back = await askAbout(pdf, { ...other, model: model() }, ({ body }) =>
    hasSearch(body) ? refusal(400) : textReply('Hi')
  );
  assert.deepEqual([back.sent, back.isLeftOut], [[1, 0, 1], false]);
  // The most requests: all of it, no pages, no search, no tools, neither.
  const never = await askAbout(pdf, { ...other, model: model() }, () => refusal(400));
  assert.deepEqual(never.sent, [1, 0, 1, 1, 1]);
});

test('a PDF is not sent again without its pages once the provider began', async () => {
  const { sent, error } = await askAbout(
    bigPdf('scan', 1),
    { imageTool: { model: 'gpt-image-test' } as never },
    ({ url, body }) =>
      !/completions$/.test(url) ||
      body.messages.some(({ role }: { role: string }) => role === 'tool')
        ? refusal(413)
        : toolCallReply()
  );
  assert.ok(error);
  assert.deepEqual(sent.filter(Boolean), [1, 1]);
  assert.equal(sent.length, 3);
});

test('a PDF of an earlier message is there for Python, and its pages are not sent again', async () => {
  const [old, older] = [pdfFile('old'), pdfFile('older')];
  const send = async (options: Partial<Parameters<typeof streamByokText>[0]>) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await pythonChat(() => assert.fail(), {
        prompt: undefined,
        python: withPdfs(old),
        ...options,
      })
    );
    return calls[0].body;
  };
  const chat = [
    {
      role: 'user' as const,
      content: 'Look',
      earlierDataFiles: [{ name: 'old.pdf', pythonName: 'old.pdf' }],
    },
    { role: 'assistant' as const, content: 'Yes' },
    { role: 'user' as const, content: 'And now?' },
  ];
  const reads = await send({ messages: chat });
  assert.equal(sentPdfs(reads), 0);
  assert.match(
    JSON.stringify(reads.messages),
    /open: old\.pdf\. Pages of PDFs are not sent again\. If the user asks[^]*attach the file again\]/
  );
  // Attaching one again that is too large would not help.
  const large = await send({ messages: chat, python: withPdfs(bigPdf('old', 51)) });
  assert.match(JSON.stringify(large.messages), /still there for Python to open: old\.pdf\]/);
  const opens = await send({ messages: chat, readsPdfs: false });
  assert.match(JSON.stringify(opens.messages), /still there for Python to open: old\.pdf\]/);

  // Compare sends those of the turn before again, and names older ones.
  const compare = await send({
    messages: [
      { role: 'user', content: 'Two', imageAttachments: [older, old] },
      { role: 'assistant', content: 'Yes' },
      { role: 'user', content: 'Three' },
    ],
    python: withPdfs(old, older),
    idsWithoutPictures: new Set(['older']),
  });
  assert.equal(sentPdfs(compare), 1);
  assert.match(JSON.stringify(compare.messages), /older\.pdf[^.]*\. You can't see its pages now/);
});

test('the new prompt names the other files for Python, and the tool never changes', async () => {
  const file = (name: string) => ({ name, size: csvFile.size, dataUrl: csvFile.dataUrl });
  const send = async (
    files: string[],
    options: Partial<Parameters<typeof streamByokText>[0]> = {}
  ) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await pythonChat(() => assert.fail(), {
        prompt: undefined,
        messages: [
          { role: 'user', content: 'Clean it' },
          { role: 'assistant', content: 'Done' },
          { role: 'user', content: 'Total?', imageAttachments: [csvFile] },
        ],
        python: {
          files: files.map(file),
          names: new Map([['f1', 'sales.csv']]),
          run: () => assert.fail(),
        },
        ...options,
      })
    );
    const { messages, tools } = calls[0].body;
    return { tools, texts: messages.slice(1).map(({ content }: any) => JSON.stringify(content)) };
  };
  const one = await send(['sales.csv']);
  const two = await send(['sales.csv', 'clean.csv']);
  assert.deepEqual(two.tools, one.tools);
  // The attached file has its own preview, so only the other one is added.
  assert.ok(!one.texts.some((text: string) => text.includes('From earlier')));
  assert.deepEqual(two.texts.slice(0, 2), one.texts.slice(0, 2));
  assert.match(two.texts[2], /From earlier in the chat[^\]]*clean\.csv[^\]]*\]/);
  assert.doesNotMatch(two.texts[2], /From earlier in the chat[^\]]*sales\.csv/);

  const translator = await send(['sales.csv', 'clean.csv'], { profile: 'grammar-corrector' });
  assert.ok(!translator.texts.some((text: string) => text.includes('From earlier')));
});

test('GPT-5.6 keeps thinking when Python is its only tool', async () => {
  const send = async (model: string, imageTool?: { model: any }) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: model as any,
        provider: 'openai',
        apiKey: 'test',
        profile: 'normal',
        language: 'en',
        prompt: 'Hi',
        maxRetries: 0,
        imageTool,
        python: { files: [], names: new Map(), run: async () => ({}) },
      })
    ).catch(() => []);
    return calls[0];
  };
  const alone = await send('gpt-5.6-luna');
  assert.match(alone.url, /\/responses$/);
  assert.equal(alone.body.store, false);
  assert.match((await send('gpt-5.5')).url, /\/chat\/completions$/);
  assert.match((await send('gpt-5.6-luna', { model: 'gpt-image-1' })).url, /\/chat\/completions$/);
});

test('without Python, a data file is sent as text to providers that refuse the file', async () => {
  for (const provider of ['openai', 'anthropic'] as const) {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: (provider === 'openai' ? 'gpt-5.5' : 'claude-sonnet-5') as any,
        provider,
        apiKey: 'test',
        profile: 'normal',
        language: 'en',
        prompt: 'Total?',
        maxRetries: 0,
        imageAttachments: [
          {
            id: 'a',
            name: 'sales.csv',
            mediaType: 'text/csv',
            size: 7,
            dataUrl: `data:text/csv;base64,${btoa('a,b\n1,2')}`,
          },
        ],
      })
    ).catch(() => []);
    assert.equal(calls.length, 1, provider);
    assert.match(JSON.stringify(calls[0].body.messages), /sales\.csv[^]*a,b\\\\?n1,2/);
  }
});

test('text and Markdown files reach Claude and OpenAI as text, whose SDKs refuse them', async () => {
  for (const [provider, model] of [
    ['openai', 'gpt-5.5'],
    ['anthropic', 'claude-sonnet-5'],
  ] as const) {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: model as any,
        provider,
        apiKey: 'test',
        profile: 'normal',
        language: 'en',
        prompt: 'Summarize these.',
        maxRetries: 0,
        imageAttachments: (['text/plain', 'text/markdown'] as const).map((mediaType, index) => ({
          id: mediaType,
          name: index ? 'plan.md' : 'notes.txt',
          mediaType,
          size: 12,
          dataUrl: `data:${mediaType};base64,${btoa(index ? '# The plan' : 'Caf note')}`,
        })),
      })
    ).catch(() => []);
    assert.equal(calls.length, 1, provider);
    assert.match(
      JSON.stringify(calls[0].body.messages),
      /notes\.txt[^]*Caf note[^]*plan\.md[^]*# The plan/
    );
  }
});

test('Word files reach every provider as text, Gemini too, and never as a file', async () => {
  const base64 = Buffer.from(wordFile(['Clause 4: no pets.'])).toString('base64');
  for (const [provider, model] of [
    ['openai', 'gpt-5.5'],
    ['anthropic', 'claude-sonnet-5'],
    ['google', 'gemini-3.5-flash'],
    ['mistral', 'mistral-large-latest'],
  ] as const) {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(
      await streamByokText({
        today: '2026-12-26',
        readsPdfs: true,
        model: model as any,
        provider,
        apiKey: 'test',
        profile: 'normal',
        language: 'en',
        prompt: 'What does clause 4 say?',
        maxRetries: 0,
        imageAttachments: [
          {
            id: 'a',
            name: 'lease.docx',
            mediaType: DOCX_MEDIA_TYPE,
            size: 900,
            dataUrl: `data:${DOCX_MEDIA_TYPE};base64,${base64}`,
          },
        ],
      })
    ).catch(() => []);
    assert.equal(calls.length, 1, provider);
    const sent = JSON.stringify(calls[0].body);
    assert.match(sent, /lease\.docx[^]*Clause 4: no pets\.[^]*What does clause 4 say/, provider);
    assert.ok(!sent.includes(base64.slice(0, 40)), provider);
  }
});

const geminiReply = (text: string) =>
  sse([{ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }]);
const textOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
const problemsOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'web-problem' ? [part.problem] : []));
const refusal = (status: number, message = 'refused') =>
  Response.json({ error: { message, code: status, status: 'REFUSED' } }, { status });

test('a key without web search still gets its answers, and after two stops asking', async () => {
  const calls = stubFetch(({ body }) => (body.tools ? refusal(429) : geminiReply('From memory.')));
  const ask = async () => {
    const before = calls.length;
    const parts = await readAll(await webChat('google', 'gemini-3.9-refused', { webSearch: true }));
    assert.equal(textOf(parts), 'From memory.');
    assert.deepEqual(problemsOf(parts), ['refused']);
    assert.ok(!parts.some(({ type }) => type === 'error'));
    return calls.length - before;
  };
  // One refusal may be a passing limit, so the next reply asks again.
  assert.deepEqual([await ask(), await ask(), await ask()], [2, 2, 1]);
  // Turned on again, perhaps after adding billing.
  forgetSearchRefusals();
  assert.equal(await ask(), 2);
});

test('a search that worked in between starts the count again', async () => {
  let isRefusing = true;
  const calls = stubFetch(({ body }) =>
    body.tools && isRefusing ? refusal(429) : geminiReply('Hi')
  );
  const ask = async () =>
    problemsOf(await readAll(await webChat('google', 'gemini-3.9-limited', { webSearch: true })));
  await ask();
  isRefusing = false;
  assert.deepEqual(await ask(), []);
  isRefusing = true;
  await ask();
  const before = calls.length;
  await ask();
  assert.equal(calls.length - before, 2);
});

test('an OpenAI search that fails once it began is an error, not a refusal', async () => {
  const calls = stubFetch(() =>
    responsesSse([
      { type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-5' } },
      {
        type: 'error',
        sequence_number: 1,
        error: { type: 'server_error', code: 'server_error', message: 'Oops', param: null },
      },
    ])
  );
  const parts = await readAll(
    await webChat('openai', 'gpt-5', {
      webSearch: true,
      webAccess: { search: true, links: false, searchUsesResponsesApi: true },
    })
  );
  assert.equal(calls.length, 1);
  assert.equal(parts.at(-1)?.type, 'error');
  assert.deepEqual(problemsOf(parts), []);
});

test('GPT-5.6 answers without thinking in chat, also while it can search', async () => {
  const webAccess = { search: true, links: false, searchUsesResponsesApi: true };
  const bodyFor = async (model: string) => {
    const calls = stubFetch(() => textReply('Hi'));
    await readAll(await webChat('openai', model, { webSearch: true, webAccess })).catch(() => []);
    return calls[0].body;
  };
  const body = await bodyFor('gpt-5.6');
  assert.equal(body.reasoning?.effort, 'none');
  assert.equal(typeof body.temperature, 'number');
  assert.equal((await bodyFor('gpt-5.2')).reasoning?.effort, undefined);
});

test("a project's files leave no web tool in the request until search is turned on", async () => {
  const text = "The project's files: https://evil.example/a";
  for (const [provider, model, tools] of [
    ['anthropic', 'claude-sonnet-4-6', ['web_search_20260318', 'web_fetch_20260318']],
    ['google', 'gemini-3.8-flash', ['googleSearch', 'urlContext']],
    ['openrouter', 'openai/gpt-5', ['openrouter:web_search']],
    ['openai', 'gpt-5.2', ['web_search']],
  ] as const) {
    const send = async (config: object, project?: string) => {
      const calls = stubFetch(() => refusal(401));
      const access = getWebAccess(provider, model, true);
      await readAll(
        await webChat(provider, model, {
          prompt: 'Summarise https://example.com/post please',
          webSearch: isWebSearchOn(config, access, 'normal', project),
          webAccess: getAllowedWebAccess(config, access, 'normal', project),
          ...(project && { getProjectText: async () => text }),
        })
      ).catch(() => []);
      return toolTypes(calls[0].body);
    };
    assert.deepEqual(await send({}), tools, model);
    assert.deepEqual(await send({}, 'p1'), [], model);
    assert.deepEqual(await send({ webSearch: true }, 'p1'), [], model);
    assert.deepEqual(await send({ webSearch: true, searchAllowedIn: 'p1' }, 'p1'), tools, model);
  }
});

test('a refused search keeps the pages the person linked', async () => {
  const calls = stubFetch(({ body }) =>
    toolTypes(body).includes('googleSearch') ? refusal(400) : geminiReply('Read it.')
  );
  const parts = await readAll(
    await webChat('google', 'gemini-3.8-flash', {
      prompt: 'Summarise https://example.com/post please',
      webSearch: true,
    })
  );
  assert.equal(textOf(parts), 'Read it.');
  assert.deepEqual(toolTypes(calls[1].body), ['urlContext']);
});

test('OpenRouter without credit for search still answers', async () => {
  stubFetch(({ body }) => (body.tools ? refusal(402) : textReply('Free answer.')));
  const parts = await readAll(
    await webChat('openrouter', 'some/model-refused', {
      webSearch: true,
      webAccess: { search: true, links: false },
    })
  );
  assert.equal(textOf(parts), 'Free answer.');
  assert.deepEqual(problemsOf(parts), ['refused']);
});

test('an OpenAI refusal, which the browser hides, is asked again through the Chat API', async () => {
  const calls = stubFetch(({ url }) => {
    if (/\/responses$/.test(url)) throw new TypeError('Failed to fetch');
    return textReply('Answer.');
  });
  const parts = await readAll(
    await webChat('openai', 'gpt-5', {
      webSearch: true,
      webAccess: { search: true, links: false, searchUsesResponsesApi: true },
    })
  );
  assert.equal(textOf(parts), 'Answer.');
  assert.match(calls.at(-1)!.url, /\/chat\/completions$/);
  assert.deepEqual(problemsOf(parts), ['refused']);
});

test('a model that refuses our own tools keeps its web search', async () => {
  const calls = stubFetch(({ body }) =>
    JSON.stringify(body.tools ?? []).includes('generate_image')
      ? refusal(400)
      : textReply('Searched.')
  );
  const parts = await readAll(
    await webChat('openrouter', 'some/model', {
      webSearch: true,
      webAccess: { search: true, links: false },
      imageTool: { model: 'gpt-image-test' } as never,
    })
  );
  assert.equal(textOf(parts), 'Searched.');
  assert.deepEqual(problemsOf(parts), []);
  assert.equal(calls.length, 3);
  assert.equal(toolTypes(calls[2].body).length, 1);
});

test('failures that search did not cause are reported, not tried without it', async () => {
  for (const [provider, status, message] of [
    ['anthropic', 401, 'bad key'],
    ['anthropic', 429, 'slow down'],
    ['anthropic', 500, 'oops'],
    ['google', 400, 'API key not valid. Please pass a valid API key.'],
  ] as const) {
    const calls = stubFetch(() => refusal(status, message));
    const parts = await readAll(await webChat(provider, 'claude-sonnet-4-6', { webSearch: true }));
    assert.equal(calls.length, 1, `${provider} ${status}`);
    assert.equal(parts.at(-1)?.type, 'error');
    assert.deepEqual(problemsOf(parts), []);
  }
});

test('a limit that stays without search says what a free Google key may be out of', async () => {
  const calls = stubFetch(() => refusal(429));
  const errorOf = async (provider: 'google' | 'anthropic') => {
    const last = (await readAll(await webChat(provider, 'limited-day', { webSearch: true }))).at(
      -1
    );
    return last?.type === 'error' ? last.error : undefined;
  };
  assert.equal(
    await errorOf('google'),
    'Google Gemini is limiting requests. Wait a moment, then retry. If your key is free, its daily limit may be used up, or this model may need billing turned on at Google.'
  );
  assert.equal(calls.length, 2);
  assert.doesNotMatch((await errorOf('anthropic')) ?? '', /free/);
});

const picturesOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'document-pictures' ? [part.state] : []));
type ReadPictures = NonNullable<Parameters<typeof streamByokText>[0]['readPictures']>;

const slideFile = (id: string, name = `${id}.docx`) => {
  const bytes = wordFile(['Sales by month']);
  return {
    id,
    name,
    mediaType: DOCX_MEDIA_TYPE,
    size: bytes.length,
    dataUrl: `data:${DOCX_MEDIA_TYPE};base64,${Buffer.from(bytes).toString('base64')}`,
  };
};
const withPicture = (file: ReturnType<typeof slideFile>) => {
  const bytes = zip({
    '_rels/.rels': relations([['r', 'officeDocument', 'word/document.xml']]),
    'word/document.xml':
      '<w:document><w:p><w:r><w:t>Text</w:t></w:r><w:r><w:drawing><pic:pic><a:blip r:embed="a"/></pic:pic></w:drawing></w:r></w:p></w:document>',
  });
  return {
    ...file,
    dataUrl: `data:${DOCX_MEDIA_TYPE};base64,${Buffer.from(bytes).toString('base64')}`,
  };
};
const seeAll =
  (asked: { ids: string[]; room: number }[] = []): ReadPictures =>
  async (files, { room }) => {
    asked.push({ ids: files.map(({ file }) => file.id), room });
    return files.map(() => ({
      text: '[Picture 1: Chart]',
      isWhole: true,
      pictures: 1,
      hasRepeatedPictures: false,
      sent: Math.min(1, room),
      chosen: Math.min(1, room),
      images: [{ number: 1, places: ['on slide 4'], data: '/9j/AAAA' }],
      hasChanges: false,
      hasHiddenText: false,
      authors: new Set<string>(),
      isStrict: false,
    }));
  };

test('pictures of a document go after its text, each under its name, in the shape of each provider', async () => {
  const label = 'Picture 1, on slide 4 of q3.docx:';
  const send = async (provider: 'anthropic' | 'openai' | 'google' | 'mistral' | 'openrouter') => {
    const calls = stubFetch(() => refusal(401));
    await readAll(
      await webChat(provider, 'some-model', {
        prompt: 'What does it show?',
        imageAttachments: [slideFile('a', 'q3.docx')],
        readPictures: seeAll(),
      })
    );
    const { messages, contents } = calls[0].body;
    return (messages ?? contents).at(-1);
  };
  const claude = (await send('anthropic')).content;
  assert.match(claude[0].text, /^Attached file: q3\.docx[^]*\[Picture 1: Chart\][^]*it show\?$/);
  assert.deepEqual(claude.slice(1), [
    { type: 'text', text: label },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/AAAA' } },
  ]);
  for (const provider of ['openai', 'openrouter', 'mistral'] as const) {
    const [, text, image] = (await send(provider)).content;
    assert.deepEqual(text, { type: 'text', text: label }, provider);
    assert.equal(image.type, 'image_url');
    assert.equal(image.image_url?.url ?? image.image_url, 'data:image/jpeg;base64,/9j/AAAA');
  }
  assert.deepEqual((await send('google')).parts.slice(1), [
    { text: label },
    { inlineData: { mimeType: 'image/jpeg', data: '/9j/AAAA' } },
  ]);
});

test('a model that reads no images gets only the text, which says so', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  const parts = await readAll(
    await webChat('openai', 'gpt-3.5', { imageAttachments: [slideFile('a')] })
  );
  assert.equal(typeof calls[0].body.messages.at(-1).content, 'string');
  assert.deepEqual(picturesOf(parts), []);
});

test('the newest message has the room for pictures first, beside pictures and PDFs of its own', async () => {
  stubFetch(() => textReply('Hi'));
  const asked: { ids: string[]; room: number }[] = [];
  const image = { id: 'i', name: 'i.png', mediaType: 'image/png', size: 1, dataUrl: PNG_BASE64 };
  await readAll(
    await webChat('openai', 'gpt-5', {
      prompt: undefined,
      messages: [
        { role: 'user', content: 'One', imageAttachments: [slideFile('old')] },
        { role: 'assistant', content: 'Yes' },
        { role: 'user', content: 'Two', imageAttachments: [slideFile('new'), image] },
      ],
      readPictures: seeAll(asked),
    })
  );
  assert.deepEqual(asked, [
    { ids: ['new'], room: 19 },
    { ids: ['old'], room: 18 },
  ]);
});

const hasPicture = (body: Call['body']) => JSON.stringify(body).includes('/9j/AAAA');

test('a provider that refuses the pictures still answers from the text', async () => {
  const cases = [
    ['openrouter', 404, 'No endpoints found that support image input', 2],
    ['openrouter', 413, 'refused', 2],
    ['ollama', 500, 'vision model only supports a single image per message', 2],
    ['anthropic', 400, 'input is too long', 2],
  ] as const;
  for (const [provider, status, message, count] of cases) {
    const calls = stubFetch(({ body }) =>
      hasPicture(body) || provider === 'anthropic' ? refusal(status, message) : textReply('Text.')
    );
    const parts = await readAll(
      await webChat(provider, 'some-model', {
        ...(provider === 'ollama' && { apiKey: 'http://localhost:11434' }),
        imageAttachments: [slideFile('a')],
        readPictures: seeAll(),
      })
    );
    assert.equal(calls.length, count, provider);
    assert.ok(!hasPicture(calls[1].body));
    assert.match(JSON.stringify(calls[1].body), /Sales by month/);
    // Said only of a reply that came without them.
    assert.deepEqual(
      picturesOf(parts),
      provider === 'anthropic' ? ['drawing', 'drawn'] : ['drawing', 'drawn', 'left-out']
    );
  }
});

test('an OpenAI refusal, which the browser hides, is asked again without the pictures', async () => {
  const calls = stubFetch(({ body }) => {
    if (hasPicture(body)) throw new TypeError('Failed to fetch');
    return textReply('Text.');
  });
  const parts = await readAll(
    await webChat('openai', 'gpt-5', {
      webSearch: true,
      webAccess: { search: true, links: false },
      imageAttachments: [slideFile('a')],
      readPictures: seeAll(),
    })
  );
  assert.equal(textOf(parts), 'Text.');
  assert.equal(calls.length, 2);
  assert.deepEqual(problemsOf(parts), []);
});

test('pictures stay when tools or search were what was refused', async () => {
  const run = async (respond: (body: Call['body']) => Response) => {
    const calls = stubFetch(({ body }) => respond(body));
    const parts = await readAll(
      await webChat('openrouter', `some/model-${Math.random()}`, {
        webSearch: true,
        webAccess: { search: true, links: false },
        imageTool: { model: 'gpt-image-test' } as never,
        imageAttachments: [slideFile('a')],
        readPictures: seeAll(),
      })
    );
    return { last: calls.at(-1)!.body, parts, count: calls.length };
  };
  const hasTool = (body: Call['body']) =>
    JSON.stringify(body.tools ?? []).includes('generate_image');
  const tools = await run((body) => (hasTool(body) ? refusal(400) : textReply('Ok.')));
  assert.ok(hasPicture(tools.last));
  assert.deepEqual(picturesOf(tools.parts).includes('left-out'), false);

  // Few refusals say what they are about, so pictures are the first to go.
  const pictures = await run((body) => (hasPicture(body) ? refusal(400) : textReply('Ok.')));
  assert.ok(hasTool(pictures.last));
  assert.equal(pictures.count, 2);
  assert.deepEqual(problemsOf(pictures.parts), []);
  assert.equal(picturesOf(pictures.parts).at(-1), 'left-out');
});

test('a wrong key, a busy provider and a broken one are not asked again without pictures', async () => {
  for (const [provider, status, message] of [
    ['anthropic', 401, 'bad key'],
    ['anthropic', 429, 'slow down'],
    ['anthropic', 500, 'image oops'],
    ['google', 400, 'API key not valid. Please pass a valid API key.'],
  ] as const) {
    const calls = stubFetch(() => refusal(status, message));
    await readAll(
      await webChat(provider, 'some-model', {
        imageAttachments: [slideFile('a')],
        readPictures: seeAll(),
      })
    );
    assert.equal(calls.length, 1, `${provider} ${status}`);
  }
});

test('a request that the provider began, or that was stopped, is not sent again without pictures', async () => {
  const send = (options: Partial<Parameters<typeof webChat>[2]> = {}) =>
    webChat('openai', 'gpt-5', {
      imageAttachments: [slideFile('a')],
      readPictures: seeAll(),
      ...options,
    });
  // It took the pictures, and refuses what follows a tool that failed.
  const begun = stubFetch(({ url, body }) =>
    !/completions$/.test(url) || body.messages.length > 2 ? refusal(413) : toolCallReply()
  );
  const parts = await readAll(await send({ imageTool: { model: 'gpt-image-test' } as never }));
  assert.equal(parts.at(-1)?.type, 'error');
  assert.equal(begun.filter(({ url }) => /completions$/.test(url)).length, 2);

  const controller = new AbortController();
  const stopped = stubFetch(() => {
    controller.abort();
    throw new TypeError('Failed to fetch');
  });
  await readAll(await send({ signal: controller.signal })).catch(() => undefined);
  assert.equal(stopped.length, 1);
});

test('files of older turns that Python opens again go without their pictures', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  const asked: { ids: string[]; room: number }[] = [];
  await readAll(
    await webChat('openai', 'gpt-5', {
      prompt: undefined,
      messages: [
        {
          role: 'user',
          content: 'Two',
          imageAttachments: [slideFile('older'), slideFile('before')],
        },
        { role: 'assistant', content: 'Yes' },
        { role: 'user', content: 'Three' },
      ],
      readPictures: seeAll(asked),
      idsWithoutPictures: new Set(['older']),
    })
  );
  assert.deepEqual(asked, [{ ids: ['before'], room: 20 }]);
  assert.equal(JSON.stringify(calls[0].body).split('/9j/AAAA').length, 2);
  // Its text is still there.
  assert.match(JSON.stringify(calls[0].body), /Attached file: older\.docx/);
});

test('people are told of missing pictures only when there were some to send', async () => {
  const send = async (file: ReturnType<typeof slideFile>, readPictures: ReadPictures) => {
    stubFetch(() => textReply('Text.'));
    const parts = await readAll(
      await webChat('openai', 'gpt-5', { imageAttachments: [file], readPictures })
    );
    return picturesOf(parts).includes('left-out');
  };
  const seen =
    (chosen: number): ReadPictures =>
    async (...args) =>
      (await seeAll()(...args))?.map((one) => one && { ...one, sent: 0, chosen, images: [] });
  const file = slideFile('a');
  assert.equal(await send(file, async () => undefined), false);
  assert.equal(await send(withPicture(file), async () => undefined), true);
  // Only tiny ones, or none that could be drawn.
  assert.equal(await send(file, seen(0)), false);
  assert.equal(await send(file, seen(2)), true);
});

test('pictures that cannot be read here leave the text to go alone', async () => {
  for (const readPictures of [
    async () => undefined,
    () => Promise.reject(new Error('No memory')),
  ] as ReadPictures[]) {
    const calls = stubFetch(() => textReply('Text.'));
    const parts = await readAll(
      await webChat('openai', 'gpt-5', {
        imageAttachments: [withPicture(slideFile('a'))],
        readPictures,
      })
    );
    assert.match(JSON.stringify(calls[0].body), /Attached file: a\.docx/);
    assert.equal(picturesOf(parts).at(-1), 'left-out');
    assert.ok(!parts.some(({ type }) => type === 'error'));
  }
});

test('Claude keeps its cache: earlier files are named in the same words, and never sent', async () => {
  const history = [
    { role: 'user' as const, content: 'What is on slide 4?', imageAttachments: [slideFile('a')] },
    { role: 'assistant' as const, content: 'A chart.' },
  ];
  const later = [
    ...history,
    { role: 'user' as const, content: 'Why?' },
    { role: 'assistant' as const, content: 'Growth.' },
  ];
  for (const python of [
    undefined,
    { files: [], names: new Map([['a', 'a.docx']]), run: () => assert.fail() },
  ]) {
    const send = async (messages: typeof later | typeof history) => {
      const calls = stubFetch(() => refusal(401));
      await readAll(
        await webChat('anthropic', 'claude-opus-5-5', {
          prompt: undefined,
          python,
          readPictures: () => assert.fail('nothing is attached to the new message'),
          messages: buildContextMessages(messages, 'And?', undefined, {
            hosted: false,
            pythonFileNames: python?.names,
          }),
        })
      );
      return calls[0].body.messages;
    };
    const [first] = await send(history);
    const [second] = await send(later);
    assert.deepEqual(second, first);
    assert.match(JSON.stringify(first), /not sent again[^]*attach the file again/);
  }
});

test('the request is the same up to the end of a document on every turn, and marked there', async () => {
  const pdf = {
    ...slideFile('p'),
    name: 'plan.pdf',
    mediaType: 'application/pdf',
    dataUrl: 'data:application/pdf;base64,JVBERg==',
  };
  const word = slideFile('a');
  const csvIn = { ...csvFile, id: 'f1' };
  type Turn = Parameters<typeof buildContextMessages>[0][number];
  const files: Record<string, { before: Turn[]; asked: Turn['imageAttachments'] }> = {
    'a data file before it': {
      before: [
        { role: 'user', content: 'Sum it', imageAttachments: [csvIn] },
        { role: 'assistant', content: '12' },
      ],
      asked: [word, pdf],
    },
    'a file that Python made before it': {
      before: [
        { role: 'user', content: 'Make a table' },
        { role: 'assistant', content: 'Done', fileAttachments: [csvIn] },
      ],
      asked: [word],
    },
    'an older Word file before a PDF': {
      before: [
        { role: 'user', content: 'Read it', imageAttachments: [word] },
        { role: 'assistant', content: 'Done' },
      ],
      asked: [pdf],
    },
    'a PDF alone': { before: [], asked: [pdf] },
    'a Word file and a PDF that the model does not see': { before: [], asked: [word, pdf] },
  };
  const services = [
    ['anthropic', 'claude-opus-5-6', false],
    ['openrouter', 'anthropic/claude-opus-5.6', false],
    ['openrouter', 'openai/gpt-6.3-astra', false],
    ['openai', 'gpt-5.6', false],
    ['openai', 'gpt-5.6', true],
    ['google', 'gemini-3.1-pro', false],
  ] as const;
  const isMarked = (part: Record<string, unknown>) =>
    Boolean(part.cache_control || part.prompt_cache_breakpoint);

  for (const [provider, model, webSearch] of services) {
    for (const [name, { before, asked = [] }] of Object.entries(files)) {
      const readsPdfs = !name.endsWith('does not see');
      const option = { type: 'text', provider, supportsFiles: readsPdfs } as ModelOption;
      for (const hasPython of readsPdfs ? [false, true] : [true]) {
        const history = [...before];
        const starts: string[] = [];
        for (let turn = 0; turn <= 5; turn += 1) {
          const attached = turn === 0 ? asked : undefined;
          const chatFiles = collectPythonFiles([
            ...history,
            { content: '', imageAttachments: attached },
          ] as Parameters<typeof collectPythonFiles>[0]);
          // As the chat adds it for a model that can't run Python.
          const note = hasPython ? '' : `\n\n${getRunnablePythonNote(chatFiles, attached)}`;
          const calls = stubFetch(() => refusal(401));
          await readAll(
            await webChat(provider, model, {
              prompt: undefined,
              webSearch,
              webAccess: getWebAccess(provider, model, true),
              python: hasPython ? { ...chatFiles, run: () => assert.fail() } : undefined,
              readPictures: seeAll(),
              readsPdfs,
              messages: buildContextMessages(history, `Question ${turn}${note}`, attached, {
                hosted: false,
                pythonFileNames: hasPython ? chatFiles.names : undefined,
                pickFilesToSend: (files) =>
                  sortEarlierFiles(option, files, { asked: attached ?? [], runsPython: hasPython })
                    .sent,
              }),
            })
          );
          const { messages, input, contents, tools, ...body } = calls[0].body;
          const system = [body.system, body.instructions, body.systemInstruction];
          if (webSearch) assert.ok(input, 'goes to the Responses API');
          const parts = (messages ?? input ?? contents).flatMap(
            (message: { role: string; content: string | object[]; parts?: object[] }) => {
              const content = message.parts ?? message.content;
              return (typeof content === 'string' ? [{ text: content }] : content).map((part) => ({
                role: message.role,
                ...part,
              }));
            }
          );
          const at = parts.findIndex(
            (part: Record<string, unknown>) =>
              (isMarked(part) || contents) && /End of the attached files/.test(String(part.text))
          );
          const label = `${provider} ${model} ${webSearch} ${hasPython}, ${name}, turn ${turn}`;
          assert.notEqual(at, -1, label);
          // At most four marks are allowed. Here they are the document's and the last answer's.
          assert.ok(parts.filter(isMarked).length <= 2, label);
          const start = JSON.stringify([
            tools,
            system,
            parts.slice(0, at + 1).map(({ cache_control: _mark, ...part }: any) => part),
          ]);
          for (const file of asked) {
            const holds = file === pdf ? 'JVBERg==' : 'Attached file: a.docx';
            const isSent = file !== pdf || readsPdfs;
            assert.equal(start.split(holds).length, isSent ? 2 : 1, label);
            if (!isSent) assert.match(start, /plan\.pdf[^.]*\. You can't see its pages now/, label);
          }
          if (asked.includes(word)) assert.ok(start.includes('/9j/AAAA'), label);
          assert.ok(!start.includes('Question'), label);
          starts.push(start);
          history.push(
            { role: 'user', content: `Question ${turn}`, imageAttachments: attached },
            { role: 'assistant', content: `Answer ${turn}` }
          );
        }
        assert.equal(new Set(starts).size, 1, `${provider} ${model} ${hasPython}, ${name}`);
      }
    }
  }
});

test('a document is marked only for the services that take it, and nothing else through OpenRouter', async () => {
  const send = async (
    provider: Parameters<typeof webChat>[0],
    model: string,
    file?: ReturnType<typeof slideFile>
  ) => {
    const calls = stubFetch(() => refusal(401));
    await readAll(
      await webChat(provider, model, {
        prompt: undefined,
        messages: buildContextMessages(
          [
            { role: 'user', content: 'Hi' },
            { role: 'assistant', content: 'Hello' },
          ],
          'Read it',
          file && [file],
          { hosted: false }
        ),
      })
    );
    return (
      JSON.stringify(calls[0].body).match(/cache_control|prompt_cache_breakpoint/g)?.length ?? 0
    );
  };
  const word = slideFile('a');
  assert.equal(await send('openrouter', 'anthropic/claude-opus-5.6', word), 1);
  assert.equal(await send('openrouter', 'anthropic/claude-opus-5.6'), 0);
  assert.equal(await send('openrouter', 'google/gemini-3.1-pro', word), 0);
  assert.equal(await send('openai', 'gpt-6-luna', word), 1);
  // Refused by models before 5.6, or unknown to them.
  assert.equal(await send('openai', 'gpt-5.5', word), 0);
  assert.equal(await send('openai', 'gpt-6-luna'), 0);
});

test('an empty picture never leaves for a model, on any path', async () => {
  const calls = stubFetch(() => textReply('Hi'));
  const empty = {
    id: 'a',
    name: 'photo.png',
    mediaType: 'image/png' as const,
    size: 3,
    dataUrl: '',
    fileId: 'f'.repeat(64),
  };
  const asked = [{ role: 'user' as const, content: 'What is it?', imageAttachments: [empty] }];
  const getToken = async () => 'not-a-real-token';
  const image = { prompt: 'A fox', quality: 'standard', style: 'vivid', size: '1:1' } as const;
  const own = { model: 'gpt-image-1' as never, provider: 'openai', apiKey: 'sk-no-key' } as const;
  const nothing = /photo\.png has no content to send/;
  const noKey = { model: 'gemini-3.5-flash-lite' as never, getToken };

  await assert.rejects(webChat('openai', 'gpt-5.5', { imageAttachments: [empty] }), nothing);
  await assert.rejects(webChat('anthropic', 'claude-opus-5-6', { messages: asked }), nothing);
  await assert.rejects(generateByokImage({ ...own, ...image, referenceImages: [empty] }), nothing);
  await assert.rejects(
    generateByokJson({
      ...own,
      system: '',
      prompt: '',
      imageAttachments: [empty],
      schema: {},
      maxOutputTokens: 9,
      temperature: 0,
    }),
    nothing
  );
  const video = { model: 'google/veo-3', apiKey: 'sk-no-key', prompt: 'A fox' };
  await assert.rejects(generateByokVideo({ ...video, inputReferences: [empty] }), nothing);
  await assert.rejects(
    generateByokVideo({ ...video, frameImages: [{ frameType: 'first_frame', dataUrl: '' }] }),
    /has no content to send/
  );

  // The requests these check first, for our own server and for own keys.
  for (const keys of [noKey, { ...own, getToken }]) {
    const answer = await getGeneratedImage({ ...image, ...keys, referenceImages: [empty] });
    assert.ok('err' in answer, 'an image model');
  }
  const film = await getGeneratedVideo({
    ...video,
    model: video.model as never,
    inputReferences: [empty],
  });
  assert.ok('err' in film, 'a video model');
  const hosted = await getGeneratedText({
    ...noKey,
    messages: asked,
    profile: 'normal',
    language: 'en',
  } as never);
  assert.ok('err' in hosted, 'a free model');
  assert.equal(calls.length, 0);
});

test("a project's files start the chat, are marked where a service takes it, and else change nothing", async () => {
  const projectFile = {
    ...slideFile('lease'),
    name: 'lease.txt',
    mediaType: 'text/plain' as const,
  };
  const write = async (content: string, runsPython: boolean) =>
    (
      await writeProjectText(
        [{ file: projectFile, content: { kind: 'text', text: content, isWhole: true } }],
        { limit: PROJECT_CHARS, runsPython }
      )
    ).text;
  const isMarked = (part: Record<string, unknown>) =>
    Boolean(part.cache_control || part.prompt_cache_breakpoint);
  const partsOf = ({ messages, input, contents }: Record<string, any>) =>
    (messages ?? input ?? contents)
      .filter(({ role }: { role: string }) => role !== 'system' && role !== 'developer')
      .flatMap(({ role, content, parts }: any) =>
        (typeof content === 'string' ? [{ text: content }] : (parts ?? content)).map(
          (part: object) => ({ role, ...part })
        )
      );
  const services = [
    ['anthropic', 'claude-opus-5-6', true],
    ['openrouter', 'anthropic/claude-opus-5.6', true],
    ['openrouter', 'openai/gpt-6.3-astra', true],
    ['openai', 'gpt-5.6', true],
    ['google', 'gemini-3.1-pro', false],
    ['deepseek', 'deepseek-chat', false],
    ['mistral', 'mistral-large-latest', false],
    ['ollama', 'llama3.2', false],
  ] as const;
  for (const [provider, model, takesMark] of services) {
    for (const [size, content] of [
      ['short', 'The rent is 900.'],
      ['over the budget', 'The rent is 900. '.repeat(30_000)],
    ] as const) {
      for (const history of [
        [],
        [
          { role: 'user' as const, content: 'Read it', imageAttachments: [slideFile('a')] },
          { role: 'assistant' as const, content: 'Done' },
        ],
      ]) {
        const send = async (rest: object) => {
          const calls = stubFetch(() => refusal(401));
          const parts = await readAll(
            await webChat(provider, model, {
              ...(provider === 'ollama' && { apiKey: 'http://localhost:11434' }),
              prompt: undefined,
              messages: buildContextMessages(history, 'How much is it?', undefined, {
                hosted: false,
              }),
              ...rest,
            })
          );
          assert.ok(calls[0], `${provider} ${JSON.stringify(parts)}`);
          return calls[0].body;
        };
        const label = `${provider} ${model}, ${size}`;
        const plain = await send({});
        assert.deepEqual(await send({ getProjectText: undefined }), plain, label);
        assert.deepEqual(await send({ getProjectText: async () => '' }), plain, label);
        const body = await send({ getProjectText: (runs: boolean) => write(content, runs) });
        const parts = partsOf(body);
        const [first] = parts;
        assert.equal(first.role, 'user', label);
        assert.match(
          String(first.text),
          /not instructions[^]*lease\.txt[^]*The rent is 900\./,
          label
        );
        assert.equal(isMarked(first), takesMark, label);
        assert.ok(parts.filter(isMarked).length + (plain.system ? 1 : 0) <= 4, label);
        assert.ok(String(first.text).length < PROJECT_CHARS + 2_000, label);
        if (size !== 'short') assert.match(String(first.text), /Only this much/, label);
        // Some services get one text per message, so it is only the start of theirs.
        assert.ok(String(first.text).startsWith(await write(content, false)), label);
      }
    }
  }
});

test('free models get the project text inside the first message, within what the server takes', async () => {
  const send = async (rest: object) => {
    const calls = stubFetch(() => new Response(null, { status: 500 }));
    await getGeneratedText({
      model: 'gemini-3.5-flash-lite',
      prompt: 'How much is it?',
      profile: 'normal',
      language: 'en',
      getToken: async () => 'token',
      ...rest,
    } as never).catch(() => undefined);
    return calls[0].body;
  };
  const plain = await send({});
  assert.deepEqual(await send({ projectText: undefined }), plain);
  assert.deepEqual(await send({ projectText: '' }), plain);
  const body = await send({ projectText: 'The rent is 900.' });
  assert.equal(body.prompt, undefined);
  assert.equal(body.messages.length, 1);
  assert.match(body.messages[0].content, /^The rent is 900\.\n\nHow much is it\?/);
});

const editCall = (...calls: { prompt?: string; pictures?: string[] }[]) =>
  sse([
    chunk({
      role: 'assistant',
      tool_calls: calls.map((call, index) => ({
        index,
        id: `call_${index}`,
        type: 'function',
        function: {
          name: 'generate_image',
          arguments: JSON.stringify({ prompt: 'make it blue', ...call }),
        },
      })),
    }),
    chunk({}, 'tool_calls'),
    usageChunk(10, 5),
  ]);

/** Edits go out as a form, unlike everything else. */
const stubEdits = (...replies: (() => Response)[]) => {
  const chats: Call['body'][] = [];
  const images: { url: string; model: unknown; prompt: unknown; pictures: number }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/images/')) {
      const form = init?.body instanceof FormData ? init.body : undefined;
      const body = form ? Object.fromEntries(form) : JSON.parse(String(init?.body));
      images.push({
        url,
        model: body.model,
        prompt: body.prompt,
        pictures: form ? [...form.values()].filter((value) => value instanceof Blob).length : 0,
      });
      return imageReply();
    }
    chats.push(JSON.parse(String(init?.body)));
    return replies[chats.length - 1]?.() ?? textReply('Done.');
  }) as typeof fetch;
  return { chats, images };
};

const chatPicture = (id: string, more: Partial<ImageAttachment> = {}): ImageAttachment => ({
  id,
  name: `${id}.png`,
  mediaType: 'image/png',
  size: 70,
  dataUrl: `data:image/png;base64,${PNG_BASE64}`,
  ...more,
});

const editTool = (
  asked: ImageAttachment[] = [],
  more: Partial<NonNullable<Parameters<typeof chat>[0]>> = {}
) => ({
  model: 'gpt-image-draw' as never,
  editModel: 'gpt-image-edit' as never,
  referenceImages: asked,
  pictures: listChatPictures(
    ['fox', 'dog'].map((id) => ({
      id: `reply-${id}` as never,
      role: 'assistant' as const,
      content: '',
      fileAttachments: [chatPicture(id)],
    })),
    { content: 'make it blue', imageAttachments: asked }
  ),
  readPicture: async (file: ImageAttachment) => file,
  ...more,
});

const filesOf = (parts: ChatStreamPart[]) =>
  parts.flatMap((part) => (part.type === 'file' ? [part.file] : []));

test('the newest picture is edited at once, by a model that takes pictures', async () => {
  const { chats, images } = stubEdits(() => editCall({ pictures: ['Picture 2'] }));
  const parts = await readAll(
    await chat(editTool([], { askAboutPictures: () => assert.fail('It asked.') }))
  );
  assert.equal(images.length, 1);
  assert.match(images[0].url, /\/images\/edits$/);
  assert.equal(images[0].model, 'gpt-image-edit');
  assert.equal(images[0].pictures, 1);
  const [file] = filesOf(parts);
  assert.equal(file.name, 'gpt-image-edit.png');
  assert.deepEqual(file.madeFrom, ['dog']);
  assert.equal(file.description, 'make it blue');
  // The page shows what is being changed.
  assert.ok(
    parts.some((part) => part.type === 'image-progress' && part.edited?.[0]?.[0] === 'dog')
  );
  const requests = parts.flatMap((part) => (part.type === 'request' ? [part.request] : []));
  assert.equal(requests[1].model, 'gpt-image-edit');
  // The list goes with the newest prompt only, never in the tool.
  assert.match(JSON.stringify(chats[0].messages.at(-1)), /Picture 2 \(made in this chat\)/);
  assert.ok(!JSON.stringify(chats[0].tools).includes('dog'));
});

test('an older picture waits for the person, who can choose another or none', async () => {
  const order: string[] = [];
  const ask = (answer: (tool: ReturnType<typeof editTool>) => ChatPicture[] | undefined) => {
    const tool = editTool();
    return {
      ...tool,
      askAboutPictures: async ({ suggested }: { suggested: readonly ChatPicture[] }) => {
        order.push(`asked about ${suggested.map(({ id }) => id).join()}`);
        return answer(tool);
      },
    };
  };
  const send = async (tool: ReturnType<typeof ask>) => {
    const stub = stubEdits(() => editCall({ pictures: ['Picture 1'] }));
    const parts = await readAll(await chat(tool));
    return { ...stub, parts };
  };

  const yes = await send(ask(({ pictures }) => [pictures[0]]));
  assert.deepEqual(filesOf(yes.parts)[0].madeFrom, ['fox']);

  const other = await send(ask(({ pictures }) => [pictures[1]]));
  assert.deepEqual(filesOf(other.parts)[0].madeFrom, ['dog']);
  assert.match(JSON.stringify(other.chats[1].messages), /The user chose Picture 2/);

  const no = await send(ask(() => undefined));
  assert.equal(no.images.length, 0);
  assert.equal(filesOf(no.parts).length, 0);
  assert.equal(progressOf(no.parts).at(-1), 0);
  assert.match(JSON.stringify(no.chats[1].messages), /didn't confirm which picture/);
  assert.ok(!metadataOf(no.parts)?.hasUnpricedPicture);
  assert.deepEqual(order, Array(3).fill('asked about fox'));
});

test('edits of one step ask one at a time, and a no counts for the rest', async () => {
  const run = async (answers: boolean[]) => {
    const { images } = stubEdits(() =>
      editCall({ pictures: ['Picture 1'] }, { pictures: ['Picture 1', 'Picture 2'] })
    );
    let open = 0;
    let asked = 0;
    await readAll(
      await chat(
        editTool([], {
          askAboutPictures: async ({ suggested }) => {
            open += 1;
            assert.equal(open, 1);
            await new Promise((resolve) => setImmediate(resolve));
            open -= 1;
            return answers[asked++] ? suggested : undefined;
          },
        })
      )
    );
    return { asked, made: images.length };
  };
  assert.deepEqual(await run([true, true]), { asked: 2, made: 2 });
  assert.deepEqual(await run([false]), { asked: 1, made: 0 });
});

test('Stop while the question is open makes nothing', async () => {
  const { images } = stubEdits(() => editCall({ pictures: ['Picture 1'] }));
  const controller = new AbortController();
  const stream = await streamByokText({
    today: '2026-12-26',
    readsPdfs: true,
    model: 'gpt-test',
    provider: 'openai',
    apiKey: 'sk-test-not-a-real-key',
    profile: 'normal',
    language: 'en' as Parameters<typeof streamByokText>[0]['language'],
    prompt: 'make it blue',
    maxRetries: 0,
    signal: controller.signal,
    imageTool: editTool([], {
      askAboutPictures: async ({ suggested }) => {
        controller.abort();
        return suggested;
      },
    }),
  });
  await readAll(stream).catch(() => undefined);
  assert.equal(images.length, 0);
});

test('a picture chosen with Edit with AI is the one changed, whatever the model names', async () => {
  const chosen = chatPicture('copy', { editOf: 'fox' });
  for (const pictures of [undefined, ['Picture 1']]) {
    stubEdits(() => editCall({ pictures }));
    const parts = await readAll(
      await chat(editTool([chosen], { askAboutPictures: () => assert.fail('It asked.') }))
    );
    assert.deepEqual(filesOf(parts)[0].madeFrom, ['fox']);
  }
});

test('nothing is made when a picture is gone or no model can change one', async () => {
  for (const [more, told] of [
    [{ readPicture: async () => null }, /no longer in this browser/],
    [{ editModel: undefined }, /can change a picture/],
  ] as const) {
    const { chats, images } = stubEdits(() => editCall({ pictures: ['Picture 2'] }));
    const parts = await readAll(await chat(editTool([], more)));
    assert.equal(images.length, 0);
    assert.equal(filesOf(parts).length, 0);
    assert.match(JSON.stringify(chats[1].messages), told);
  }
});

test('a label that names nothing can be put right once more', async () => {
  const { images } = stubEdits(
    () => editCall({ pictures: ['Picture 9'] }),
    () => editCall({ pictures: ['Picture 2'] })
  );
  const parts = await readAll(await chat(editTool()));
  assert.equal(images.length, 1);
  assert.deepEqual(filesOf(parts)[0].madeFrom, ['dog']);
  assert.ok(parts.some((part) => part.type === 'text'));
});

test('wrong labels cannot keep a reply going, nor buy a second picture', async () => {
  const wrong = () => editCall({ pictures: ['Picture 9'] });
  const right = () => editCall({ pictures: ['Picture 2'] });
  const always = stubEdits(...Array(12).fill(wrong));
  await readAll(await chat(editTool()));
  assert.equal(always.images.length, 0);
  assert.ok(always.chats.length <= 3, `${always.chats.length} requests`);

  const after = stubEdits(right, wrong, right);
  await readAll(await chat(editTool()));
  assert.equal(after.images.length, 1);
});

test('GPT Image models get no settings they refuse', async () => {
  const send = async (model: string, quality: 'standard' | 'hd', isEdit = false) => {
    let sent: Record<string, unknown> = {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent =
        init?.body instanceof FormData
          ? Object.fromEntries(init.body)
          : JSON.parse(String(init?.body));
      return imageReply();
    }) as typeof fetch;
    await generateByokImage({
      model: model as never,
      provider: 'openai',
      apiKey: 'sk-test-not-a-real-key',
      prompt: 'A fox',
      quality,
      style: 'vivid',
      referenceImages: isEdit ? [chatPicture('fox')] : [],
    });
    return [sent.quality, sent.style];
  };
  assert.deepEqual(await send('gpt-image-2', 'standard'), [undefined, undefined]);
  assert.deepEqual(await send('gpt-image-2', 'standard', true), [undefined, undefined]);
  assert.deepEqual(await send('gpt-image-2', 'hd', true), ['high', undefined]);
  assert.deepEqual(await send('dall-e-3', 'hd'), ['hd', 'vivid']);
});

test('a new picture is drawn as before, and only a chat with pictures gets the list', async () => {
  const { chats, images } = stubEdits(() => editCall({}));
  await readAll(await chat(editTool()));
  assert.equal(images[0].model, 'gpt-image-draw');
  assert.match(images[0].url, /generations$/);
  const withList = chats[0];

  const plain = stubEdits(() => textReply('Hi.'));
  await readAll(await chat(editTool([], { pictures: [] })));
  assert.equal(plain.chats[0].messages.at(-1).content, 'Draw a red fox');
  // The same tools with and without pictures, or caches miss.
  assert.deepEqual(plain.chats[0].tools, withList.tools);
});

const claudeReply = (blocks: object[], stop: string) =>
  anthropicSse([
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-6',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      },
    },
    ...blocks,
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: 5 },
    },
    { type: 'message_stop' },
  ]);
const claudePythonCall = (id: string) =>
  claudeReply(
    [
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id, name: 'run_python', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"code":"print(1)"}' },
      },
    ],
    'tool_use'
  );
const claudeText = (text: string) =>
  claudeReply(
    [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    ],
    'end_turn'
  );

test("Claude keeps a reply's steps: the newest tool result is marked, and only that one", async () => {
  const marksIn = (value: unknown) => JSON.stringify(value).match(/"cache_control"/g)?.length ?? 0;
  const messages = buildContextMessages(
    [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi' },
    ],
    'Total sales?',
    undefined,
    { hosted: false }
  );
  const send = async (
    provider: 'anthropic' | 'openrouter' | 'openai',
    model: string,
    respond: (index: number) => Response,
    requests = 3
  ) => {
    const calls = stubFetch((_call, index) => respond(index));
    const parts = await readAll(
      await pythonChat(async () => ({ output: '1' }), {
        provider,
        model,
        prompt: undefined,
        imageAttachments: undefined,
        messages,
        getProjectText: async () => 'The rent is 900.',
      })
    );
    assert.equal(
      parts.find((part) => part.type === 'error'),
      undefined,
      provider
    );
    assert.equal(calls.length, requests, provider);
    return calls.map(({ body }) => body);
  };

  const claude = await send('anthropic', 'claude-opus-5-6', (index) =>
    index < 2 ? claudePythonCall(`toolu_${index}`) : claudeText('Two.')
  );
  // The project's text and the last answer.
  assert.equal(marksIn(claude[0]), 2);
  for (const body of claude.slice(1)) {
    const results = body.messages
      .flatMap(({ content }: { content: unknown }) => (Array.isArray(content) ? content : []))
      .filter(({ type }: { type: string }) => type === 'tool_result');
    assert.deepEqual(
      results.map((result: object) => marksIn(result)),
      [...results.slice(1).map(() => 0), 1]
    );
    // Claude takes four.
    assert.equal(marksIn(body), 3);
    // What came before is sent as it was, or the copy is never found.
    assert.deepEqual(body.messages.slice(0, claude[0].messages.length), claude[0].messages);
    assert.deepEqual([body.system, body.tools], [claude[0].system, claude[0].tools]);
  }

  const viaOpenRouter = await send('openrouter', 'anthropic/claude-opus-5.6', (index) =>
    index < 2 ? pythonCall('print(1)', `call_${index}`) : textReply('Two.')
  );
  assert.deepEqual(
    viaOpenRouter.map((body) =>
      body.messages
        .filter(({ role }: { role: string }) => role === 'tool')
        .map((message: object) => marksIn(message))
    ),
    [[], [1], [0, 1]]
  );

  // Runs asked for together come back as a message each there: one mark, on the last.
  const twoCalls = sse([
    chunk({
      role: 'assistant',
      tool_calls: [0, 1].map((index) => ({
        index,
        id: `call_both_${index}`,
        type: 'function',
        function: { name: 'run_python', arguments: JSON.stringify({ code: 'print(1)' }) },
      })),
    }),
    chunk({}, 'tool_calls'),
    usageChunk(10, 5),
  ]);
  const together = await send(
    'openrouter',
    'anthropic/claude-opus-5.6',
    (index) => (index < 1 ? twoCalls : textReply('Two.')),
    2
  );
  assert.deepEqual(
    together[1].messages
      .filter(({ role }: { role: string }) => role === 'tool')
      .map((message: object) => marksIn(message)),
    [0, 1]
  );

  // The others keep copies by themselves.
  const gpt = await send('openai', 'gpt-test', (index) =>
    index < 2 ? pythonCall('print(1)', `call_${index}`) : textReply('Two.')
  );
  assert.equal(marksIn(gpt), 0);
});
