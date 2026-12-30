// Run with: pnpm test chat-usage
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai';

import { threadAtom, threadMessagesAtom, type IMessage } from '@/store';
import {
  chatUsageAtom,
  liveRepliesAtom,
  liveReplyAtom,
  settledUsageAtom,
  type LiveReply,
} from './chat-usage';

const CHAT = 'chat';
const live = (id: string): LiveReply => ({
  id: id as LiveReply['id'],
  read: () => ({
    model: 'claude',
    timing: { totalMs: 1 },
    firecrawlCredits: 0,
    written: '',
    thought: '',
  }),
});
const reply = (id: string, metadata: object = {}, rest: object = {}) =>
  ({
    id,
    role: 'assistant',
    type: 'text',
    content: 'Hi',
    metadata: { usage: { inputTokens: 100, outputTokens: 10 }, ...metadata },
    ...rest,
  }) as unknown as IMessage;

const setUp = () => {
  const store = createStore();
  store.set(threadAtom, { id: CHAT, settings: {}, metadata: {} } as never);
  // Read all along, as the pill does.
  store.sub(chatUsageAtom, () => undefined);
  const show = (...messages: IMessage[]) => store.set(threadMessagesAtom, { [CHAT]: messages });
  return { store, show };
};

test('a reply is live or counted, never both', () => {
  const { store, show } = setUp();
  show(reply('one'));
  store.set(liveRepliesAtom, { [CHAT]: live('two') });
  show(reply('one'), reply('two', { usage: undefined, requestState: 'streaming' }));
  assert.equal(store.get(liveReplyAtom)?.id, 'two');
  assert.equal(store.get(settledUsageAtom).replyCount, 1);
  assert.equal(store.get(chatUsageAtom).stats.totalTokens, 110);
  // Saved, a moment before the reply says that it is over.
  show(reply('one'), reply('two'));
  assert.equal(store.get(liveReplyAtom), undefined);
  assert.equal(store.get(chatUsageAtom).replyCount, 2);
});

test("another chat's live reply isn't this one's", () => {
  const { store } = setUp();
  store.set(liveRepliesAtom, { other: live('two') });
  assert.equal(store.get(liveReplyAtom), undefined);
});

test('a video counts once it is made', () => {
  const { store, show } = setUp();
  const video = (status: string) =>
    reply('clip', { usage: undefined }, { type: 'video_url', video_url: { status, cost: 0.4 } });
  show(video('generating'));
  assert.equal(store.get(chatUsageAtom).replyCount, 0);
  show(video('ready'));
  assert.equal(store.get(chatUsageAtom).replyCount, 1);
  assert.equal(store.get(chatUsageAtom).stats.cost?.usd, 0.4);
});
