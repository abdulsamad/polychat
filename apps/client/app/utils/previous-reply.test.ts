// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai';

import {
  activeChatJobAtom,
  cancelQueuedChatJobAtom,
  getDefaultThread,
  getSettingsForModel,
  previousRepliesAtom,
  queuedChatJobsAtom,
  removeThreadMessagesByIdAtom,
  showPreviousReplyAtom,
  threadAtom,
  threadMessagesAtom,
  threadPreviousReplyAtom,
  type ChatJob,
  type IMessage,
} from '@/store';
import { canToggleIncognitoAtom } from '@/hooks/useThreadForks';
import { canModelReadFiles } from '@/utils/message-actions';
import { keepReplacedReply, toReplySettings } from '@/utils/previous-reply';
import type { ModelOption } from '@/hooks/useByokModelAvailability';

const prompt = (id: string) =>
  ({ id, role: 'user', type: 'text', content: id, metadata: {} }) as IMessage;
const reply = (id: string, metadata = {}, content = id) =>
  ({ id, role: 'assistant', type: 'text', content, metadata }) as IMessage;
const ids = (messages: readonly IMessage[] | undefined) => messages?.map(({ id }) => id);

/** A chat whose last answer, q2 and a2, was asked for again as q3 with another model. */
const regenerated = (newReply: IMessage[] = [reply('a3')]) => {
  const store = createStore();
  const thread = getDefaultThread();
  const before = thread.settings;
  const after = getSettingsForModel(before, 'other-model');
  store.set(threadAtom, { ...thread, settings: after });
  store.set(threadMessagesAtom, {
    [thread.id]: [prompt('q1'), reply('a1'), prompt('q3'), ...newReply],
  });
  store.set(previousRepliesAtom, {
    [thread.id]: keepReplacedReply(
      undefined,
      [prompt('q2'), reply('a2')],
      toReplySettings(before),
      prompt('q3').id,
      toReplySettings(after)
    ),
  });
  const shown = () => ids(store.get(threadMessagesAtom)[thread.id]);
  const model = () => store.get(threadAtom)?.settings.model;
  return { store, thread, before, after, shown, model };
};

test('swaps the two versions, and their models, back and forth', () => {
  const { store, before, shown, model } = regenerated();
  assert.equal(store.get(threadPreviousReplyAtom)?.isNewer, false);
  assert.equal(store.set(showPreviousReplyAtom), true);
  assert.deepEqual(shown(), ['q1', 'a1', 'q2', 'a2']);
  assert.equal(model(), before.model);
  assert.equal(store.get(threadPreviousReplyAtom)?.isNewer, true);
  store.set(showPreviousReplyAtom);
  assert.deepEqual(shown(), ['q1', 'a1', 'q3', 'a3']);
  assert.equal(model(), 'other-model');
  assert.equal(store.get(threadPreviousReplyAtom)?.isNewer, false);
});

test('a fork swapped back to its copied reply is not untouched: it holds a newer one', () => {
  const { store, thread } = regenerated();
  const fork = { rootId: 'r', parentId: 'r', sourceId: 'r', messageId: 'a2', depth: 1 };
  store.set(threadAtom, { ...thread, metadata: { ...thread.metadata, fork } });
  store.set(showPreviousReplyAtom);
  assert.equal(store.get(canToggleIncognitoAtom), false);
});

test('a model picked since stays', () => {
  const { store, after, thread, model } = regenerated();
  store.set(threadAtom, { ...thread, settings: getSettingsForModel(after, 'third-model') });
  store.set(showPreviousReplyAtom);
  assert.equal(model(), 'third-model');
});

test('a regeneration stopped before any output gives the old reply back for good', () => {
  const { store, shown } = regenerated([]);
  store.set(showPreviousReplyAtom);
  assert.deepEqual(shown(), ['q1', 'a1', 'q2', 'a2']);
  assert.equal(store.get(threadPreviousReplyAtom), undefined);
});

test('offered only while nothing runs and nothing was asked since', () => {
  const { store, thread } = regenerated();
  store.set(activeChatJobAtom, { id: 'q3', threadId: thread.id } as unknown as ChatJob);
  assert.equal(store.get(threadPreviousReplyAtom), undefined);
  assert.equal(store.set(showPreviousReplyAtom), false);
  store.set(activeChatJobAtom, null);
  store.set(threadMessagesAtom, (all) => ({
    [thread.id]: [...all[thread.id], prompt('q4')],
  }));
  assert.equal(store.get(threadPreviousReplyAtom), undefined);
});

test('cancelling a regeneration that waits puts everything back, before later prompts', () => {
  const { store, thread, before, after, shown, model } = regenerated([]);
  const previous = keepReplacedReply(
    undefined,
    [prompt('q0'), reply('a0')],
    toReplySettings(after),
    prompt('q2').id,
    toReplySettings(before)
  );
  store.set(queuedChatJobsAtom, [
    {
      id: 'q3',
      threadId: thread.id,
      userMessageId: 'q3',
      assistantMessageId: 'a3',
      thread: { ...thread, settings: after },
      replaces: {
        messages: [prompt('q2'), reply('partial', { cancelled: true })],
        settings: toReplySettings(before),
        previous,
      },
    } as unknown as ChatJob,
  ]);
  store.set(threadMessagesAtom, (all) => ({ [thread.id]: [...all[thread.id], prompt('q4')] }));
  store.set(cancelQueuedChatJobAtom, prompt('q3').id);
  assert.deepEqual(shown(), ['q1', 'a1', 'q2', 'partial', 'q4']);
  assert.equal(model(), before.model);
  assert.equal(store.get(previousRepliesAtom)[thread.id], previous);
});

test('deleting messages forgets the other version', () => {
  const { store, thread } = regenerated();
  store.set(removeThreadMessagesByIdAtom, { threadId: thread.id, ids: ['a3'] });
  assert.equal(store.get(threadPreviousReplyAtom), undefined);
});

test('retrying a reply that failed or stopped keeps the good one, not the broken one', () => {
  const { store, thread, after } = regenerated();
  const kept = store.get(previousRepliesAtom)[thread.id];
  const settings = toReplySettings(after);
  const retry = (replaced: IMessage[]) =>
    ids(keepReplacedReply(kept, replaced, settings, prompt('q4').id, settings)?.messages);
  assert.deepEqual(retry([prompt('q3')]), ['q2', 'a2']);
  assert.deepEqual(retry([prompt('q3'), reply('a3', { cancelled: true })]), ['q2', 'a2']);
  assert.deepEqual(retry([prompt('q3'), reply('a3', { requestState: 'failed' })]), ['q2', 'a2']);
  assert.deepEqual(retry([prompt('q3'), reply('a3')]), ['q3', 'a3']);
  // An answer with nothing in it is not worth going back to.
  assert.equal(
    keepReplacedReply(
      undefined,
      [prompt('a'), reply('b', {}, ' ')],
      settings,
      prompt('c').id,
      settings
    ),
    undefined
  );
});

test('a model is offered only when it can read every file', () => {
  const vision = { type: 'text', supportsVision: true } as ModelOption;
  const image = { mediaType: 'image/png' };
  const pdf = { mediaType: 'application/pdf' };
  assert.equal(canModelReadFiles(vision, []), true);
  assert.equal(canModelReadFiles(vision, [image]), true);
  assert.equal(canModelReadFiles(vision, [image, pdf]), false);
  assert.equal(canModelReadFiles({ type: 'image' } as ModelOption, [image]), false);
  assert.equal(canModelReadFiles(undefined, [image]), false);
});
