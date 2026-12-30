// The pages beside the chats (Compare, a project) load an account by this hook. Here it runs with real
// effects and a stand-in for Clerk: the component draws nothing, so React needs only a few names of a
// page. Bundle as utils/save-status.test.ts.
import { resetStorage, setMessages, setThreads } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ClerkProvider } from '@clerk/react-router';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';

import {
  enqueuePersistence,
  getDefaultThread,
  messageSaveEffect,
  threadMessagesAtom,
  waitForPersistence,
  whenAllLoaded,
  workspaceReadyAtom,
  type IMessage,
} from '@/store';
import { getActiveWorkspaceAccount, getMessages, setActiveWorkspaceAccount } from '@/utils/storage';
import useCompareWorkspace from './useCompareWorkspace';

const listening = { addEventListener: () => {}, removeEventListener: () => {} };
const items = new Map<string, string>();
const storage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};
const document = { ...listening, nodeType: 9, nodeName: '#document', visibilityState: 'visible' };
const window = {
  ...listening,
  document,
  localStorage: storage,
  sessionStorage: storage,
  location: { pathname: '/compare', search: '', hash: '', href: 'http://localhost/compare' },
  history: { state: null },
  HTMLIFrameElement: class {},
};
Object.assign(globalThis, { window, document, localStorage: storage, sessionStorage: storage });

// An open channel would keep node running after the last test.
const { BroadcastChannel: Channel } = globalThis;
globalThis.BroadcastChannel = class extends Channel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref: () => void }).unref();
  }
};

/** Clerk as far as the app asks it who is here. */
const createClerk = () => {
  const listeners = new Set<(resources: object) => void>();
  let resources: object = {};
  const clerk = {
    loaded: false,
    status: 'loading',
    load: async () => {
      clerk.loaded = true;
      clerk.status = 'ready';
    },
    signIn: (userId: string | null) => {
      const user = userId && { id: userId };
      const session = user && {
        id: `session-${userId}`,
        status: 'active',
        user,
        lastActiveToken: { jwt: { claims: { sub: userId } } },
        factorVerificationAge: null,
      };
      resources = { client: {}, user, session, organization: null };
      Object.assign(clerk, resources, { __internal_lastEmittedResources: resources });
      listeners.forEach((listener) => listener(resources));
    },
    addListener: (listener: (resources: object) => void) => {
      listeners.add(listener);
      listener(resources);
      return () => listeners.delete(listener);
    },
    on: (_event: string, callback: (status: string) => void, options?: { notify?: boolean }) => {
      if (options?.notify) callback(clerk.status);
    },
    off: () => {},
    __internal_updateProps: () => {},
  };
  return clerk;
};

const container = { ...listening, nodeType: 1, tagName: 'DIV', ownerDocument: document };
const publishableKey = `pk_test_${btoa('test.clerk.accounts.dev$')}`;

let root: Root | undefined;
let page: ReturnType<typeof useCompareWorkspace> | undefined;
const Page = () => {
  page = useCompareWorkspace();
  return null;
};

const openPage = (clerk: ReturnType<typeof createClerk>) => {
  const store = createStore();
  store.sub(messageSaveEffect, () => {});
  root = createRoot(container as never);
  root.render(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ClerkProvider,
        { publishableKey, Clerk: clerk } as never,
        createElement(Provider, { store }, createElement(Page))
      )
    )
  );
  return store;
};

const until = async (isTrue: () => boolean, what: string) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    if (isTrue()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`Never came true: ${what}`);
};
const opened = async (accountId: string) => {
  await until(
    () => Boolean(page?.isReady) && getActiveWorkspaceAccount() === accountId,
    `${accountId} is open`
  );
  assert.ok(await whenAllLoaded());
  await waitForPersistence();
};

const message = (id: string) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content: `Words of ${id}`,
    metadata: { timestamp: 1 },
  }) as unknown as IMessage;

/** More chats than are loaded at once. */
const CHATS = 60;
const addChats = async (accountId: string) => {
  setActiveWorkspaceAccount(accountId);
  const chats = Array.from({ length: CHATS }, () => getDefaultThread());
  await setThreads(chats);
  await setMessages(Object.fromEntries(chats.map(({ id }) => [id, [message(`m-${id}`)]])));
  setActiveWorkspaceAccount(null);
};
const readAll = async (accountId: string) => {
  const open = getActiveWorkspaceAccount();
  setActiveWorkspaceAccount(accountId);
  const messages = await getMessages();
  setActiveWorkspaceAccount(open);
  return messages;
};

beforeEach(async () => {
  setActiveWorkspaceAccount(null);
  await resetStorage();
});
afterEach(async () => {
  root?.unmount();
  root = undefined;
  page = undefined;
  await waitForPersistence();
});

test('an account that is left and comes back keeps its messages, however early a save is', async () => {
  await addChats('ann');
  await addChats('ben');
  const before = { ann: await readAll('ann'), ben: await readAll('ben') };
  assert.equal(Object.keys(before.ann).length, CHATS);

  const clerk = createClerk();
  clerk.signIn('ann');
  const store = openPage(clerk);
  await opened('ann');

  // Anything stored as the page opens has the messages saved first, before the chats are loaded.
  let earlySaves = 0;
  store.sub(workspaceReadyAtom, () => {
    if (!store.get(workspaceReadyAtom)) return;
    if (!Object.keys(store.get(threadMessagesAtom)).length) earlySaves += 1;
    void enqueuePersistence(async () => undefined);
  });
  for (const accountId of ['ben', 'ann', 'ben', 'ann']) {
    clerk.signIn(accountId);
    await opened(accountId);
    assert.deepEqual(await readAll('ann'), before.ann, `ann's, with ${accountId} open`);
    assert.deepEqual(await readAll('ben'), before.ben, `ben's, with ${accountId} open`);
    assert.deepEqual(
      Object.keys(store.get(threadMessagesAtom)).sort(),
      Object.keys(before[accountId as 'ann' | 'ben']).sort()
    );
  }
  assert.equal(earlySaves, 4);
});

test('signing out and in again keeps the messages', async () => {
  await addChats('ann');
  const before = await readAll('ann');
  const clerk = createClerk();
  clerk.signIn('ann');
  const store = openPage(clerk);
  await opened('ann');
  store.sub(workspaceReadyAtom, () => {
    if (store.get(workspaceReadyAtom)) void enqueuePersistence(async () => undefined);
  });

  clerk.signIn(null);
  await until(() => Boolean(page?.isReady) && page?.accountId !== 'ann', 'signed out');
  // The page may have added the example chats by now, and nothing of ann's is among them.
  const open = Object.keys(store.get(threadMessagesAtom));
  assert.deepEqual(
    open.filter((id) => id in before),
    []
  );
  clerk.signIn('ann');
  await opened('ann');
  assert.deepEqual(await readAll('ann'), before);
});
