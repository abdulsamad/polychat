// Run like thread-stats.test.ts:
//   esbuild apps/client/app/utils/reply-usage.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/reply-usage.test.mjs
//   node --test /tmp/reply-usage.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeReplyUsage,
  findMostExpensive,
  getChatTokens,
  getReplyUsage,
  getTokenSplit,
  holdReplacedReplies,
  listReplyUsage,
  sortReplies,
  toPercents,
} from './reply-usage';
import { getThreadStats, type StatsMessage } from './thread-stats';

const reply = (metadata: StatsMessage['metadata'], rest: Partial<StatsMessage> = {}) =>
  ({ role: 'assistant', metadata, ...rest }) as StatsMessage;
const labelOf = (message: StatsMessage, hasPrice?: boolean) =>
  describeReplyUsage(getReplyUsage(message)!, hasPrice);

test('percentages add up to 100, and a tiny share is never 0%', () => {
  assert.deepEqual(toPercents([486_200, 9640]), ['98%', '2%']);
  assert.deepEqual(toPercents([505, 495]), ['51%', '49%']);
  assert.deepEqual(toPercents([1, 1, 1]), ['34%', '33%', '33%']);
  assert.deepEqual(toPercents([99_900, 100]), ['over 99%', 'under 1%']);
  assert.deepEqual(toPercents([10, 0]), ['100%', '0%']);
  assert.deepEqual(toPercents([0, 0]), ['0%', '0%']);
});

test('cached and thinking tokens are parts, never added on top', () => {
  const tokens = getTokenSplit({
    inputTokens: 1000,
    cachedInputTokens: 900,
    outputTokens: 200,
    reasoningTokens: 50,
  });
  assert.deepEqual(tokens, {
    total: 1200,
    input: 1000,
    cached: 900,
    output: 200,
    thinking: 50,
    other: 0,
  });
  // More than the whole can't be a part of it.
  assert.equal(getTokenSplit({ inputTokens: 10, cachedInputTokens: 90 }).cached, undefined);
  const apart = getTokenSplit({ outputTokens: 10, reasoningTokens: 90 });
  assert.deepEqual([apart.thinking, apart.thinkingApart], [undefined, 90]);
});

test('a total that differs, or stands alone, is kept as reported', () => {
  assert.equal(getTokenSplit({ inputTokens: 10, outputTokens: 5, totalTokens: 20 }).other, 5);
  assert.equal(getTokenSplit({ inputTokens: 10, outputTokens: 5, totalTokens: 12 }).other, 0);
  const alone = getTokenSplit({ totalTokens: 20 });
  assert.deepEqual([alone.input, alone.output, alone.other], [undefined, undefined, 20]);
  // Half of a sum is no total.
  assert.equal(getTokenSplit({ inputTokens: 10 }).total, undefined);
});

test("a chat's split keeps what only some replies left out", () => {
  const stats = getThreadStats([
    reply({ usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } }),
    reply({ usage: { totalTokens: 50 } }),
  ]);
  const tokens = getChatTokens(stats);
  assert.deepEqual([tokens.total, tokens.input, tokens.output, tokens.other], [170, 100, 20, 50]);
  assert.equal(tokens.cached, undefined);
});

test('time is split and speed known only for a finished reply that one request wrote', () => {
  const usage = { outputTokens: 120, reasoningTokens: 20 };
  const timing = { ttftMs: 1000, totalMs: 3000 };
  const plain = getReplyUsage(reply({ usage, timing }))!;
  assert.deepEqual([plain.ms, plain.firstWordMs, plain.tokensPerSecond], [3000, 1000, 50]);
  const request = { actions: [] };
  const tools = getReplyUsage(reply({ usage, timing, requests: [request, request] }))!;
  assert.deepEqual([tools.firstWordMs, tools.tokensPerSecond], [1000, undefined]);
  const stopped = getReplyUsage(reply({ usage, timing, cancelled: true }))!;
  assert.deepEqual(
    [stopped.ms, stopped.firstWordMs, stopped.tokensPerSecond],
    [undefined, undefined, undefined]
  );
});

test('replies without tokens still have a way to what is known', () => {
  assert.equal(labelOf(reply({ usage: { totalTokens: 2150 } })), '2,150 tokens');
  assert.equal(labelOf(reply({ usage: {} })), 'Tokens not reported');
  assert.equal(labelOf(reply({ usage: { inputTokens: 5000 } })), '5,000 input tokens');
  const video = { type: 'video_url' as const, video_url: { status: 'ready' as const, cost: 0.4 } };
  assert.equal(labelOf(reply({ timing: { totalMs: 94_000 } }, video)), '$0.40');
  const picture = { type: 'image_url' as const };
  assert.equal(labelOf(reply({ timing: { totalMs: 18_200 } }, picture)), '18.2s');
  assert.equal(labelOf(reply({}, picture)), 'Price unknown');
  assert.equal(labelOf(reply({ cancelled: true, firecrawlCredits: 1 })), '1 credit');
  const requests = [{ actions: ['search' as const], cost: { usd: 0.015 } }];
  assert.equal(labelOf(reply({ cancelled: true, requests })), '$0.015+');
  // An example, whose price isn't shown.
  assert.equal(labelOf(reply({}, picture), false), undefined);
});

test('nothing used, still streaming or not a reply has none', () => {
  assert.equal(getReplyUsage(reply({ cancelled: true, timing: { totalMs: 900 } })), undefined);
  assert.equal(
    getReplyUsage(reply({ requestState: 'streaming', requests: [{ actions: [] }] })),
    undefined
  );
  assert.equal(getReplyUsage({ role: 'user', metadata: {} }), undefined);
});

test('replies are listed by their question, and the most expensive one is found', () => {
  const ask = (content: string, name?: string) => ({
    id: content,
    role: 'user' as const,
    content,
    metadata: {},
    ...(name && { imageAttachments: [{ name }] }),
  });
  const answer = (id: string, usd?: number) => ({
    ...reply({ usage: { totalTokens: 10 }, ...(usd !== undefined && { cost: { usd } }) }),
    id,
    content: 'Yes.',
  });
  const replies = listReplyUsage([
    ask('**What** now?\nMore'),
    answer('a', 0.1),
    ask('', 'lease.pdf'),
    answer('b', 0.3),
    answer('c', 0),
  ]);
  assert.deepEqual(
    replies.map(({ id, question }) => [id, question]),
    [
      ['a', 'What now?'],
      ['b', 'lease.pdf'],
      ['c', 'lease.pdf'],
    ]
  );
  assert.equal(findMostExpensive(replies)?.id, 'b');
  // The newest of equals, as a list sorted by price starts with.
  assert.equal(findMostExpensive(listReplyUsage([answer('a', 2), answer('b', 2)]))?.id, 'b');
  // With one price there is nothing to compare, and free is no expense.
  assert.equal(findMostExpensive(replies.slice(1)), undefined);
  assert.equal(findMostExpensive(listReplyUsage([answer('a', 0), answer('b', 0)])), undefined);
});

test('replies keep their number in the chat when one that nothing is known of is left out', () => {
  const message = (id: string, metadata: StatsMessage['metadata']) => ({
    ...reply(metadata),
    id,
    content: '',
  });
  const usage = { totalTokens: 10 };
  const replies = listReplyUsage([
    message('a', { usage }),
    message('b', { cancelled: true }),
    message('c', { usage }),
  ]);
  assert.deepEqual(
    replies.map(({ id, position }) => [id, position]),
    [
      ['a', 1],
      ['c', 3],
    ]
  );
});

test('a reply that had memories is listed as one', () => {
  const answer = (id: string, metadata: StatsMessage['metadata'] & { hadMemories?: true }) => ({
    ...reply({ usage: { totalTokens: 10 }, ...metadata }),
    id,
    content: '',
  });
  const replies = listReplyUsage([answer('a', { hadMemories: true }), answer('b', {})]);
  assert.deepEqual(
    replies.map(({ hadMemories }) => hadMemories),
    [true, false]
  );
});

test('no reply passes for the most expensive while the price of another is unknown', () => {
  const answer = (id: string, metadata: StatsMessage['metadata'], rest = {}) => ({
    ...reply(metadata, rest),
    id,
    content: 'Yes.',
  });
  const paid = [answer('a', { cost: { usd: 0.1 } }), answer('b', { cost: { usd: 0.3 } })];
  const find = (other: ReturnType<typeof answer>) =>
    findMostExpensive(listReplyUsage([...paid, other]))?.id;
  assert.equal(find(answer('c', { usage: { totalTokens: 10 } })), undefined);
  assert.equal(find(answer('c', {}, { type: 'image_url' })), undefined);
  const requests = [{ actions: ['search' as const], cost: { usd: 0.01 } }];
  assert.equal(find(answer('c', { cancelled: true, requests })), undefined);
  // Only credits, and no price that the chat's total would miss.
  assert.equal(find(answer('c', { cancelled: true, firecrawlCredits: 1 })), 'b');
});

test('a reply asked for again counts until the next one is there', () => {
  const user = (id: string) => ({ id, role: 'user' as const });
  const answered = (id: string) => ({ id, role: 'assistant' as const });
  const before = {
    threadId: 'chat',
    messages: [user('1'), answered('a'), user('2'), answered('b')],
  };
  const hold = (messages: typeof before.messages, isReplying = true, threadId = 'chat') =>
    holdReplacedReplies({ threadId, messages, isReplying }, before).messages;
  const waiting = before.messages.slice(0, 3);
  assert.equal(hold(waiting), before.messages);
  // Done, though a queued prompt is running by now.
  const next = [...waiting, answered('c'), user('4')];
  assert.equal(hold(next), next);
  // Deleted from between others while a new reply is written.
  const without = before.messages.slice(2);
  assert.equal(hold(without), without);
  // Stopped, deleted, or simply another prompt.
  assert.equal(hold(waiting, false), waiting);
  const asked = [...before.messages, user('3')];
  assert.equal(hold(asked), asked);
  // Another chat never shows this one's.
  assert.equal(hold(waiting, true, 'other'), waiting);
  assert.equal(
    holdReplacedReplies({ threadId: 'chat', messages: waiting, isReplying: true }).messages,
    waiting
  );
});

test('sorted replies put equals newest first, and those without the figure last', () => {
  const answer = (id: string, usd: number | undefined, totalTokens?: number) => ({
    ...reply({
      usage: { totalTokens },
      ...(usd !== undefined && { cost: { usd } }),
      ...(totalTokens && { timing: { totalMs: 10_000 - totalTokens } }),
    }),
    id,
    content: '',
  });
  const replies = listReplyUsage([
    answer('a', 0.02, 300),
    answer('b', undefined, 100),
    answer('c', 0, 200),
    answer('d', 0.02),
  ]);
  const ids = (order: Parameters<typeof sortReplies>[1]) =>
    sortReplies(replies, order)
      .map(({ id }) => id)
      .join('');
  assert.equal(ids('newest'), 'dcba');
  // Free is a price, and an unknown one is not.
  assert.equal(ids('price'), 'dacb');
  assert.equal(ids('tokens'), 'acbd');
  assert.equal(ids('time'), 'bcad');
  assert.equal(replies[0].id, 'a');
});
