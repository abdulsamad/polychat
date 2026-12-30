// Run with: pnpm test model-usage
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLiveModels } from './live-usage';
import { getModelUsage, hasPictureOfOther } from './model-usage';
import { getThreadStats, type StatsMessage } from './thread-stats';

type Metadata = StatsMessage['metadata'];

const reply = (model: string, metadata: Metadata = {}, rest: Partial<StatsMessage> = {}) =>
  ({ role: 'assistant', metadata: { model, ...metadata }, ...rest }) as StatsMessage;
const usage = (inputTokens: number, outputTokens: number) => ({
  inputTokens,
  outputTokens,
  totalTokens: inputTokens + outputTokens,
});
const textRequest = { actions: ['answer' as const], model: 'claude-2026', ...usage(100, 20) };
const pictureRequest = {
  actions: ['picture' as const],
  model: 'gpt-image',
  inputTokens: 30,
  outputTokens: 1000,
};

/** The rows are shown under the chat's total, so they have to add up to it. */
const assertAddsUp = (messages: StatsMessage[]) => {
  const models = getModelUsage(messages);
  const stats = getThreadStats(messages);
  const sum = (pick: (model: (typeof models)[number]) => number) =>
    models.reduce((total, model) => total + pick(model), 0);
  assert.equal(
    sum(({ totalTokens }) => totalTokens),
    stats.totalTokens
  );
  assert.equal(sum(({ cost }) => cost?.usd ?? 0).toFixed(6), (stats.cost?.usd ?? 0).toFixed(6));
  assert.equal(
    sum(({ replies }) => replies),
    messages.filter(({ role }) => role === 'assistant').length
  );
  return models;
};

test('going back to a model adds to it, and the most expensive one is first', () => {
  const models = assertAddsUp([
    { role: 'user', metadata: { model: 'claude' } },
    reply('gemini', { usage: usage(900, 100), cost: { usd: 0 } }),
    reply('claude', { usage: usage(100, 50), cost: { usd: 0.02 } }),
    reply('gemini', { usage: usage(1900, 100), cost: { usd: 0 } }),
    reply('claude', { usage: usage(200, 50), cost: { usd: 0.03, isEstimate: true } }),
  ]);
  assert.deepEqual(
    models.map(({ model, replies, totalTokens }) => [model, replies, totalTokens]),
    [
      ['claude', 2, 400],
      ['gemini', 2, 3000],
    ]
  );
  assert.equal(models[0].cost?.isEstimate, true);
  assert.deepEqual(models[1].cost, { usd: 0 });
});

test('without prices the one with the most tokens is first', () => {
  const models = assertAddsUp([
    reply('a', { usage: usage(10, 1) }),
    reply('b', { usage: usage(100, 1) }),
  ]);
  assert.deepEqual(
    models.map(({ model, cost, unpricedReplies }) => [model, cost, unpricedReplies]),
    [
      ['b', undefined, 1],
      ['a', undefined, 1],
    ]
  );
});

test("a picture made in a reply is its own model's, and only its price is unknown", () => {
  const [text, picture] = assertAddsUp([
    reply('claude', {
      usage: usage(130, 1020),
      requests: [{ ...textRequest, cost: { usd: 0.01 } }, pictureRequest],
    }),
  ]);
  assert.deepEqual(text, {
    model: 'claude',
    replies: 1,
    pictures: 0,
    totalTokens: 120,
    cost: { usd: 0.01 },
    unpricedReplies: 0,
    uncountedReplies: 0,
  });
  assert.deepEqual(
    [picture.model, picture.replies, picture.pictures, picture.totalTokens],
    ['gpt-image', 0, 1, 1030]
  );
  assert.deepEqual([picture.cost, picture.unpricedReplies], [undefined, 1]);
});

test("a reply tells when its figures include another model's picture", () => {
  const requests = [textRequest, pictureRequest];
  assert.equal(hasPictureOfOther({ model: 'claude', requests }), true);
  // One it made itself is in its own total already.
  assert.equal(hasPictureOfOther({ model: 'gpt-image', requests }), false);
  // A request's own model name can differ from the one picked, which is no other model.
  assert.equal(hasPictureOfOther({ model: 'claude', requests: [textRequest] }), false);
  assert.equal(hasPictureOfOther({ model: 'claude' }), false);
});

test('a picture that is priced leaves the rest of the price to the text', () => {
  const [picture, text] = assertAddsUp([
    reply('claude', {
      usage: usage(130, 1020),
      cost: { usd: 0.05 },
      requests: [textRequest, { ...pictureRequest, cost: { usd: 0.04 } }],
    }),
  ]);
  assert.deepEqual([picture.model, picture.cost?.usd], ['gpt-image', 0.04]);
  assert.deepEqual([text.model, text.cost?.usd.toFixed(2)], ['claude', '0.01']);
});

test('a stopped reply counts, with what is known of it', () => {
  const [model] = assertAddsUp([
    reply('claude', { usage: usage(100, 20), cost: { usd: 0.01 } }),
    reply('claude', { cancelled: true }),
    reply('claude', { cancelled: true, requests: [{ ...textRequest, cost: { usd: 0.02 } }] }),
  ]);
  assert.deepEqual(
    [model.replies, model.uncountedReplies, model.unpricedReplies, model.cost?.usd],
    [3, 2, 1, 0.03]
  );
});

test("a stopped reply's picture isn't in tokens that the chat's total lacks", () => {
  const models = assertAddsUp([
    reply('claude', { cancelled: true, requests: [textRequest, pictureRequest] }),
  ]);
  assert.deepEqual(
    models.map(({ totalTokens }) => totalTokens),
    [0, 0]
  );
});

test('a video has its own price, and none makes it unknown', () => {
  const [video] = assertAddsUp([
    reply('seedance', {}, { type: 'video_url', video_url: { cost: 0.4, status: 'ready' } }),
    reply('seedance', {}, { type: 'video_url', video_url: { status: 'ready' } }),
  ]);
  assert.deepEqual([video.cost?.usd, video.unpricedReplies], [0.4, 1]);
});

test('the reply being written adds to its model, without a missing price', () => {
  const before = [reply('claude', { usage: usage(100, 20), cost: { usd: 0.01 } })];
  const live = {
    model: 'gemini',
    timing: { totalMs: 1000 },
    firecrawlCredits: 0,
    written: 'a'.repeat(400),
    thought: '',
  };
  const models = getLiveModels(before, live);
  assert.deepEqual(
    models.map(({ model, replies, totalTokens, unpricedReplies }) => [
      model,
      replies,
      totalTokens,
      unpricedReplies,
    ]),
    [
      ['claude', 1, 120, 0],
      ['gemini', 1, 100, 0],
    ]
  );
  const same = getLiveModels(before, { ...live, model: 'claude' });
  assert.deepEqual([same.length, same[0].replies, same[0].totalTokens], [1, 2, 220]);
});
