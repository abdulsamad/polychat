// Run with: pnpm test live-usage
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateTokens, getLiveStats, type LiveFigures } from './live-usage';
import { getThreadStats, type StatsMessage } from './thread-stats';

const timing = { totalMs: 4000, thinkingMs: 1000, toolsMs: 0, writingMs: 2000 };
const live = (figures: Partial<LiveFigures> = {}): LiveFigures => ({
  model: 'claude',
  timing,
  firecrawlCredits: 0,
  written: '',
  thought: '',
  ...figures,
});
const ended = (cost?: { usd: number }): StatsMessage => ({
  role: 'assistant',
  metadata: { usage: { inputTokens: 1000, outputTokens: 200 }, cost, timing },
});

test('tokens are estimated by the kind of writing', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('a'.repeat(400)), 100);
  assert.equal(estimateTokens('\u4e2d'.repeat(50)), 50);
});

test('a reply being written adds what it wrote, thinking included, and its time', () => {
  const stats = getLiveStats(
    [ended()],
    live({ written: 'a'.repeat(400), thought: 'b'.repeat(200) })
  );
  assert.equal(stats.inputTokens, 1000);
  assert.equal(stats.outputTokens, 350);
  assert.equal(stats.reasoningTokens, 50);
  assert.equal(stats.totalTokens, 1350);
  assert.equal(stats.totalReplyMs, 8000);
  assert.equal(stats.timeSplit?.writing, 4000);
});

test('finished requests count as reported, with their price', () => {
  const requests = [
    { actions: ['search' as const], inputTokens: 500, outputTokens: 40, cost: { usd: 0.01 } },
  ];
  const stats = getLiveStats(
    [ended({ usd: 0.02 })],
    live({ requests, firecrawlCredits: 2, written: 'a'.repeat(40) })
  );
  assert.equal(stats.inputTokens, 1500);
  assert.equal(stats.outputTokens, 250);
  assert.equal(stats.firecrawlCredits, 2);
  assert.equal(stats.cost?.usd.toFixed(2), '0.03');
  assert.equal(stats.unpricedReplies, 0);
});

test('what is typical or missing is that of the replies that ended', () => {
  const messages = [ended({ usd: 0 }), ended({ usd: 0 })];
  const before = getThreadStats(messages);
  const stats = getLiveStats(messages, live({ written: 'a'.repeat(4000) }));
  assert.equal(stats.averageTokensPerSecond, before.averageTokensPerSecond);
  assert.equal(stats.medianReplyMs, before.medianReplyMs);
  assert.deepEqual(stats.cost, { usd: 0 });
  assert.equal(stats.unpricedReplies, 0);
  assert.equal(getLiveStats([], live()).totalTokens, 0);
});
