// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner:
//   esbuild apps/client/app/utils/queued-prompts-session.test.ts --bundle --platform=node \
//     --format=esm --tsconfig=apps/client/tsconfig.json '--external:node:*' \
//     --alias:localforage=./apps/client/app/utils/localforage.test-stub.ts \
//     --outfile=/tmp/queued-prompts-session.test.mjs
//   node --test /tmp/queued-prompts-session.test.mjs
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';

import {
  defaultConfig,
  dequeueNextChatJobAtom,
  getDefaultThread,
  interruptPendingRequests,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  restoreChatQueueAtom,
  enqueueChatJobAtom,
  chatQueueRestoredAtom,
  activeChatJobAtom,
  resumeChatQueueAtom,
  type ChatJob,
  type IMessage,
  type ThreadId,
} from '@/store';
import {
  readQueuedPrompts,
  restoreQueuedMessages,
  saveQueuedPrompts,
} from '@/utils/queued-prompts-session';

/** sessionStorage with a size limit, like a browser tab's. */
const storage = new Map<string, string>();
let quota = Infinity;
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > quota) throw new DOMException('Full', 'QuotaExceededError');
      storage.set(key, value);
    },
    removeItem: (key: string) => storage.delete(key),
  },
});
beforeEach(() => {
  storage.clear();
  quota = Infinity;
});

const thread = getDefaultThread();
const picture = {
  id: 'picture',
  name: 'cat.png',
  mediaType: 'image/png',
  size: 5000,
  dataUrl: `data:image/png;base64,${'A'.repeat(5000)}`,
};

const job = (id: string, extra: Partial<ChatJob> = {}) =>
  ({
    id,
    accountId: 'account',
    threadId: thread.id,
    prompt: `prompt ${id}`,
    imageAttachments: [],
    userMessageId: id,
    assistantMessageId: `${id}-reply`,
    thread,
    messages: [{ id: 'history' }],
    config: defaultConfig,
    createdAt: 1,
    ...extra,
  }) as unknown as ChatJob;

const message = (id: string, role: IMessage['role'], requestState?: string, extra = {}) =>
  ({
    id,
    role,
    type: 'text',
    content: id,
    metadata: {
      model: thread.settings.model,
      profile: null,
      timestamp: 1,
      requestId: id,
      requestState,
    },
    ...extra,
  }) as unknown as IMessage;

test('waiting prompts come back on hold after a reload, in order, history left to the start', () => {
  saveQueuedPrompts('account', [job('b'), job('c')]);
  const stored = {
    [thread.id]: [
      message('a', 'user', 'streaming'),
      message('a-reply', 'assistant', 'streaming'),
      message('b', 'user', 'queued'),
      // "c" was queued after the last message save.
    ],
  } as Record<ThreadId, IMessage[]>;

  const restored = restoreQueuedMessages(
    interruptPendingRequests(stored),
    readQueuedPrompts('account')
  );
  assert.deepEqual(
    restored.messages[thread.id].map(({ id, metadata }) => [id, metadata.requestState]),
    [
      ['a', 'interrupted'],
      ['a-reply', 'interrupted'],
      ['b', 'queued'],
      ['c', 'queued'],
    ]
  );
  assert.deepEqual(
    restored.jobs.map(({ id, messages }) => [id, messages.length]),
    [
      ['b', 0],
      ['c', 0],
    ]
  );

  const store = createStore();
  store.set(restoreChatQueueAtom, restored.jobs);
  assert.equal(store.get(pausedChatQueuesAtom)[thread.id], 'reloaded');
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobAtom), null, 'nothing goes out unasked');

  store.set(resumeChatQueueAtom, thread.id);
  store.set(dequeueNextChatJobAtom);
  assert.equal(store.get(activeChatJobAtom)?.id, 'b');
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id),
    ['c']
  );
});

test('another account, an empty queue or unreadable storage restore nothing', () => {
  saveQueuedPrompts('account', [job('b')]);
  assert.equal(readQueuedPrompts('someone-else').length, 0);
  saveQueuedPrompts('account', []);
  assert.equal(readQueuedPrompts('account').length, 0);
  storage.set('polychat-queued-prompts', '{not json');
  assert.equal(readQueuedPrompts('account').length, 0);
});

test('attachments too big for the tab are taken from the saved message, or reported missing', () => {
  quota = 3000;
  saveQueuedPrompts('account', [
    job('b', { imageAttachments: [picture] } as Partial<ChatJob>),
    job('c', { imageAttachments: [picture] } as Partial<ChatJob>),
  ]);
  const saved = readQueuedPrompts('account');
  assert.deepEqual(
    saved.map(({ imageAttachments, attachmentsLeftOut }) => [
      imageAttachments.length,
      attachmentsLeftOut,
    ]),
    [
      [0, true],
      [0, true],
    ]
  );

  const restored = restoreQueuedMessages(
    { [thread.id]: [message('b', 'user', 'interrupted', { imageAttachments: [picture] })] } as Record<
      ThreadId,
      IMessage[]
    >,
    saved
  );
  assert.equal(restored.jobs[0].imageAttachments.length, 1);
  assert.equal(restored.jobs[1].imageAttachments.length, 0);
  assert.equal(restored.missingAttachments, true);
});

test('restoring again adds nothing and leaves other chats running', () => {
  const store = createStore();
  const other = getDefaultThread();
  store.set(restoreChatQueueAtom, [job('b')]);
  store.set(resumeChatQueueAtom, thread.id);
  store.set(enqueueChatJobAtom, { ...job('x'), threadId: other.id } as ChatJob);

  // The loader runs again on a chat switch, with the live queue by then saved.
  store.set(restoreChatQueueAtom, [job('b'), { ...job('x'), threadId: other.id } as ChatJob]);
  assert.equal(store.get(chatQueueRestoredAtom), true);
  assert.deepEqual(
    store.get(queuedChatJobsAtom).map(({ id }) => id),
    ['b', 'x']
  );
  assert.deepEqual(store.get(pausedChatQueuesAtom), {});
});

test('a saved prompt that went out after the last save is not brought back', () => {
  const restored = restoreQueuedMessages(
    { [thread.id]: [message('b', 'user'), message('b-reply', 'assistant')] } as Record<
      ThreadId,
      IMessage[]
    >,
    [job('b')]
  );
  assert.equal(restored.jobs.length, 0);
  assert.equal(restored.messages[thread.id][0].metadata.requestState, undefined);
});
