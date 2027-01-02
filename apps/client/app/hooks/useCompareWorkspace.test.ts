// The pages beside the chats (Compare, a project) load an account by this hook. Here it runs with real
// effects and a stand-in for Clerk: the component draws nothing, so React needs only a few names of a
// page. Bundle as utils/save-status.test.ts.
import { changeReads, resetStorage, setMessages, setThreads } from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ClerkProvider } from '@clerk/react-router';
import Dexie from 'dexie';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';

import {
  configAtom,
  configSaveEffect,
  defaultConfig,
  enqueuePersistence,
  getDefaultThread,
  messageSaveEffect,
  threadMessagesAtom,
  waitForPersistence,
  whenAllLoaded,
  workspaceReadyAtom,
  type IMessage,
} from '@/store';
import { announceMemories, memoriesAtom, memoriesSyncEffect } from '@/store/memories';
import { db } from '@/utils/db';
import {
  getActiveWorkspaceAccount,
  getConfig,
  getMessages,
  setActiveWorkspaceAccount,
  setConfig,
} from '@/utils/storage';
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
  store.sub(configSaveEffect, () => {});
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

const gate = () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait, release };
};

/** Keeps a load from ending, as slow storage does. */
const holdLoad = () => {
  const { wait, release } = gate();
  const held = db.transaction('rw', db.assistants, () => Dexie.waitFor(wait));
  return async () => {
    release();
    await held;
  };
};

test('a setting changed while an account loads stays, with the rest as stored', async () => {
  const stored = {
    ann: { ...defaultConfig, language: 'hi' as const, readAloudSpeed: 1.5 },
    ben: { ...defaultConfig, language: 'de' as const, usesMemories: false },
  };
  for (const accountId of ['ann', 'ben'] as const) {
    setActiveWorkspaceAccount(accountId);
    await setConfig(stored[accountId]);
  }
  setActiveWorkspaceAccount(null);

  const clerk = createClerk();
  clerk.signIn('ann');
  let release = holdLoad();
  const store = openPage(clerk);
  await until(() => getActiveWorkspaceAccount() === 'ann', 'ann is loading');
  store.set(configAtom, (config) => ({ ...config, language: 'fr' }));
  assert.equal(store.get(workspaceReadyAtom), false);
  await release();
  await opened('ann');
  assert.deepEqual(store.get(configAtom), { ...stored.ann, language: 'fr' });
  assert.deepEqual(await getConfig(), { ...stored.ann, language: 'fr' });

  // What was changed for one account is no change to the next one's.
  release = holdLoad();
  clerk.signIn('ben');
  // As early as can be: the page starts this load twice.
  for (const end = Date.now() + 10_000; getActiveWorkspaceAccount() !== 'ben';) {
    assert.ok(Date.now() < end, 'ben is loading');
    await new Promise((resolve) => setImmediate(resolve));
  }
  store.set(configAtom, (config) => ({ ...config, readAloudPitch: 0.5 }));
  assert.equal(store.get(workspaceReadyAtom), false);
  await release();
  await opened('ben');
  assert.deepEqual(store.get(configAtom), { ...stored.ben, readAloudPitch: 0.5 });
  assert.deepEqual(await getConfig(), { ...stored.ben, readAloudPitch: 0.5 });
});

test('settings another tab stores while an account loads are not put back', async () => {
  const stored = {
    ...defaultConfig,
    language: 'fr' as const,
    sharesMemoriesWithFreeModels: true,
  };
  setActiveWorkspaceAccount('ann');
  await setConfig(stored);
  setActiveWorkspaceAccount(null);
  let reads = 0;
  changeReads('settings', (row) => {
    reads += 1;
    return row;
  });
  const clerk = createClerk();
  clerk.signIn('ann');
  const release = holdLoad();
  const store = openPage(clerk);
  await until(() => reads > 0, 'the settings are read');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const theirs = { ...stored, language: 'de' as const, sharesMemoriesWithFreeModels: false };
  await setConfig(theirs);
  store.set(configAtom, (config) => ({ ...config, readAloudPitch: 0.5 }));
  await release();
  await opened('ann');
  assert.equal(store.get(configAtom).language, 'fr');
  assert.deepEqual(await getConfig(), { ...theirs, readAloudPitch: 0.5 });
});

test('a setting changed after a load failed stays when it is tried again', async () => {
  const stored = { ...defaultConfig, language: 'hi' as const, readAloudSpeed: 1.5 };
  setActiveWorkspaceAccount('ann');
  await setConfig(stored);
  await setThreads([getDefaultThread()]);
  setActiveWorkspaceAccount(null);
  changeReads('chats', () => {
    throw new Error('unreadable');
  });
  const clerk = createClerk();
  clerk.signIn('ann');
  const store = openPage(clerk);
  await until(() => Boolean(page?.error), 'the load failed');
  store.set(configAtom, (config) => ({ ...config, language: 'fr' }));
  changeReads('chats', null);
  page!.retry();
  await opened('ann');
  assert.deepEqual(store.get(configAtom), { ...stored, language: 'fr' });
});

test('a memory switch changed in another tab never takes settings to the next account', async () => {
  const ann = { ...defaultConfig, language: 'hi' as const, customInstructions: 'Of ann' };
  const ben = { ...defaultConfig, language: 'de' as const };
  setActiveWorkspaceAccount('ann');
  await setConfig(ann);
  setActiveWorkspaceAccount('ben');
  await setConfig(ben);
  setActiveWorkspaceAccount(null);
  const clerk = createClerk();
  clerk.signIn('ann');
  const store = openPage(clerk);
  store.sub(memoriesSyncEffect, () => {});
  await opened('ann');
  await until(() => Array.isArray(store.get(memoriesAtom)), 'the memories are read');

  // The switches are read in turn with the saves: one before them, and one after.
  await setConfig({ ...ann, sharesMemoriesWithFreeModels: true });
  const before = gate();
  const after = gate();
  void enqueuePersistence(() => before.wait);
  const memories = store.get(memoriesAtom);
  announceMemories('ann');
  await until(() => store.get(memoriesAtom) !== memories, 'this tab heard the other one');
  let areSwitchesRead = false;
  void enqueuePersistence(() => {
    areSwitchesRead = true;
    return after.wait;
  });
  clerk.signIn('ben');
  await until(() => !store.get(workspaceReadyAtom), 'ann is left');
  before.release();
  await until(() => areSwitchesRead, 'the switches are read');
  assert.equal(getActiveWorkspaceAccount(), 'ann');
  after.release();
  await opened('ben');
  assert.deepEqual(store.get(configAtom), ben);
  assert.deepEqual(await getConfig(), ben);
});
