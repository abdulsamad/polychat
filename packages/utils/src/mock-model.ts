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

export const mockScenarios = {
  plain: 'Plain text',
  long: 'Long text',
  thinking: 'Thinking',
  'tool-call': 'Tool call (Python)',
  slow: 'Slow stream',
  silent: 'Stops answering',
  'rate-limit': 'Rate limit error',
  'bad-key': 'Rejected key error',
  'cut-off': 'Cut off halfway',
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

const LONG_TEXT = Array.from({ length: 12 }, (_, index) =>
  [
    `## Section ${index + 1}`,
    'A paragraph with **bold**, *italic* and `inline code`, long enough to wrap on a narrow screen and to make the chat scroll while it arrives.',
    '- First point\n- Second point\n- Third point',
    `| Item | Amount |\n| --- | ---: |\n| Row ${index + 1} | ${(index + 1) * 10} |`,
    `\`\`\`ts\nexport const section${index + 1} = () => 'a line of code that is long enough to scroll sideways on a phone';\n\`\`\``,
  ].join('\n\n')
).join('\n\n');

const start = (modelId: string): StreamPart[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'response-metadata', id: 'mock-response', modelId, timestamp: new Date() },
];

const finish = (reason: 'stop' | 'tool-calls', reasoning = 0): StreamPart => ({
  type: 'finish',
  finishReason: { unified: reason, raw: reason },
  usage: {
    inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 10 + reasoning, text: 10, reasoning },
  },
});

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
    return [...writeText('Python has run, and this is the reply after it.'), finish('stop')];
  }
  if (!tools?.some(({ name }) => name === 'run_python')) {
    return [...writeText('This chat has no Python to call. Turn it on first.'), finish('stop')];
  }
  const input = JSON.stringify({ title: 'Multiply', code: 'print(6 * 7)' });
  return [
    ...writeText('Let me work that out.'),
    { type: 'tool-input-start', id: 'mock-call', toolName: 'run_python' },
    { type: 'tool-input-delta', id: 'mock-call', delta: input },
    { type: 'tool-input-end', id: 'mock-call' },
    { type: 'tool-call', toolCallId: 'mock-call', toolName: 'run_python', input },
    finish('tool-calls'),
  ];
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
      return send([...writeText(PLAIN_TEXT), finish('stop')]);
    case 'long':
      return send([...writeText(LONG_TEXT), finish('stop')], 5);
    case 'thinking':
      return send([
        ...think('First I look at the question. Then I check the numbers. Now I can answer.'),
        ...writeText(PLAIN_TEXT),
        finish('stop', 15),
      ]);
    case 'tool-call':
      return send(answerToolCall(options));
    case 'slow':
      return send([...writeText(PLAIN_TEXT), finish('stop')], 1000, 5000);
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
