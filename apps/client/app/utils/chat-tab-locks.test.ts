// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner
// (see chat-queue.test.ts for the command).
import { changeReads, setThreads, setMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai';

import {
  chatsBusyElsewhereAtom,
  activeChatJobAtom,
  getDefaultThread,
  giveUpChatAtom,
  hydrateThreadMessagesAtom,
  incognitoThreadsAtom,
  interruptPendingRequests,
  loadChatAtom,
  messageSaveEffect,
  queuedChatJobsAtom,
  reloadChatFromStorageAtom,
  removeThreadMessageAtom,
  threadMessagesAtom,
  waitForPersistence,
  workspaceReadyAtom,
  type ChatJob,
  type IMessage,
  type ThreadId,
} from '@/store';
import { getMessages, setActiveWorkspaceAccount } from '@/utils/lforage';

const thread = getDefaultThread();
const message = (
  id: string,
  role: IMessage['role'],
  requestState?: IMessage['metadata']['requestState']
) =>
  ({
    id,
    role,
    type: 'text',
    content: id,
    metadata: { model: thread.settings.model, profile: null, timestamp: 1, requestState },
  }) as unknown as IMessage;

test('old runs of interrupted prompts become not sent after the first', () => {
  const stored = {
    [thread.id]: [
      message('a', 'user', 'interrupted'),
      message('b', 'user', 'interrupted'),
      message('c', 'user', 'interrupted'),
      message('d', 'user'),
      message('d1', 'assistant'),
      message('e', 'user', 'interrupted'),
      message('e1', 'assistant', 'interrupted'),
      message('f', 'user', 'queued'),
    ],
  } as Record<ThreadId, IMessage[]>;
  assert.deepEqual(
    interruptPendingRequests(stored)[thread.id].map(({ id, metadata }) => [
      id,
      metadata.requestState,
    ]),
    [
      ['a', 'interrupted'],
      ['b', 'unsent'],
      ['c', 'unsent'],
      ['d', undefined],
      ['d1', undefined],
      ['e', 'interrupted'],
      ['e1', 'interrupted'],
      ['f', 'unsent'],
    ]
  );
});

test('a chat another tab finished loads again, and can be changed here after', async () => {
  setActiveWorkspaceAccount('account');
  await setThreads([thread]);
  // The other tab answered one prompt and closed with the next still waiting.
  await setMessages({
    [thread.id]: [message('a', 'user'), message('a1', 'assistant'), message('b', 'user', 'queued')],
  });
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  store.set(threadMessagesAtom, { [thread.id]: [message('a', 'user', 'unsent')] });
  store.set(chatsBusyElsewhereAtom, { [thread.id]: true });

  // Meanwhile, nothing here changes it.
  assert.equal(store.set(removeThreadMessageAtom, { threadId: thread.id, id: 'a' }), undefined);

  await store.set(reloadChatFromStorageAtom, thread.id);
  assert.deepEqual(
    store.get(threadMessagesAtom)[thread.id].map(({ id, metadata }) => [id, metadata.requestState]),
    [
      ['a', undefined],
      ['a1', undefined],
      ['b', 'unsent'],
    ]
  );
  assert.deepEqual(store.get(chatsBusyElsewhereAtom), {});
  assert.ok(store.set(removeThreadMessageAtom, { threadId: thread.id, id: 'b' }));
});

test('a chat another tab made is read when it is asked for, an incognito one never', async () => {
  setActiveWorkspaceAccount('made');
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  await setMessages({ [thread.id]: [message('a', 'user')] });
  const shown = await store.set(loadChatAtom, thread.id);
  assert.deepEqual(
    shown.map(({ id }) => `${id}`),
    ['a']
  );
  assert.equal(store.get(threadMessagesAtom)[thread.id], shown);

  const incognito = getDefaultThread();
  incognito.metadata.incognito = true;
  store.set(incognitoThreadsAtom, [incognito]);
  let reads = 0;
  changeReads('messages', (row) => ((reads += 1), row));
  await setMessages({
    [thread.id]: [message('a', 'user')],
    [incognito.id]: [message('b', 'user')],
  });
  reads = 0;
  assert.deepEqual(await store.set(loadChatAtom, incognito.id), []);
  assert.equal(reads, 0);
  changeReads('messages', null);
});

test('deleting the last message shown leaves one that another tab added', async () => {
  setActiveWorkspaceAccount('last');
  await setMessages({ [thread.id]: [message('a', 'user')] });
  const store = createStore();
  store.set(hydrateThreadMessagesAtom, await getMessages());
  store.set(workspaceReadyAtom, true);
  const stopSaving = store.sub(messageSaveEffect, () => {});
  await setMessages({ [thread.id]: [message('a', 'user'), message('b', 'user')] });
  store.set(removeThreadMessageAtom, { threadId: thread.id, id: 'a' });
  await waitForPersistence();
  stopSaving();
  assert.deepEqual(
    (await getMessages())[thread.id].map(({ id }) => `${id}`),
    ['b']
  );
});

test("a save writes only the chats changed here, keeping other tabs' chats", async () => {
  setActiveWorkspaceAccount('saves');
  await setMessages({
    kept: [message('k', 'user')],
    changed: [message('c', 'user')],
    removed: [message('r', 'user')],
  });
  const store = createStore();
  store.set(hydrateThreadMessagesAtom, (await getMessages()) || {});
  store.set(workspaceReadyAtom, true);
  const stopSaving = store.sub(messageSaveEffect, () => {});

  // Another tab saves a chat this one never loaded, and changes one this one leaves alone.
  await setMessages({
    ...((await getMessages()) || {}),
    kept: [message('k', 'user'), message('k1', 'assistant')],
    otherTab: [message('o', 'user')],
  });
  const { removed: _removed, ...rest } = store.get(threadMessagesAtom);
  store.set(threadMessagesAtom, {
    ...rest,
    changed: [message('c', 'user'), message('c1', 'assistant')],
  });
  await waitForPersistence();
  stopSaving();

  const stored = (await getMessages()) || {};
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(stored)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, messages]) => [id, messages.map((each) => each.id)])
    ),
    { changed: ['c', 'c1'], kept: ['k', 'k1'], otherTab: ['o'] }
  );
});

test('prompts given up to another tab come back as not sent if its copy lacks them', async () => {
  setActiveWorkspaceAccount('account');
  await setThreads([thread]);
  const job = (id: string) =>
    ({
      id,
      accountId: 'account',
      threadId: thread.id,
      userMessageId: id,
      assistantMessageId: `${id}1`,
      thread,
    }) as unknown as ChatJob;
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  // Sent here the same moment the other tab sent: one replying, one waiting behind it.
  store.set(threadMessagesAtom, {
    [thread.id]: [
      message('a', 'user'),
      message('a1', 'assistant'),
      message('x', 'user', 'streaming'),
      message('x1', 'assistant', 'streaming'),
      message('y', 'user', 'queued'),
    ],
  });
  store.set(activeChatJobAtom, job('x'));
  store.set(queuedChatJobsAtom, [job('y')]);

  assert.equal(store.set(giveUpChatAtom, thread.id), true);
  assert.deepEqual(store.get(queuedChatJobsAtom), []);

  // The other tab's copy, saved over this one's, never had them.
  await setMessages({
    [thread.id]: [
      message('a', 'user'),
      message('a1', 'assistant'),
      message('b', 'user'),
      message('b1', 'assistant'),
    ],
  });
  store.set(chatsBusyElsewhereAtom, { [thread.id]: true });
  await store.set(reloadChatFromStorageAtom, thread.id);
  assert.deepEqual(
    store.get(threadMessagesAtom)[thread.id].map(({ id, metadata }) => [id, metadata.requestState]),
    [
      ['a', undefined],
      ['a1', undefined],
      ['b', undefined],
      ['b1', undefined],
      ['x', 'unsent'],
      ['y', 'unsent'],
    ]
  );

  // The other tab sends again later, saving its copy without them: they still stay here.
  await setMessages({
    [thread.id]: [
      message('a', 'user'),
      message('a1', 'assistant'),
      message('b', 'user'),
      message('b1', 'assistant'),
      message('c', 'user'),
    ],
  });
  store.set(chatsBusyElsewhereAtom, { [thread.id]: true });
  await store.set(reloadChatFromStorageAtom, thread.id);
  assert.deepEqual(
    store.get(threadMessagesAtom)[thread.id].map(({ id }) => id),
    ['a', 'a1', 'b', 'b1', 'c', 'x', 'y']
  );
});
