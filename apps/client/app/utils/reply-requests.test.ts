// Run like thread-stats.test.ts:
//   esbuild apps/client/app/utils/reply-requests.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/reply-requests.test.mjs
//   node --test /tmp/reply-requests.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRequest, toSavedRequest } from './reply-requests';

const price = { input: 0.001, output: 0.01 };
const tokens = { inputTokens: 100, outputTokens: 10 };

test('a request keeps the price reported for it, or an estimate of its own', () => {
  const request = { actions: ['answer' as const], id: 'gen-1', ...tokens };
  assert.deepEqual(toSavedRequest(request, { costUsd: 0.5, price }), {
    ...request,
    cost: { usd: 0.5 },
  });
  assert.deepEqual(toSavedRequest(request, { price }).cost, { usd: 0.2, isEstimate: true });
  assert.equal('cost' in toSavedRequest(request, {}), false);
});

test("a picture is never priced as the chat model's text", () => {
  const picture = { actions: ['picture' as const], ...tokens };
  assert.equal('cost' in toSavedRequest(picture, { price }), false);
});

test("an id the AI SDK made up is left out, as no provider's logs have it", () => {
  assert.equal('id' in toSavedRequest({ actions: [], id: 'aitxt-abc' }, {}), false);
});

test('what a request did reads as words', () => {
  assert.equal(describeRequest({ actions: ['python'] }), 'Wrote Python');
  assert.equal(
    describeRequest({ actions: ['search', 'answer'] }),
    'Searched the web, wrote the answer'
  );
  assert.equal(describeRequest({ actions: [] }), 'Worked on the answer');
});
