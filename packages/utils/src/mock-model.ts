import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

/*
 * Scripted models for development and tests, used in place of a provider's with the key `mock`.
 * Import this file only dynamically and behind `import.meta.env.DEV`, never from the package's
 * index, so that no production build has it. `scripts/check-no-mock.mjs` looks for `MOCK_MARKER`.
 */

/** Every mock model carries it, so a build with one in it can be told by its text. */
export const MOCK_MARKER = 'POLYCHAT_MOCK_MODEL';

type StreamOptions = Parameters<MockLanguageModelV4['doStream']>[0];
type StreamPart =
  Awaited<ReturnType<MockLanguageModelV4['doStream']>>['stream'] extends ReadableStream<infer Part>
    ? Part
    : never;

/** Short, as a phone's model button has room for about 17 letters after "Mock: ". */
export const mockScenarios = {
  plain: 'Plain text',
  long: 'Long text',
  thinking: 'Thinking',
  'tool-call': 'Python call',
  search: 'Web search',
  quiet: 'Quiet search',
  slow: 'Slow stream',
  'reply-limit': 'Reply limit',
  silent: 'Goes silent',
  'cut-off': 'Cut off',
  'rate-limit': 'Rate limit',
  'bad-key': 'Rejected key',
} as const;

export type MockScenario = keyof typeof mockScenarios;

const scenarioNames = Object.keys(mockScenarios) as MockScenario[];

/** With the provider in it, as the app tells models of several providers apart by id alone. */
export const getMockModelId = (provider: string, scenario: MockScenario) =>
  `mock-${provider}-${scenario}`;

/** A chat may still have a real model when its key is changed to the mock one: that is `plain`. */
const getScenario = (modelId: string): MockScenario =>
  scenarioNames.find((name) => modelId.startsWith('mock-') && modelId.endsWith(`-${name}`)) ??
  'plain';

const PLAIN_TEXT = 'This is a scripted reply from the mock model. No provider was asked.';

const THINKING_TEXT = [
  'First I look at what is being asked. It is a short question, but the answer depends on a few things that are easy to miss, so I go through them one at a time.',
  'Then I check the numbers. The first one fits, and the second only fits if both were counted on the same day. That is worth saying, but not at length.',
  'Last I think about how to put it. A short answer is best here, with the result first and the reason after it. Now I can write the reply.',
].join('\n\n');

/** What replies are made of that is hard to lay out, then enough plain sections to scroll. */
const LONG_TEXT = [
  '# Everything a reply can hold',
  'A paragraph with **bold**, *italic* and `inline code`, and a link that can not wrap by itself: https://example.com/a/very/long/address/without/any/break/that/has/to/stay/inside/the/reply/on/a/narrow/phone',
  '### Lists',
  '1. First step\n   - A point inside it\n     - And one inside that\n2. Second step\n\n- [x] A task that is done\n- [ ] A task that is not',
  '#### A fourth-level heading',
  '> A quote, long enough to wrap on a phone so that its second line can be compared with its first.',
  '| Region | Q1 | Q2 | Q3 | Q4 | Total | Note |\n| --- | ---: | ---: | ---: | ---: | ---: | --- |\n| North | 1,204 | 1,310 | 1,298 | 1,455 | 5,267 | A long note that has to share the row with all of the numbers before it |\n| South | 87 | 92 | 101 | 99 | 379 | Short |',
  '| Item | Amount |\n| --- | ---: |\n| A small table | 10 |',
  `\`\`\`ts\n${Array.from({ length: 32 }, (_, index) => `const value${index + 1} = ${index + 1}; // line ${index + 1}`).join('\n')}\nexport const wide = 'a line of code that is long enough to scroll sideways on a phone and on most desktops too';\n\`\`\``,
  'And a formula: $$E = mc^2$$',
  ...Array.from(
    { length: 12 },
    (_, index) =>
      `## Section ${index + 1}\n\nA plain paragraph, long enough to wrap on a narrow screen and to make the chat scroll while it arrives.`
  ),
].join('\n\n');

const start = (modelId: string): StreamPart[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'response-metadata', id: 'mock-response', modelId, timestamp: new Date() },
];

/** The parts and their end, with a token counted for each word. */
const end = (
  parts: StreamPart[],
  reason: 'stop' | 'length' | 'tool-calls' = 'stop'
): StreamPart[] => {
  const count = (type: StreamPart['type']) => parts.filter((part) => part.type === type).length;
  const text = count('text-delta') + count('tool-input-delta');
  const reasoning = count('reasoning-delta');
  return [
    ...parts,
    {
      type: 'finish',
      finishReason: { unified: reason, raw: reason },
      usage: {
        inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: text + reasoning, text, reasoning },
      },
    },
  ];
};

/** A word at a time, as providers send it. */
const toWords = (text: string) => text.match(/\s*\S+/g) ?? [];

const writeText = (text: string): StreamPart[] => [
  { type: 'text-start', id: 'text' },
  ...toWords(text).map((delta): StreamPart => ({ type: 'text-delta', id: 'text', delta })),
  { type: 'text-end', id: 'text' },
];

const think = (text: string): StreamPart[] => [
  { type: 'reasoning-start', id: 'thinking' },
  ...toWords(text).map((delta): StreamPart => ({ type: 'reasoning-delta', id: 'thinking', delta })),
  { type: 'reasoning-end', id: 'thinking' },
];

/** What `parts` leaves open: a reply that never goes on, or one whose connection breaks. */
const streamThen = (
  parts: StreamPart[],
  ending: 'silence' | 'broken',
  abortSignal?: AbortSignal
) => {
  const waiting = [...parts];
  return new ReadableStream<StreamPart>({
    start(controller) {
      // A provider's response ends this way on Stop, too.
      const onAbort = () => controller.error(abortSignal?.reason);
      if (abortSignal?.aborted) onAbort();
      else abortSignal?.addEventListener('abort', onAbort, { once: true });
    },
    async pull(controller) {
      // Sent at once, the last words would be lost: an error drops what is not read yet.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const part = waiting.shift();
      if (part) controller.enqueue(part);
      // What browsers throw when a connection is lost.
      else if (ending === 'broken') controller.error(new TypeError('network error'));
      else return new Promise<void>(() => {});
    },
  });
};

const refuse = (statusCode: number, message: string) =>
  new APICallError({ message, statusCode, url: 'mock://model', requestBodyValues: {} });

const answerToolCall = ({ prompt, tools }: StreamOptions): StreamPart[] => {
  if (prompt.at(-1)?.role === 'tool') {
    return end(writeText('Python has run, and this is the reply after it.'));
  }
  if (!tools?.some(({ name }) => name === 'run_python')) {
    return end(writeText('This chat has no Python to call. Turn it on first.'));
  }
  const input = JSON.stringify({ title: 'Multiply', code: 'print(6 * 7)' });
  return end(
    [
      ...writeText('Let me work that out.'),
      { type: 'tool-input-start', id: 'mock-call', toolName: 'run_python' },
      { type: 'tool-input-delta', id: 'mock-call', delta: input },
      { type: 'tool-input-end', id: 'mock-call' },
      { type: 'tool-call', toolCallId: 'mock-call', toolName: 'run_python', input },
    ],
    'tool-calls'
  );
};

const SEARCH_TEXT =
  'The first page says the update came out in spring. The second page adds that it is free, and that older versions still work. This is a scripted reply, so nothing was looked up.';

/** Real addresses that stay, as the reply links to them. */
const SEARCH_PAGES = [
  { url: 'https://example.com/', title: 'Release notes' },
  { url: 'https://example.org/', title: 'What is new, and what it costs' },
  { url: 'https://example.net/', title: 'Questions and answers' },
  ...[
    'Everything that changed this year, with a title too long for its line on any phone or narrow window',
    'A short review',
    'How to move from the old version',
    'Known problems',
    'Prices and plans',
    'The announcement',
    'What people say about it',
    'A comparison with the others',
  ].map((title, index) => ({ url: `https://www.example.com/page-${index + 1}`, title })),
];

const isSearchTool = (tool: NonNullable<StreamOptions['tools']>[number]) =>
  tool.type === 'provider' && tool.name.endsWith('_search');

/** Numbers are waits in milliseconds. Not told, the search is only a silence. */
const search = ({ tools }: StreamOptions, isTold: boolean): (StreamPart | number)[] => {
  if (!tools?.some(isSearchTool))
    return end(writeText('This chat has no web search. Turn it on first.'));
  const sources = SEARCH_PAGES.map(({ url, title }): StreamPart => ({
    type: 'source',
    sourceType: 'url',
    id: url,
    url,
    title,
  }));
  const answer = end(writeText(SEARCH_TEXT));
  if (!isTold) {
    return [6000, ...answer.slice(0, -1), ...sources.slice(0, 3), ...answer.slice(-1)];
  }
  // As Gemini tells of its own.
  const toolName = 'server:GOOGLE_SEARCH_WEB';
  const call = (toolCallId: string, query: string): (StreamPart | number)[] => [
    {
      type: 'tool-call',
      toolCallId,
      toolName,
      input: JSON.stringify({ queries: [query] }),
      providerExecuted: true,
      dynamic: true,
    },
    3000,
    { type: 'tool-result', toolCallId, toolName, result: { status: 'completed' } },
  ];
  return [
    ...call('mock-search-1', 'latest update release date'),
    ...sources.slice(0, 2),
    800,
    ...call('mock-search-2', 'latest update price'),
    ...sources.slice(2),
    800,
    ...answer,
  ];
};

const streamWithWaits = (parts: (StreamPart | number)[]) => {
  const waiting = [...parts];
  return new ReadableStream<StreamPart>({
    async pull(controller) {
      let next = waiting.shift();
      if (typeof next === 'number') {
        const wait = next;
        await new Promise((resolve) => setTimeout(resolve, wait));
        next = waiting.shift();
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (next === undefined || typeof next === 'number') controller.close();
      else controller.enqueue(next);
    },
  });
};

const stream = (modelId: string, options: StreamOptions): ReadableStream<StreamPart> => {
  const send = (parts: StreamPart[], chunkDelayInMs = 20, initialDelayInMs = 300) =>
    simulateReadableStream({
      chunks: [...start(modelId), ...parts],
      chunkDelayInMs,
      initialDelayInMs,
    });

  switch (getScenario(modelId)) {
    case 'plain':
      return send(end(writeText(PLAIN_TEXT)));
    case 'long':
      return send(end(writeText(LONG_TEXT)), 5);
    case 'thinking':
      // Slow enough to look at the open thinking and to press Stop in it.
      return send(end([...think(THINKING_TEXT), ...writeText(PLAIN_TEXT)]), 70);
    case 'tool-call':
      return send(answerToolCall(options));
    case 'search':
    case 'quiet':
      return streamWithWaits([
        ...start(modelId),
        ...search(options, getScenario(modelId) === 'search'),
      ]);
    case 'slow':
      return send(end(writeText(PLAIN_TEXT)), 1000, 5000);
    case 'reply-limit':
      return send(end(writeText('This reply reached its limit before the end of'), 'length'));
    case 'silent':
      return streamThen(
        [...start(modelId), ...writeText('This reply stops in the middle of').slice(0, -1)],
        'silence',
        options.abortSignal
      );
    case 'cut-off':
      return streamThen(
        [...start(modelId), ...writeText('The connection breaks right').slice(0, -1)],
        'broken',
        options.abortSignal
      );
    case 'rate-limit':
      throw refuse(429, 'Mock rate limit');
    case 'bad-key':
      throw refuse(401, 'Mock rejected key');
  }
};

export const createMockModel = (modelId: string) =>
  new MockLanguageModelV4({
    provider: MOCK_MARKER,
    modelId,
    doStream: async (options) => ({ stream: stream(modelId, options) }),
  });

/**
 * A provider's client with mock models in place of its own. Its web tools stay, as they only describe
 * themselves to the model. Pictures are refused, since the real image model would ask the provider.
 */
export const createMockClient = (client: object) =>
  Object.assign((modelId: string) => createMockModel(modelId), {
    chat: createMockModel,
    responses: createMockModel,
    tools: 'tools' in client ? client.tools : undefined,
    imageModel: () => {
      throw new Error('The mock key has no image models.');
    },
  });
