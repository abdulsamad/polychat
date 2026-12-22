// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/thread-stats.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/thread-stats.test.mjs
//   node --test /tmp/thread-stats.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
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
      replies: stats.replies,
      input: stats.inputTokens,
      cached: stats.cachedInputTokens,
      output: stats.outputTokens,
      reasoning: stats.reasoningTokens,
    },
    { replies: 2, input: 2500, cached: 900, output: 500, reasoning: 50 }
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

test('numbers read cleanly at a glance', () => {
  assert.equal(formatTokens(1240), '1,240');
  assert.equal(formatTokens(12_400), '12.4K');
  assert.equal(formatSpeed(48.4), '48 tok/s');
  assert.equal(formatSpeed(7.46), '7.5 tok/s');
  assert.equal(formatDuration(850), '850ms');
  assert.equal(formatDuration(1240), '1.2s');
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

test('a reply with only Firecrawl credits counts as a reply, without adding tokens', () => {
  const stats = getThreadStats([
    { role: 'assistant', metadata: { usage: { totalTokens: 100 } } },
    { role: 'assistant', metadata: { cancelled: true, firecrawlCredits: 2 } },
    { role: 'assistant', metadata: { cancelled: true } },
  ]);
  assert.deepEqual([stats.replies, stats.totalTokens, stats.firecrawlCredits], [2, 100, 2]);
});

test('a chat with only Firecrawl credits names them instead of 0 tokens', () => {
  const total = (totalTokens: number, firecrawlCredits: number) =>
    formatUsageTotal({ totalTokens, firecrawlCredits });
  assert.equal(total(1240, 4), '1,240 tokens');
  assert.equal(total(0, 4), '4 Firecrawl credits');
  assert.equal(total(0, 1), '1 Firecrawl credit');
  assert.equal(total(0, 0), '0 tokens');
});
