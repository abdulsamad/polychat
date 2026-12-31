// Bundle like byok-providers.test.ts, then run node's test runner. The real provider clients run on a
// stubbed fetch, so no API key or network is used.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { ChatStreamPart, ProjectSource } from 'utils';

import { streamByokText } from '../byok-providers';
import { forgetSearchRefusals } from '../search-refusals';
import { getProjectSearchUnavailable, getWebAccess } from '../model-capabilities';
import { findPassages } from './passages';
import type { ProjectContents } from './scope';

type Options = Parameters<typeof streamByokText>[0];
type Provider = NonNullable<Options['provider']>;
type ToolCall = [name: string, args: object];
interface Call {
  url: string;
  body: Record<string, any>;
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  forgetSearchRefusals();
});

const sse = (events: object[], end = '') =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + end, {
    headers: { 'Content-Type': 'text/event-stream' },
  });

const chunk = (delta: object, finish: string | null = null) => ({
  id: 'c',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'm',
  choices: [{ index: 0, delta, finish_reason: finish }],
});
const viaChatApi = (texts: string[], calls: ToolCall[]) =>
  sse(
    [
      ...texts.map((content) => chunk({ role: 'assistant', content })),
      ...(calls.length
        ? [
            chunk({
              role: 'assistant',
              tool_calls: calls.map(([name, args], index) => ({
                index,
                id: `call_${index}_${Math.random()}`,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              })),
            }),
          ]
        : []),
      chunk({}, calls.length ? 'tool_calls' : 'stop'),
    ],
    'data: [DONE]\n\n'
  );

const viaAnthropic = (texts: string[], calls: ToolCall[]) =>
  sse([
    {
      type: 'message_start',
      message: {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'claude',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    ...(texts.length
      ? [
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          ...texts.map((text) => ({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text },
          })),
          { type: 'content_block_stop', index: 0 },
        ]
      : []),
    ...calls.flatMap(([name, args], at) => [
      {
        type: 'content_block_start',
        index: at + 1,
        content_block: { type: 'tool_use', id: `toolu_${at}_${Math.random()}`, name, input: {} },
      },
      {
        type: 'content_block_delta',
        index: at + 1,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) },
      },
      { type: 'content_block_stop', index: at + 1 },
    ]),
    {
      type: 'message_delta',
      delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: 'message_stop' },
  ]);

/** A Claude answer from whole blocks, each with its deltas, as thinking and its own tools come. */
const viaClaudeBlocks = (blocks: [block: object, ...deltas: object[]][], stop: string) =>
  sse([
    {
      type: 'message_start',
      message: {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'claude',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    ...blocks.flatMap(([content_block, ...deltas], index) => [
      { type: 'content_block_start', index, content_block },
      ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
      { type: 'content_block_stop', index },
    ]),
    {
      type: 'message_delta',
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: 'message_stop' },
  ]);
const thinking: [object, ...object[]] = [
  { type: 'thinking', thinking: '', signature: '' },
  { type: 'thinking_delta', thinking: 'Look it up.' },
  { type: 'signature_delta', signature: 'signed-thinking' },
];
const claudeCall = (
  type: 'tool_use' | 'server_tool_use',
  id: string,
  name: string,
  input: object,
  extra: object = {}
): [object, ...object[]] => [
  { type, id, name, input: {}, ...extra },
  { type: 'input_json_delta', partial_json: JSON.stringify(input) },
];
const saying = (text: string): [object, ...object[]] => [
  { type: 'text', text: '' },
  { type: 'text_delta', text },
];
const webResult = (id: string): [object] => [
  {
    type: 'web_search_tool_result',
    tool_use_id: id,
    content: [
      {
        type: 'web_search_result',
        url: 'https://law.example/refunds',
        title: 'Refund law',
        encrypted_content: 'x',
        page_age: null,
      },
    ],
  },
];

const viaGoogle = (texts: string[], calls: ToolCall[]) =>
  sse([
    {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              ...texts.map((text) => ({ text })),
              ...calls.map(([name, args]) => ({ functionCall: { name, args } })),
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    },
  ]);

const viaResponses = (texts: string[], calls: ToolCall[]) => {
  const items = calls.map(([name, args], at) => ({
    type: 'function_call',
    id: `fc_${at}_${Math.random()}`,
    call_id: `call_${at}_${Math.random()}`,
    name,
    arguments: JSON.stringify(args),
    status: 'completed',
  }));
  return sse([
    { type: 'response.created', response: { id: 'r', created_at: 1, model: 'm' } },
    ...(texts.length
      ? [
          {
            type: 'response.output_item.added',
            output_index: 0,
            item: { type: 'message', id: 'msg', phase: null },
          },
          ...texts.map((delta) => ({ type: 'response.output_text.delta', item_id: 'msg', delta })),
          {
            type: 'response.output_item.done',
            output_index: 0,
            item: { type: 'message', id: 'msg', phase: null },
          },
        ]
      : []),
    ...items.flatMap((item, at) => [
      {
        type: 'response.output_item.added',
        output_index: at + 1,
        item: { ...item, arguments: '' },
      },
      { type: 'response.output_item.done', output_index: at + 1, item },
    ]),
    {
      type: 'response.completed',
      response: { status: 'completed', usage: { input_tokens: 1, output_tokens: 1 } },
    },
  ]);
};

const contents = (text: string): ProjectContents => ({
  documents: [
    { title: 'policy.txt', fileKey: 'f'.repeat(8), parts: [{ text, about: 'policy.txt' }] },
  ],
  cutFiles: [],
  unreadFiles: [],
  emptyPages: [],
  areChatsMissing: false,
});
const projectSearch = (text = 'Refunds take 30 days.'): Options['projectSearch'] => ({
  readProject: async () => contents(text),
  search: async (request) => findPassages(request),
});

type Reply = (texts: string[], calls: ToolCall[]) => Response;
const kinds: [provider: Provider, model: string, reply: Reply, webTools: string[]][] = [
  ['anthropic', 'claude-sonnet-4-6', viaAnthropic, ['web_search', 'web_fetch']],
  ['google', 'gemini-3.8-flash', viaGoogle, ['googleSearch', 'urlContext']],
  ['openai', 'gpt-5.6', viaResponses, ['web_search']],
  ['deepseek', 'deepseek-v4-pro', viaResponses, ['web_search']],
  ['openrouter', 'openai/gpt-5', viaChatApi, ['openrouter:web_search']],
];

const toolNames = ({ tools = [] }: Call['body']): string[] =>
  (tools as Record<string, any>[]).flatMap((tool) =>
    tool.functionDeclarations
      ? tool.functionDeclarations.map(({ name }: { name: string }) => name)
      : (tool.name ??
        tool.function?.name ??
        tool.type ??
        Object.keys(tool).filter((key) => key !== 'functionDeclarations'))
  );
const isWebTool = (name: string) => /web|google|url|image_search/i.test(name);

const run = async (
  provider: Provider,
  model: string,
  steps: ((call: Call) => Response | Promise<Response>)[],
  options: Partial<Options> = {},
  firecrawl: (call: Call) => Response | Promise<Response> = () =>
    new Response('{}', { status: 500 })
) => {
  const calls: Call[] = [];
  const web: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), body: JSON.parse(String(init?.body ?? '{}')) };
    if (call.url.includes('firecrawl')) {
      web.push(call);
      return firecrawl(call);
    }
    calls.push(call);
    return steps[Math.min(calls.length, steps.length) - 1](call);
  }) as typeof fetch;
  const stream = await streamByokText({
    today: '2026-12-26',
    readsPdfs: true,
    model,
    provider,
    apiKey: provider === 'ollama' ? 'http://localhost:11434' : 'test-not-a-real-key',
    profile: 'normal',
    language: 'en',
    prompt: 'What does https://example.com/post say about our refunds?',
    modelConfig: { webSearch: true },
    webAccess: getWebAccess(provider, model, true),
    maxRetries: 0,
    ...options,
  });
  const parts: ChatStreamPart[] = [];
  for await (const part of stream as unknown as AsyncIterable<ChatStreamPart>) parts.push(part);
  return {
    calls,
    web,
    parts,
    names: calls.map(({ body }) => toolNames(body)),
    text: parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''),
    errors: parts.flatMap((part) => (part.type === 'error' ? [part.error] : [])),
    citations: parts.flatMap((part) => (part.type === 'project-citation' ? [part.citation] : [])),
    sources: parts.flatMap((part): ProjectSource[] =>
      part.type === 'project-source' ? [part.source] : []
    ),
  };
};

const search: ToolCall = ['search_project', { queries: ['refund'] }];

const WHY_OFF = /it is off for this reply because you read their project/;
const offered = (names: string[]) => names.filter(isWebTool).sort();
const holiday: ToolCall = ['search_project', { queries: ['holiday'] }];

for (const [provider, model, reply, webTools] of kinds) {
  if (provider === 'anthropic') continue;
  test(`${provider}: the web is there until the reply has a passage, and then gone`, async () => {
    const { calls, names, text, errors, citations } = await run(
      provider,
      model,
      [
        () => reply([], [holiday]),
        () => reply([], [search]),
        () => reply([], [['read_passage', { passage: 'S1' }]]),
        () => reply(['Thirty days [S', '1].'], []),
      ],
      { projectSearch: projectSearch() }
    );
    assert.deepEqual(errors, []);
    assert.equal(names.length, 4);
    // Finding nothing gives nothing away.
    for (const at of [0, 1]) {
      assert.deepEqual(offered(names[at]), [...webTools].sort());
      assert.ok(names[at].includes('search_project'));
    }
    for (const at of [2, 3]) {
      assert.deepEqual(offered(names[at]), []);
      assert.ok(names[at].includes('read_passage'));
      assert.notEqual(calls[at].body.tool_choice, 'none');
    }
    assert.doesNotMatch(JSON.stringify(calls), /all other tools are off/);
    // The model is told why, once it is so.
    assert.doesNotMatch(JSON.stringify(calls[1].body), WHY_OFF);
    assert.match(JSON.stringify(calls[2].body), WHY_OFF);
    assert.equal(text, 'Thirty days.');
    assert.deepEqual(citations, [{ mark: 'S1', at: 11 }]);
  });
}

/** As on main before project search, with the instructions left out. */
const REQUESTS: Record<string, string> = {
  anthropic: `{"model":"claude-sonnet-4-6","max_tokens":3000,"temperature":0.5,"system":[{"type":"text","text":"INSTRUCTIONS"}],"messages":[{"role":"user","content":[{"type":"text","text":"PROMPT"}]}],"tools":[{"type":"web_search_20260318","name":"web_search","max_uses":5},{"type":"web_fetch_20260318","name":"web_fetch","max_uses":3}],"tool_choice":{"type":"auto"},"stream":true}`,
  google: `{"generationConfig":{"maxOutputTokens":3000,"temperature":0.5},"contents":[{"role":"user","parts":[{"text":"PROMPT"}]}],"systemInstruction":{"parts":[{"text":"INSTRUCTIONS"}]},"safetySettings":[{"category":"HARM_CATEGORY_DANGEROUS_CONTENT","threshold":"BLOCK_ONLY_HIGH"}],"tools":[{"googleSearch":{}},{"urlContext":{}}]}`,
  openai: `{"model":"gpt-5.6","input":[{"role":"developer","content":"INSTRUCTIONS"},{"role":"user","content":[{"type":"input_text","text":"PROMPT"}]}],"temperature":0.5,"max_output_tokens":3000,"max_tool_calls":5,"store":false,"include":["reasoning.encrypted_content"],"reasoning":{"effort":"none"},"tools":[{"type":"web_search"}],"tool_choice":"auto","stream":true}`,
  deepseek: `{"model":"deepseek-v4-pro","input":[{"role":"system","content":"INSTRUCTIONS"},{"role":"user","content":[{"type":"input_text","text":"PROMPT"}]}],"max_output_tokens":3000,"tools":[{"type":"web_search"}],"tool_choice":"auto","stream":true}`,
  openrouter: `{"model":"openai/gpt-5","max_tokens":3000,"temperature":0.5,"messages":[{"role":"system","content":[{"type":"text","text":"INSTRUCTIONS"}]},{"role":"user","content":"PROMPT"}],"tools":[{"type":"openrouter:web_search","max_results":5}],"tool_choice":"auto","stream":true}`,
};

for (const [provider, model, reply] of kinds) {
  test(`${provider}: without a project to search, the request is as it always was`, async () => {
    const { calls, text } = await run(provider, model, [() => reply(['Hello [S1].'], [])]);
    assert.equal(
      JSON.stringify(calls[0].body)
        .replace(/When the user asks to find.*December 26, 2026\./, 'INSTRUCTIONS')
        .replace('What does https://example.com/post say about our refunds?', 'PROMPT'),
      REQUESTS[provider]
    );
    assert.equal(text, 'Hello [S1].');
  });
}

const adaptive: Partial<Options> = {
  projectSearch: projectSearch(),
  modelConfig: { webSearch: true, reasoning: 'high' },
};
const OPUS = 'claude-opus-5-5';
const callProject = claudeCall('tool_use', 'toolu_1', 'search_project', { queries: ['refund'] });

test('Claude: once it has a passage its tools stay the same, and it can use none', async () => {
  const { calls, text, errors, citations } = await run(
    'anthropic',
    OPUS,
    [
      () =>
        viaClaudeBlocks(
          [thinking, claudeCall('tool_use', 'toolu_0', 'search_project', { queries: ['holiday'] })],
          'tool_use'
        ),
      () => viaClaudeBlocks([thinking, callProject], 'tool_use'),
      () => viaClaudeBlocks([thinking, saying('Thirty days [S1].')], 'end_turn'),
    ],
    adaptive
  );
  assert.deepEqual(errors, []);
  const bodies = calls.map(({ body }) => body);
  assert.equal(bodies.length, 3);
  assert.equal(bodies[0].thinking.type, 'adaptive');
  assert.deepEqual(offered(toolNames(bodies[0])), ['web_fetch', 'web_search']);
  for (const { tools } of bodies)
    assert.equal(JSON.stringify(tools), JSON.stringify(bodies[0].tools));
  assert.deepEqual(
    bodies.map(({ tool_choice }) => tool_choice.type),
    ['auto', 'auto', 'none']
  );
  const [asked, answered] = bodies[2].messages.slice(-2);
  assert.deepEqual(asked.content[0], {
    type: 'thinking',
    thinking: 'Look it up.',
    signature: 'signed-thinking',
  });
  assert.match(JSON.stringify(answered), /all other tools are off for the rest of this reply/);
  assert.match(JSON.stringify(answered), WHY_OFF);
  // A search that found nothing closes nothing.
  assert.doesNotMatch(JSON.stringify(bodies[1].messages), /all other tools are off/);
  assert.doesNotMatch(JSON.stringify(bodies[0].tools), /all other tools are off/);
  assert.equal(text, 'Thirty days.');
  assert.equal(citations.length, 1);
});

test('Claude: a web search that waits beside the project search goes back as it was', async () => {
  const waiting = claudeCall('server_tool_use', 'srvtoolu_1', 'web_search', {
    query: 'refund law',
  });
  const { calls, text, errors, parts } = await run(
    'anthropic',
    OPUS,
    [
      () => viaClaudeBlocks([thinking, waiting, callProject], 'tool_use'),
      () => viaClaudeBlocks([webResult('srvtoolu_1'), saying('Thirty days [S1].')], 'end_turn'),
    ],
    adaptive
  );
  assert.deepEqual(errors, []);
  assert.equal(calls.length, 2);
  const [first, second] = calls.map(({ body }) => body);
  assert.equal(JSON.stringify(second.tools), JSON.stringify(first.tools));
  assert.deepEqual(second.tool_choice, { type: 'none' });
  const asked = second.messages.at(-2).content;
  assert.deepEqual(
    asked.map(({ type, id }: { type: string; id?: string }) => [type, id]),
    [
      ['thinking', undefined],
      ['server_tool_use', 'srvtoolu_1'],
      ['tool_use', 'toolu_1'],
    ]
  );
  assert.deepEqual(asked[1].input, { query: 'refund law' });
  assert.equal(text, 'Thirty days.');
  assert.ok(parts.some((part) => part.type === 'source' && part.source.title === 'Refund law'));
});

test('Claude: a waiting web search that never gets its result is not asked for again', async () => {
  const waiting = claudeCall('server_tool_use', 'srvtoolu_1', 'web_search', { query: 'law' });
  const { calls, errors } = await run(
    'anthropic',
    OPUS,
    [
      () => viaClaudeBlocks([thinking, waiting, callProject], 'tool_use'),
      () => viaClaudeBlocks([saying('Let me see.')], 'pause_turn'),
      () => viaClaudeBlocks([saying('Thirty days [S1].')], 'end_turn'),
    ],
    adaptive
  );
  assert.deepEqual(errors, []);
  assert.equal(calls.length, 3);
});

const late = claudeCall('server_tool_use', 'srvtoolu_9', 'web_search', { query: 'thirty secret' });

for (const [name, blocks, stop] of [
  ['and waits', [saying('One moment.'), late], 'pause_turn'],
  ['and goes on', [late, webResult('srvtoolu_9'), saying('Done.')], 'end_turn'],
] as const) {
  test(`Claude: a web search begun after a passage ends the reply (${name})`, async () => {
    const { calls, errors, text, sources } = await run(
      'anthropic',
      OPUS,
      [
        () => viaClaudeBlocks([thinking, callProject], 'tool_use'),
        () => viaClaudeBlocks([...blocks], stop),
      ],
      adaptive
    );
    assert.equal(calls.length, 2);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^This reply was stopped\. The model went back to the web/);
    assert.doesNotMatch(text, /Done/);
    assert.equal(sources.length, 1);
  });
}

test('Claude: code that it wrote before the passage may finish its own searches', async () => {
  const caller = { caller: { type: 'code_execution_20260120', tool_id: 'srvtoolu_1' } };
  const nested = claudeCall(
    'server_tool_use',
    'srvtoolu_2',
    'web_search',
    { query: 'law' },
    caller
  );
  const code = claudeCall('server_tool_use', 'srvtoolu_1', 'code_execution', { code: 'search()' });
  const ask = (steps: [object, ...object[]][]) =>
    run(
      'anthropic',
      OPUS,
      [
        () => viaClaudeBlocks([thinking, ...steps, callProject], 'tool_use'),
        () => viaClaudeBlocks([nested, webResult('srvtoolu_2'), saying('Done.')], 'end_turn'),
      ],
      adaptive
    );
  assert.deepEqual((await ask([code])).errors, []);
  assert.equal((await ask([])).errors.length, 1);
});

const python: Options['python'] = {
  names: new Map(),
  run: async () => ({ output: '30' }),
} as never;
const imageTool: Options['imageTool'] = {
  model: 'claude-image',
  generate: async () => ({ base64: 'AA==', mediaType: 'image/png' }),
} as never;

test('Claude: Python and pictures end with the web, and go on when the web was not offered', async () => {
  const steps = [
    () =>
      viaClaudeBlocks(
        [
          thinking,
          claudeCall('tool_use', 'toolu_0', 'run_python', { code: 'print(30)' }),
          callProject,
        ],
        'tool_use'
      ),
    () => viaClaudeBlocks([thinking, saying('Thirty [S1].')], 'end_turn'),
  ];
  const withWeb = await run('anthropic', OPUS, steps, { ...adaptive, python, imageTool });
  assert.deepEqual(withWeb.errors, []);
  assert.ok(withWeb.names[1].includes('run_python') && withWeb.names[1].includes('generate_image'));
  assert.deepEqual(withWeb.calls[1].body.tool_choice, { type: 'none' });
  assert.equal(
    JSON.stringify(withWeb.calls[1].body.tools),
    JSON.stringify(withWeb.calls[0].body.tools)
  );

  const without = await run('anthropic', OPUS, steps, {
    ...adaptive,
    python,
    imageTool,
    modelConfig: { webSearch: false, reasoning: 'high' },
    webAccess: undefined,
  });
  assert.deepEqual(without.errors, []);
  assert.deepEqual(without.calls[1].body.tool_choice, { type: 'auto' });
  assert.doesNotMatch(JSON.stringify(without.calls[1].body), /all other tools are off/);
});

test('others keep Python and pictures when the web goes', async () => {
  for (const [provider, model, reply] of kinds.slice(1)) {
    const { names, errors } = await run(
      provider,
      model,
      [() => reply([], [['run_python', { code: 'print(30)' }], search]), () => reply(['30'], [])],
      { projectSearch: projectSearch(), python, imageTool }
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(offered(names[1]), []);
    for (const name of ['run_python', 'generate_image', 'search_project']) {
      assert.ok(names[1].includes(name), `${provider} ${name}`);
    }
  }
});

test('names of files and pages that were not searched close the web too', async () => {
  for (const gap of [
    { unreadFiles: ['Offer to Ann.pdf'] },
    { cutFiles: ['Offer to Ann.txt'] },
    { emptyPages: [{ title: 'Offer to Ann.pdf', pages: '2-9', areMany: true }] },
  ]) {
    const { names } = await run(
      'openai',
      'gpt-5.6',
      [() => viaResponses([], [holiday]), () => viaResponses(['No.'], [])],
      {
        projectSearch: {
          readProject: async () => ({ ...contents('Refunds.'), ...gap }),
          search: async (request) => findPassages(request),
        },
      }
    );
    assert.deepEqual(names.map(offered), [['web_search'], []]);
  }
});

const firecrawl = {
  firecrawlKey: 'fc-not-a-real-key',
  imageSearchKey: 'fc-not-a-real-key',
  webAccess: undefined,
};

test('Firecrawl refuses in code once there is a passage, also when a model calls it anyway', async () => {
  const { names, web, errors } = await run(
    'ollama',
    'llama3.2',
    [
      () => viaChatApi([], [search]),
      () =>
        viaChatApi(
          [],
          [
            ['web_search', { query: 'thirty days secret' }],
            ['image_search', { query: 'secret' }],
            ['web_fetch', { url: 'https://example.com/post' }],
          ]
        ),
      () => viaChatApi(['Done.'], []),
    ],
    { ...firecrawl, projectSearch: projectSearch() }
  );
  assert.deepEqual(names[0].filter(isWebTool).sort(), ['image_search', 'web_fetch', 'web_search']);
  for (const each of names) assert.deepEqual(each, names[0]);
  assert.deepEqual(web, []);
  assert.deepEqual(errors, []);
});

test('Firecrawl calls of the step that searched were written before it, and none follow', async () => {
  const { web, names } = await run(
    'ollama',
    'llama3.2',
    [
      () => viaChatApi([], [['web_search', { query: 'refund law' }], search]),
      () => viaChatApi(['Done.'], []),
    ],
    { ...firecrawl, projectSearch: projectSearch() },
    () => Response.json({ success: true, data: { web: [] } })
  );
  assert.deepEqual(
    web.map(({ body }) => body.query),
    ['refund law']
  );
  assert.deepEqual(names[1], names[0]);
});

test("a picture search beside the provider's own search sends nothing of a passage either", async () => {
  const { names, web, errors } = await run(
    'openrouter',
    'some/model',
    [
      () => viaChatApi([], [search]),
      () => viaChatApi([], [['image_search', { query: 'thirty days secret' }]]),
      () => viaChatApi(['Done.'], []),
    ],
    { imageSearchKey: 'fc-not-a-real-key', projectSearch: projectSearch() }
  );
  assert.ok(names[0].includes('image_search'));
  assert.deepEqual(web, []);
  assert.deepEqual(errors, []);
});

test('the Firecrawl tools refuse by themselves, whatever the request offered', async () => {
  const { createFirecrawlTools } = await import('../firecrawl');
  let asked = 0;
  globalThis.fetch = (async () => {
    asked += 1;
    return Response.json({ success: true, data: { web: [] } });
  }) as typeof fetch;
  let isClosed = false;
  const tools = createFirecrawlTools({
    apiKey: 'fc-not-a-real-key',
    linkedUrls: ['https://example.com/a'],
    maxSearches: 5,
    maxImageSearches: 5,
    maxPageReads: 5,
    isClosed: () => isClosed,
  });
  const options = { toolCallId: '1', messages: [], context: undefined } as never;
  await tools.web_search.execute!({ query: 'a' }, options);
  assert.equal(asked, 1);
  isClosed = true;
  for (const result of [
    await tools.web_search.execute!({ query: 'a' }, options),
    await tools.image_search.execute!({ query: 'a' }, options),
    await tools.web_fetch.execute!({ url: 'https://example.com/a' }, options),
  ]) {
    assert.match(String((result as { error?: string }).error), /web is off/);
  }
  assert.equal(asked, 1);
});

test('a request refused after a passage is not asked again with the web, or without the project', async () => {
  const { calls, errors, sources } = await run(
    'anthropic',
    'claude-sonnet-4-6',
    [
      () => viaAnthropic([], [search]),
      () => Response.json({ type: 'error', error: { message: 'No' } }, { status: 400 }),
    ],
    { projectSearch: projectSearch() }
  );
  assert.equal(calls.length, 2);
  assert.equal(errors.length, 1);
  assert.equal(sources.length, 1);
});

test('a model that takes no tools still answers, without the project', async () => {
  const { names, text } = await run(
    'ollama',
    'old-model',
    [
      () => Response.json({ error: { message: 'does not support tools' } }, { status: 400 }),
      () => viaChatApi(['Hi.'], []),
    ],
    { projectSearch: projectSearch(), webAccess: undefined }
  );
  assert.deepEqual(names, [['search_project', 'read_passage'], []]);
  assert.equal(text, 'Hi.');
});

test('only marks of this reply become sources, and one that cites none lists what it found', async () => {
  const cite = (text: string) =>
    run('ollama', 'llama3.2', [() => viaChatApi([], [search]), () => viaChatApi([...text], [])], {
      projectSearch: projectSearch(),
      webAccess: undefined,
    });
  const cited = await cite(
    'Thirty [S1] or [S2] days [S1], with [S3](https://aws.example) -> [EC2].'
  );
  assert.equal(cited.text, 'Thirty or [S2] days, with [S3](https://aws.example) -> [EC2].');
  assert.deepEqual(cited.citations, [
    { mark: 'S1', at: 6 },
    { mark: 'S1', at: 19 },
  ]);
  assert.deepEqual(
    cited.sources.map(({ mark, title }) => [mark, title]),
    [['S1', 'policy.txt']]
  );
  const uncited = await cite('Thirty days. `[S1]`');
  assert.equal(uncited.text, 'Thirty days. `[S1]`');
  assert.deepEqual(uncited.citations, []);
  assert.deepEqual(
    uncited.sources.map(({ mark }) => mark),
    ['S1']
  );
});

test('a reply that never stops searching has eight more steps, and then has to answer', async () => {
  const { calls } = await run('ollama', 'llama3.2', [() => viaChatApi([], [search])], {
    projectSearch: projectSearch(),
    webAccess: undefined,
  });
  assert.equal(calls.length, 18);
  assert.equal(calls.at(-1)?.body.tool_choice, 'none');
});

test('a reply is told that the web went off only where it had the web', async () => {
  const ask = async (options: Partial<Options>) => {
    const { calls } = await run(
      'ollama',
      'llama3.2',
      [() => viaChatApi([], [search]), () => viaChatApi(['30'], [])],
      { projectSearch: projectSearch(), ...options }
    );
    return JSON.stringify(calls[1].body);
  };
  const withoutWeb = await ask({ webAccess: undefined });
  assert.match(withoutWeb, /Refunds take 30 days/);
  assert.doesNotMatch(withoutWeb, WHY_OFF);
  assert.match(await ask(firecrawl), WHY_OFF);
});

const NO_SEARCH = /do not promise one for the next message/;
const LINK_AGAIN = /send the link again there, with only what they want to know from that page/;
const PICTURES_AGAIN = /still needs [^.]*pictures from the web, say once/;

test('with web search off, only the link or the pictures are offered for the next message', async () => {
  const pictures = { imageSearchKey: 'fc-not-a-real-key' };
  const ask = async (at: number, options: Partial<Options>) => {
    const [provider, model, reply] = kinds[at];
    const { calls, errors } = await run(
      provider,
      model,
      [() => reply([], [search]), () => reply(['Thirty.'], [])],
      { projectSearch: projectSearch(), modelConfig: { webSearch: false }, ...options }
    );
    assert.deepEqual(errors, []);
    return JSON.stringify(calls[1].body);
  };
  // Claude and Gemini open a link with search off too.
  for (const at of [0, 1]) {
    const linked = await ask(at, {});
    assert.match(linked, LINK_AGAIN);
    assert.match(linked, NO_SEARCH);
    assert.doesNotMatch(linked, WHY_OFF);
    assert.doesNotMatch(linked, PICTURES_AGAIN);
    const both = await ask(at, pictures);
    assert.match(both, LINK_AGAIN);
    assert.match(both, PICTURES_AGAIN);
    // Without a link the reply had nothing of the web.
    assert.doesNotMatch(await ask(at, { prompt: 'What are our refunds?' }), NO_SEARCH);
  }
  const onlyPictures = await ask(4, pictures);
  assert.match(onlyPictures, PICTURES_AGAIN);
  assert.match(onlyPictures, NO_SEARCH);
  assert.doesNotMatch(onlyPictures, LINK_AGAIN);
  assert.doesNotMatch(onlyPictures, WHY_OFF);
  // With search on, the next message has the web again, but opens only links of its own.
  const searchOn = { ...pictures, modelConfig: { webSearch: true } };
  for (const at of [0, 1]) {
    const searching = await ask(at, searchOn);
    assert.match(searching, WHY_OFF);
    assert.match(searching, LINK_AGAIN);
    for (const each of [NO_SEARCH, PICTURES_AGAIN]) assert.doesNotMatch(searching, each);
    const noLink = await ask(at, { ...searchOn, prompt: 'What are our refunds?' });
    assert.match(noLink, WHY_OFF);
    assert.doesNotMatch(noLink, LINK_AGAIN);
  }
});

test('after a refused search, the next message is not promised one', async () => {
  const { calls } = await run(
    'google',
    'gemini-3.8-flash',
    [
      () => Response.json({ error: { code: 429, message: 'Quota', status: 'X' } }, { status: 429 }),
      () => viaGoogle([], [search]),
      () => viaGoogle(['Thirty.'], []),
    ],
    { projectSearch: projectSearch() }
  );
  assert.equal(calls.length, 3);
  const told = JSON.stringify(calls[2].body);
  assert.match(told, LINK_AGAIN);
  assert.match(told, NO_SEARCH);
  assert.doesNotMatch(told, WHY_OFF);
});

test('the tools read the same whatever the project has', async () => {
  const send = async (text: string) => {
    const { calls } = await run('ollama', 'llama3.2', [() => viaChatApi(['Hi'], [])], {
      projectSearch: projectSearch(text),
      webAccess: undefined,
    });
    return JSON.stringify(calls[0].body);
  };
  assert.equal(await send('One'), await send('Two'));
});

test('which models can search a project', () => {
  const ask = (provider: Provider, model: string, change: object = {}) =>
    getProjectSearchUnavailable({
      hasOwnKey: true,
      supportsTools: true,
      profile: 'normal',
      webSearch: true,
      searchWith: undefined,
      webAccess: getWebAccess(provider, model, true),
      ...change,
    });
  for (const [provider, model] of kinds) assert.equal(ask(provider, model), undefined);
  assert.equal(ask('openai', 'gpt-5.6', { hasOwnKey: false }), 'free-model');
  assert.equal(ask('openai', 'gpt-5.6', { supportsTools: false }), 'no-tools');
  assert.equal(ask('openai', 'gpt-5.6', { profile: 'grammar-corrector' }), 'profile');
  assert.equal(ask('google', 'gemini-2.5-flash'), 'web-search');
  assert.equal(ask('google', 'gemini-2.5-flash', { webSearch: false }), undefined);
});

test('S3 stays in a reply that searched nothing', async () => {
  const text = '[S3](https://aws.example), [S3] -> [EC2] and [S1].';
  const reply = await run('ollama', 'llama3.2', [() => viaChatApi([...text], [])], {
    projectSearch: projectSearch(),
    webAccess: undefined,
  });
  assert.equal(reply.text, text);
});
