// Run like thread-stats.test.ts:
//   esbuild apps/client/app/utils/reply-requests.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/reply-requests.test.mjs
//   node --test /tmp/reply-requests.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeRequest,
  formatReplyPrice,
  getAnswerMs,
  getReplyPrice,
  toSavedRequest,
} from './reply-requests';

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

test('a reply without a full price shows what is known of it, and that it is not all', () => {
  const python = { actions: ['python' as const], cost: { usd: 0.015 } };
  const again = { actions: ['python' as const], cost: { usd: 0.007, isEstimate: true as const } };
  const picture = { actions: ['picture' as const] };
  const show = (price: Parameters<typeof getReplyPrice>[0]) =>
    formatReplyPrice(getReplyPrice(price));
  // The reply's own price is the whole of it.
  assert.equal(show({ cost: { usd: 0.022 }, requests: [python] }), '$0.022');
  assert.equal(show({ requests: [python, picture] }), '$0.015+');
  assert.equal(show({ requests: [python, again, picture] }), '~$0.022+');
  assert.equal(show({ requests: [picture] }), 'Unknown');
  // Never free, as the rest may not be.
  assert.equal(show({ requests: [{ ...python, cost: { usd: 0 } }, picture] }), 'Unknown');
  assert.equal(show({}), 'Unknown');
});

test('what a request did reads as words', () => {
  assert.equal(describeRequest({ actions: ['python'] }), 'Wrote Python');
  assert.equal(
    describeRequest({ actions: ['search', 'answer'] }),
    'Searched the web, wrote the answer'
  );
  assert.equal(
    describeRequest({ actions: ['search-project', 'read-passage'] }),
    'Searched this project, read more of this project'
  );
  assert.equal(describeRequest({ actions: [] }), 'Worked on the answer');
});

test('only a request that answered has a time, with thinking it has no count of', () => {
  const step = { thinkingMs: 2000, writingMs: 500 };
  assert.equal(getAnswerMs({ actions: ['answer'], reasoningTokens: 40 }, step), 500);
  // A missing count comes as 0 from some providers.
  assert.equal(getAnswerMs({ actions: ['answer'], reasoningTokens: 0 }, step), 2500);
  assert.equal(getAnswerMs({ actions: ['search', 'answer'] }, step), 2500);
  assert.equal(getAnswerMs({ actions: ['python'] }, step), undefined);
  assert.equal(getAnswerMs({ actions: ['python', 'answer'] }, step), undefined);
  assert.equal(getAnswerMs({ actions: ['answer'] }, { ...step, writingMs: 12 }), undefined);
});
