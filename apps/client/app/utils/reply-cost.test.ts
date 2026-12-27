// Run like thread-stats.test.ts:
//   esbuild apps/client/app/utils/reply-cost.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/reply-cost.test.mjs
//   node --test /tmp/reply-cost.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getReportedCostUsd } from 'utils';
import { formatReplyCost, getReplyCost, loadReplyPrice } from './reply-cost';

const usage = { inputTokens: 1000, cachedInputTokens: 400, outputTokens: 100 };
const price = { input: 0.00001, output: 0.0001, cacheRead: 0.000001 };
const ownKey = { isHosted: false };

test('the price the provider reports wins over an estimate', () => {
  assert.deepEqual(getReplyCost({ usage, costUsd: 0.5 }, { ...ownKey, price }), { usd: 0.5 });
});

test('without one, tokens and public prices give an estimate, cached input at its own price', () => {
  const cost = getReplyCost({ usage }, { ...ownKey, price });
  assert.equal(cost?.isEstimate, true);
  assert.equal(cost?.usd.toFixed(6), '0.016400');
});

test('a price that is not known is never shown as free', () => {
  assert.equal(getReplyCost({ usage }, ownKey), undefined);
  assert.equal(getReplyCost({}, { ...ownKey, price }), undefined);
  // The picture's price is missing from both.
  assert.equal(
    getReplyCost({ usage, costUsd: 0.5, hasUnpricedPicture: true }, { ...ownKey, price }),
    undefined
  );
});

test('free models and Ollama cost nothing', async () => {
  // Our server's cost for a free model is not the person's.
  assert.deepEqual(getReplyCost({ usage, costUsd: 0.5 }, { isHosted: true }), { usd: 0 });
  const ollama = await loadReplyPrice('qwen3', 'ollama');
  assert.deepEqual(getReplyCost({ usage }, { ...ownKey, price: ollama }), { usd: 0 });
});

test("a provider key saved at OpenRouter is not free: its provider's charge counts", () => {
  const reported = (cost: number, upstreamInferenceCost?: number) =>
    getReportedCostUsd({ openrouter: { usage: { cost, costDetails: { upstreamInferenceCost } } } });
  assert.equal(reported(0, 0.25), 0.25);
  assert.equal(reported(0, 0), 0);
  assert.equal(reported(0), 0);
  // An ordinary request may name both, and is billed once.
  assert.equal(reported(0.25, 0.25), 0.25);
});

test('prices read cleanly at a glance', () => {
  assert.equal(formatReplyCost({ usd: 0 }), 'Free');
  assert.equal(formatReplyCost({ usd: 0.00123 }), '$0.0012');
  assert.equal(formatReplyCost({ usd: 0.0123, isEstimate: true }), '~$0.012');
  assert.equal(formatReplyCost({ usd: 0.1 }), '$0.10');
  assert.equal(formatReplyCost({ usd: 12.345 }), '$12.35');
});
