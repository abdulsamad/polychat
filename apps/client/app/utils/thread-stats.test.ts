// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-stats.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-stats.test.mjs
//   node --test /tmp/thread-stats.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatChatCost,
  formatDuration,
  formatSpeed,
  formatTokens,
  formatUsageTotal,
  getThreadStats,
  type StatsMessage,
} from './thread-stats';

const question: StatsMessage = { role: 'user', metadata: {} };
const reply = (metadata: StatsMessage['metadata']): StatsMessage => ({
  role: 'assistant',
  metadata,
});

test('chat totals add up every reply that reported usage', () => {
  const stats = getThreadStats([
    question,
    reply({ usage: { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200 } }),
    question,
    reply({
      usage: { inputTokens: 1500, cachedInputTokens: 900, outputTokens: 300, reasoningTokens: 50 },
    }),
    question,
    reply({}),
  ]);

  assert.deepEqual(
    {
      input: stats.inputTokens,
      cached: stats.cachedInputTokens,
      output: stats.outputTokens,
      reasoning: stats.reasoningTokens,
    },
    { input: 2500, cached: 900, output: 500, reasoning: 50 }
  );
  assert.equal(stats.averageTokensPerSecond, undefined);
});

test('average speed weighs long replies more than a plain mean would', () => {
  const stats = getThreadStats([
    // 100 tokens in 1s (100 tok/s) and 900 tokens in 9s (100 tok/s) plus a slow short one:
    reply({ usage: { outputTokens: 100 }, timing: { ttftMs: 500, totalMs: 1500 } }),
    reply({ usage: { outputTokens: 900 }, timing: { ttftMs: 700, totalMs: 9700 } }),
    reply({ usage: { outputTokens: 10 }, timing: { ttftMs: 2000, totalMs: 3000 } }),
  ]);

  // 1,010 tokens over 11 seconds.
  assert.equal(Math.round(stats.averageTokensPerSecond!), 92);
  assert.equal(stats.medianTtftMs, 700);
});

test('average speed leaves out replies whose requests ran tools, as their own speed does', () => {
  const timed = (outputTokens: number, requests?: StatsMessage['metadata']['requests']) =>
    reply({ usage: { outputTokens }, timing: { ttftMs: 1000, totalMs: 2000 }, requests });
  const wrote = { actions: ['answer' as const] };
  const searched = { actions: ['search' as const] };
  const speed = (...replies: StatsMessage[]) => getThreadStats(replies).averageTokensPerSecond;
  assert.equal(speed(timed(50, [wrote]), timed(900, [searched, wrote])), 50);
  assert.equal(speed(timed(900, [searched])), undefined);
  // From before requests were saved.
  assert.equal(speed(timed(50, [wrote]), timed(150)), 100);
  // One from before requests were saved still shows that it ran Python or searched.
  assert.equal(speed(timed(100), { ...timed(900), pythonRuns: [{}] }), 100);
  assert.equal(speed(timed(100), { ...timed(900), searchQueries: ['x'] }), 100);
});

test('replies that ended before their tokens were reported are counted, whatever else is known', () => {
  const stats = getThreadStats([
    question,
    reply({ cancelled: true }),
    reply({ cancelled: true, firecrawlCredits: 1 }),
    reply({ requestState: 'failed' }),
    reply({ cancelled: true, usage: { totalTokens: 10 } }),
    reply({ requestState: 'streaming' }),
    { ...reply({ requestState: 'failed' }), type: 'video_url', video_url: { status: 'failed' } },
    reply({}),
  ]);
  assert.equal(stats.uncountedReplies, 3);
});

test('numbers read cleanly at a glance', () => {
  assert.equal(formatTokens(1240), '1,240');
  assert.equal(formatTokens(12_400), '12.4K');
  assert.equal(formatSpeed(48.4), '48 tok/s');
  assert.equal(formatSpeed(7.46), '7.5 tok/s');
  assert.equal(formatDuration(850), '850ms');
  assert.equal(formatDuration(1240), '1.2s');
  assert.equal(formatDuration(59_940), '59.9s');
  assert.equal(formatDuration(59_960), '1m 0s');
  assert.equal(formatDuration(195_000), '3m 15s');
  assert.equal(formatDuration(3_599_600), '1h 0m');
  assert.equal(formatDuration(3_840_000), '1h 4m');
});

test('a chat adds up its prices, videos included, and is an estimate if any of them is', () => {
  const usage = { totalTokens: 10 };
  const paid = reply({ usage, cost: { usd: 0.25 } });
  const estimated = reply({ usage, cost: { usd: 0.5, isEstimate: true } });
  const video: StatsMessage = { role: 'assistant', metadata: {}, video_url: { cost: 1 } };
  assert.deepEqual(getThreadStats([question, paid, video]).cost, { usd: 1.25 });
  const stats = getThreadStats([paid, estimated, video]);
  assert.deepEqual(stats.cost, { usd: 1.75, isEstimate: true });
  assert.equal(formatChatCost(stats), '~$1.75');
  assert.deepEqual([stats.estimatedReplies, stats.isAllEstimated], [1, false]);
  assert.equal(getThreadStats([estimated, estimated]).isAllEstimated, true);
  assert.equal(getThreadStats([paid]).isAllEstimated, false);
});

test('a chat with replies of no known price says so instead of passing for cheap or free', () => {
  const usage = { totalTokens: 10 };
  const old = reply({ usage });
  const some = getThreadStats([old, reply({ usage, cost: { usd: 0.25 } })]);
  assert.equal(some.unpricedReplies, 1);
  assert.equal(formatChatCost(some), '$0.25+');
  const free = reply({ usage, cost: { usd: 0 } });
  assert.equal(formatChatCost(getThreadStats([free, free])), 'Free');
  assert.equal(formatChatCost(getThreadStats([free, old])), undefined);
  assert.equal(formatChatCost(getThreadStats([old])), undefined);
});

test('a stopped reply adds the requests it finished to the price', () => {
  const paid = reply({ usage: { totalTokens: 10 }, cost: { usd: 0.25 } });
  const requests = [{ actions: ['python' as const], cost: { usd: 0.5 } }];
  const stats = getThreadStats([paid, reply({ cancelled: true, requests })]);
  assert.equal(stats.unpricedReplies, 1);
  assert.equal(formatChatCost(stats), '$0.75+');
});

test('pictures and videos of no known price add a plus, and unfinished ones do not', () => {
  const paid = reply({ usage: { totalTokens: 10 }, cost: { usd: 0.25 } });
  const picture: StatsMessage = { role: 'assistant', type: 'image_url', metadata: {} };
  const video = (video_url: StatsMessage['video_url']): StatsMessage => ({
    role: 'assistant',
    type: 'video_url',
    metadata: {},
    video_url,
  });
  const total = (message: StatsMessage) => formatChatCost(getThreadStats([paid, message]));
  assert.equal(total(picture), '$0.25+');
  assert.equal(total(video({ status: 'ready' })), '$0.25+');
  assert.equal(total(video({ status: 'expired' })), '$0.25+');
  assert.equal(total(video({ status: 'generating' })), '$0.25');
  assert.equal(total(video({ status: 'failed' })), '$0.25');
  assert.equal(total(video({ status: 'ready', cost: 1 })), '$1.25');
});

test('Firecrawl credits count stopped replies too', () => {
  const stats = getThreadStats([
    reply({ usage: { outputTokens: 10 }, firecrawlCredits: 3 }),
    reply({ cancelled: true, firecrawlCredits: 2 }),
    question,
  ]);
  assert.equal(stats.firecrawlCredits, 5);
  assert.equal(getThreadStats([question]).firecrawlCredits, 0);
});

test('a chat with only Firecrawl credits names them instead of 0 tokens', () => {
  const total = (totalTokens: number, firecrawlCredits: number, totalReplyMs = 0) =>
    formatUsageTotal({ totalTokens, firecrawlCredits, totalReplyMs });
  assert.equal(total(1240, 4), '1,240 tokens');
  assert.equal(total(0, 4), '4 Firecrawl credits');
  assert.equal(total(0, 1), '1 Firecrawl credit');
  assert.equal(total(0, 0), undefined);
  assert.equal(total(0, 0, 72_000), '1m 12s total');
  assert.equal(total(1240, 0, 72_000), '1,240 tokens');
});

test('reply times cover pictures and videos, and leave out stopped, failed and old replies', () => {
  const timed = (totalMs: number, metadata: StatsMessage['metadata'] = {}) =>
    reply({ timing: { totalMs }, ...metadata });
  const stats = getThreadStats([
    question,
    timed(2000, { usage: { totalTokens: 10 } }),
    { ...timed(8000), type: 'image_url' },
    { ...timed(180_000), type: 'video_url', video_url: { status: 'ready' } },
    // Made while nothing watched: a reply all the same.
    { ...reply({}), type: 'video_url', video_url: { status: 'ready', cost: 1 } },
    timed(1, { cancelled: true }),
    timed(1, { finishReason: 'error' }),
    timed(1, { requestState: 'interrupted' }),
    reply({ usage: { totalTokens: 10 } }),
  ]);
  // The typical time isn't pulled up by the video, as a mean would be.
  assert.deepEqual(
    [stats.timedReplies, stats.medianReplyMs, stats.totalReplyMs],
    [3, 8000, 190_000]
  );
  const untimed = getThreadStats([reply({ usage: { totalTokens: 10 } })]);
  assert.deepEqual([untimed.timedReplies, untimed.medianReplyMs], [0, undefined]);
});

test('once the time is split, replies that ran tools have a speed too', () => {
  const split = { thinkingMs: 500, toolsMs: 6000, writingMs: 2500 };
  const ran = reply({
    usage: { outputTokens: 900, reasoningTokens: 100 },
    timing: { ttftMs: 9000, totalMs: 10_000, ...split },
    requests: [
      // What it wrote for the tool can arrive all at once.
      { actions: ['python'], outputTokens: 700 },
      { actions: ['answer'], outputTokens: 200, reasoningTokens: 100, answerMs: 2000 },
    ],
  });
  const stats = getThreadStats([ran, reply({ timing: { totalMs: 5000 } })]);
  assert.equal(stats.averageTokensPerSecond, 50);
  assert.deepEqual(stats.timeSplit, { waiting: 1000, thinking: 500, tools: 6000, writing: 2500 });
  assert.deepEqual([stats.splitReplies, stats.timedReplies], [1, 2]);
  // Without saved requests, as from the app's own server. Unreported thinking is in its tokens.
  const hosted = (outputTokens: number, reasoningTokens?: number) =>
    getThreadStats([
      reply({
        usage: { outputTokens, reasoningTokens },
        timing: { totalMs: 4000, thinkingMs: 1000, toolsMs: 0, writingMs: 2000 },
      }),
    ]).averageTokensPerSecond;
  assert.deepEqual([hosted(300, 100), hosted(300)], [100, 100]);
});

test('a stopped reply, or one with half a split, has none', () => {
  const timing = { totalMs: 10, thinkingMs: 1, toolsMs: 1, writingMs: 1 };
  const stats = getThreadStats([
    reply({ cancelled: true, timing }),
    reply({ timing: { ...timing, toolsMs: undefined } }),
  ]);
  assert.deepEqual([stats.timeSplit, stats.splitReplies], [undefined, 0]);
});

test('an answer that arrives at once has no speed', () => {
  const usage = { outputTokens: 600 };
  const split = { totalMs: 5000, thinkingMs: 0, toolsMs: 0, writingMs: 12 };
  const stats = getThreadStats([
    reply({ usage, timing: split }),
    reply({ usage, timing: { ttftMs: 4986, totalMs: 5000 } }),
    reply({ usage, timing: split, requests: [{ actions: ['answer'], outputTokens: 600 }] }),
  ]);
  assert.equal(stats.averageTokensPerSecond, undefined);
});
