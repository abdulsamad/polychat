// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner
// (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai';

import {
  defaultConfig,
  enqueueChatJobAtom,
  getDefaultThread,
  hydrateThreadMessagesAtom,
  queuedChatJobsAtom,
  retryRunAtom,
  threadAtom,
  type ChatJob,
  type IMessage,
} from '@/store';
import { putBackDraft } from '@/utils/editor-html';
import { isTurnTaken, takeTurn } from '@/utils/take-turn';

const settle = () => new Promise(setImmediate);

test('sends of one chat wait for each other, and those of another do not', async () => {
  const log: string[] = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  const first = takeTurn('a', async () => {
    await gate;
    log.push('first');
  });
  const second = takeTurn('a', async () => log.push('second'));
  await takeTurn('b', async () => log.push('other chat'));
  assert.deepEqual(log, ['other chat']);
  assert.ok(isTurnTaken('a') && !isTurnTaken('b'));
  open();
  await Promise.all([first, second]);
  assert.deepEqual(log, ['other chat', 'first', 'second']);
  assert.equal(isTurnTaken('a'), false);
});

test('a send alone starts at once, and one that fails holds up nothing', async () => {
  let hasStarted = false;
  const failing = takeTurn('a', async () => {
    hasStarted = true;
    await settle();
    throw new Error('No');
  });
  assert.ok(hasStarted);
  const next = takeTurn('a', async () => 'sent');
  await assert.rejects(failing, /No/);
  assert.equal(await next, 'sent');
  assert.equal(isTurnTaken('a'), false);
});

test('a prompt never sent goes once when Send and Enter are both pressed during the check', async () => {
  const store = createStore();
  const thread = getDefaultThread();
  const unsent = {
    id: 'first',
    role: 'user',
    type: 'text',
    content: 'First',
    metadata: { model: 'm', profile: null, timestamp: 1, requestState: 'unsent' },
  } as unknown as IMessage;
  store.set(threadAtom, thread);
  store.set(hydrateThreadMessagesAtom, { [thread.id]: [unsent] });

  const enqueue = (prompt: string, userMessageId: string) =>
    store.set(enqueueChatJobAtom, {
      id: crypto.randomUUID(),
      accountId: 'account',
      threadId: thread.id,
      prompt,
      imageAttachments: [],
      userMessageId,
      assistantMessageId: crypto.randomUUID(),
      thread,
      messages: [],
      config: defaultConfig,
      createdAt: 1,
    } as unknown as ChatJob);
  // As the hook does: what is left to send is read once the files were looked at.
  const press = (newPrompt?: string) =>
    takeTurn(thread.id, async () => {
      await settle();
      store.get(retryRunAtom).unsentRun.forEach(({ id, content }) => enqueue(content, id));
      if (newPrompt) enqueue(newPrompt, 'next');
    });
  assert.equal(store.get(retryRunAtom).unsentRun.length, 1);
  await Promise.all([press(), press('Next')]);
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ prompt }) => prompt),
    ['First', 'Next']
  );
});

test('a message that comes back stands before what was typed since', () => {
  assert.equal(putBackDraft('<p>Sent</p>', ''), '<p>Sent</p>');
  assert.equal(putBackDraft('<p>Sent</p>', '<p></p>'), '<p>Sent</p>');
  assert.equal(putBackDraft('<p>Sent</p>', '<p>More</p>'), '<p>Sent</p><p></p><p>More</p>');
  // Only files were sent.
  assert.equal(putBackDraft('', '<p>More</p>'), '<p>More</p>');
});
