// Run with `pnpm test new-chat-session`.
import { setActiveWorkspaceAccount } from './storage';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore } from 'jotai';

import {
  getDefaultThread,
  newChatSessionEffect,
  removeThreadMessagesAtom,
  threadAtom,
  threadMessagesAtom,
  workspaceReadyAtom,
  type IMessage,
} from '@/store';
import { getRememberedNewChat } from './new-chat-session';
import { noteRemovedChats } from './tab-chats';

const session = new Map<string, string>();
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => void session.set(key, value),
    removeItem: (key: string) => void session.delete(key),
  },
});

beforeEach(() => session.clear());

const open = () => {
  setActiveWorkspaceAccount('me');
  const store = createStore();
  const thread = getDefaultThread();
  store.set(workspaceReadyAtom, true);
  store.set(threadAtom, thread);
  const stop = store.sub(newChatSessionEffect, () => undefined);
  return { store, id: thread.id, stop };
};
const settle = () => new Promise((resolve) => setTimeout(resolve));

test('an empty new chat is kept for a reload', async () => {
  const { id, stop } = open();
  await settle();
  assert.equal(getRememberedNewChat('me', id)?.id, id);
  stop();
});

// A first message of only a file gives the chat no name, so the name can't tell.
test('a removed chat is not kept as a new one once its messages are gone', async () => {
  const { store, id, stop } = open();
  const message = { id: 'm', role: 'user', type: 'text', content: '', metadata: {} };
  store.set(threadMessagesAtom, { [id]: [message as unknown as IMessage] });
  await settle();
  assert.equal(getRememberedNewChat('me', id), null);

  noteRemovedChats(new Set([id]));
  store.set(removeThreadMessagesAtom, id);
  await settle();
  assert.equal(getRememberedNewChat('me', id), null);
  stop();
});
