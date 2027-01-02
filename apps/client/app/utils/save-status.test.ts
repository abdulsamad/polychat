// Bundle with esbuild, then run node's test runner
// (see chat-queue.test.ts for the command).
import {
  changeReads,
  setThreads,
  setMessages,
  updateMessages,
  failWrites,
  openOtherTab,
  resetStorage,
  slowWrites,
} from './storage.test-helper';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createStore } from 'jotai';

import {
  activeChatJobsAtom,
  chatSearchAtom,
  chatsBusyElsewhereAtom,
  chatTabLocksEffect,
  clearThreadMessagesAtom,
  configAtom,
  configSaveEffect,
  defaultConfig,
  enqueueChatJobAtom,
  enqueuePersistence,
  getDefaultThread,
  giveUpChatAtom,
  hydrateThreadMessagesAtom,
  MESSAGE_PERSIST_DELAY_MS,
  loadOtherChatsAtom,
  messageSaveEffect,
  reloadChatFromStorageAtom,
  removeThreadMessagesAtom,
  retryUnsaved,
  saveChatMetadata,
  threadAtom,
  threadMessagesAtom,
  threadSaveEffect,
  updateThreadSettingsAtom,
  waitForPersistence,
  waitForQueuedWrites,
  withUnsavedChats,
  withUnsavedConfig,
  workspaceReadyAtom,
  type ChatJob,
  type IMessage,
  type IThread,
} from '@/store';
import type { enabledModelsType } from 'utils';
import {
  getConfig,
  getMessages,
  getThreads,
  removeChats,
  setActiveWorkspaceAccount,
  setConfig,
  updateThreads,
} from '@/utils/storage';
import { db } from './db';
import { describeFailedSaves, getFailedSaves, onFailedSavesChange } from './save-status';

const message = (id: string) =>
  ({ id, role: 'user', type: 'text', content: id, metadata: {} }) as unknown as IMessage;
const named = (name: string, metadata: Partial<IThread<enabledModelsType>['metadata']> = {}) => {
  const thread = getDefaultThread();
  return { ...thread, metadata: { ...thread.metadata, name, ...metadata } };
};
const quota = () => new DOMException('Full', 'QuotaExceededError');
const names = async () => ((await getThreads()) || []).map(({ metadata }) => metadata.name);

// An open channel would keep node running after the last test.
const { BroadcastChannel: Channel } = globalThis;
globalThis.BroadcastChannel = class extends Channel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref: () => void }).unref();
  }
};

/** Fails every write, or those of one kind, until `work`. */
const fail = (error: () => Error, kind?: 'chats' | 'messages' | 'settings') => {
  work();
  if (!kind || kind === 'chats') failWrites('chats', error);
  if (!kind || kind === 'messages') failWrites('messages', error);
  if (!kind || kind === 'settings') failWrites('settings', error);
};
const work = () => {
  failWrites('chats', null);
  failWrites('messages', null);
  failWrites('settings', null);
  slowWrites('messages', null);
};

let stop: (() => void) | undefined;
const { error: logError } = console;

/** A page with every save running. */
const open = () => {
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  const stops = [messageSaveEffect, threadSaveEffect, configSaveEffect].map((effect) =>
    store.sub(effect, () => {})
  );
  stop = () => stops.forEach((unsubscribe) => unsubscribe());
  return store;
};
const settle = () => waitForPersistence().catch(() => undefined);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const contents = async (threadId: string) =>
  ((await getMessages())?.[threadId] ?? []).map(({ id }) => `${id}`);
/** Fails the writes of messages `isFailing` picks by their number, each after a while. */
const failSlowly = (isFailing: (count: number) => boolean) => {
  let count = 0;
  slowWrites('messages', () => 100);
  failWrites('messages', () => (isFailing((count += 1)) ? quota() : undefined));
};

// What was stored outlives a page in the store's memory, so each test is an account of its own.
let account = '';
let accountCount = 0;

beforeEach(async () => {
  console.error = () => {};
  await resetStorage();
  account = `account-${(accountCount += 1)}`;
  setActiveWorkspaceAccount(account);
});
afterEach(async () => {
  work();
  createStore().set(clearThreadMessagesAtom);
  stop?.();
  await settle();
  console.error = logError;
});

test('failed saves give one notice, and it goes once they work again', async () => {
  const store = open();
  const chat = named('Trip');
  let changes = 0;
  const unsubscribe = onFailedSavesChange(() => (changes += 1));
  fail(quota);
  store.set(threadAtom, chat);
  for (const count of [1, 2, 3]) {
    store.set(threadMessagesAtom, {
      [chat.id]: Array.from({ length: count }, (_, at) => message(`${at}`)),
    });
    await settle();
  }
  assert.deepEqual(getFailedSaves(), { messages: 'full', chats: 'full' });
  assert.equal(changes, 2);
  assert.match(describeFailedSaves(getFailedSaves())!.title, /^Your latest messages aren't saved$/);

  // Nothing changed since, so only a retry can save it.
  work();
  await retryUnsaved();
  assert.deepEqual(getFailedSaves(), {});
  assert.equal(describeFailedSaves(getFailedSaves()), undefined);
  assert.equal((await getMessages())?.[chat.id].length, 3);
  assert.deepEqual(await names(), ['Trip']);
  unsubscribe();
});

test('a chat that could not be saved stays listed and is saved with the next one', async () => {
  const store = open();
  const first = named('First');
  const second = named('Second');
  fail(() => new Error('IOError'));
  store.set(threadAtom, first);
  store.set(threadMessagesAtom, { [first.id]: [message('a')] });
  await settle();
  assert.deepEqual(
    withUnsavedChats([second]).map(({ metadata }) => metadata.name),
    ['First', 'Second']
  );

  work();
  store.set(threadAtom, second);
  store.set(threadMessagesAtom, (all) => ({ ...all, [second.id]: [message('b')] }));
  await settle();
  assert.deepEqual((await names()).sort(), ['First', 'Second']);
  assert.deepEqual(Object.keys((await getMessages())!).sort(), [first.id, second.id].sort());
  assert.deepEqual(getFailedSaves(), {});
});

test('a late save of a chat keeps the name it was given since', async () => {
  const store = open();
  const chat = named('Old');
  await setThreads([chat]);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  store.set(threadAtom, chat);
  await settle();
  fail(quota, 'chats');
  store.set(threadAtom, { ...chat, settings: { ...chat.settings, profile: 'custom' } });
  await settle();
  assert.deepEqual(getFailedSaves(), { chats: 'full' });

  work();
  await setThreads([{ ...chat, metadata: { ...chat.metadata, name: 'New' } }]);
  await retryUnsaved();
  const [saved] = (await getThreads())!;
  assert.equal(saved.metadata.name, 'New');
  assert.equal(saved.settings.profile, 'custom');
});

test('loading a chat again keeps the messages this tab could not save', async () => {
  const store = open();
  const chat = named('Trip');
  await setThreads([chat]);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  fail(quota, 'messages');
  store.set(threadMessagesAtom, { [chat.id]: [message('a'), message('b')] });
  await settle();
  work();
  // Another tab went on from what was stored.
  await setMessages({ [chat.id]: [message('a'), message('c')] });
  await store.set(reloadChatFromStorageAtom, chat.id);
  const ids = (messages: readonly IMessage[] = []) => messages.map(({ id }) => `${id}`);
  assert.deepEqual(ids(store.get(threadMessagesAtom)[chat.id]), ['a', 'c', 'b']);
  await retryUnsaved();
  await settle();
  assert.deepEqual(ids((await getMessages())?.[chat.id]), ['a', 'c', 'b']);
});

test('other tabs wait for a chat until its messages are saved', async () => {
  const store = open();
  const chat = named('Trip');
  const stopLocks = store.sub(chatTabLocksEffect, () => {});
  const isHeld = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { held = [] } = await navigator.locks.query();
    return held.some(({ name }) => name === `polychat-chat:${account}:${chat.id}`);
  };
  store.set(activeChatJobsAtom, [
    {
      id: 'job',
      accountId: account,
      threadId: chat.id,
      thread: chat,
    } as unknown as ChatJob,
  ]);
  assert.ok(await isHeld());
  fail(quota, 'messages');
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  store.set(activeChatJobsAtom, []);
  await settle();
  assert.ok(await isHeld());
  work();
  await retryUnsaved();
  assert.equal(await isHeld(), false);
  stopLocks();
});

test('a chat is let go only after its last save when the account changes', async () => {
  const store = open();
  const chat = named('Trip');
  const stopLocks = store.sub(chatTabLocksEffect, () => {});
  store.set(activeChatJobsAtom, [
    {
      id: 'job',
      accountId: account,
      threadId: chat.id,
      thread: chat,
    } as unknown as ChatJob,
  ]);
  await wait(20);
  fail(quota, 'messages');
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  store.set(activeChatJobsAtom, []);
  await settle();
  await wait(20);
  // There is room again, which only the save on the way out finds.
  failSlowly(() => false);
  // As another tab that waits to load the chat.
  const loaded = navigator.locks.request(`polychat-chat:${account}:${chat.id}`, () =>
    contents(chat.id)
  );
  store.set(workspaceReadyAtom, false);
  store.set(clearThreadMessagesAtom);
  await settle();
  assert.deepEqual(await loaded, ['a']);
  stopLocks();
});

test('a search ends with the account it was made in', () => {
  const store = createStore();
  store.set(chatSearchAtom, { isOpen: true, query: 'lisbon', scrollTop: 40 });
  store.set(clearThreadMessagesAtom);
  assert.deepEqual(store.get(chatSearchAtom), { isOpen: false, query: '', scrollTop: 0 });
});

test('one part that saves says nothing about another that did not', async () => {
  const store = open();
  const chat = named('Trip');
  fail(quota, 'messages');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  store.set(configAtom, { ...defaultConfig, quality: 'hd' });
  await settle();
  assert.deepEqual(getFailedSaves(), { messages: 'full' });
  assert.equal((await getConfig())?.quality, 'hd');

  fail(quota, 'settings');
  store.set(configAtom, { ...defaultConfig, style: 'natural' });
  await settle();
  await settle();
  assert.deepEqual(getFailedSaves(), { settings: 'full' });
  assert.ok(!describeFailedSaves(getFailedSaves())!.text.includes('export'));
});

test('a deleted chat is not brought back, and leaves nothing to report', async () => {
  const store = open();
  const chat = named('Gone');
  fail(quota);
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  store.set(threadAtom, null);
  store.set(removeThreadMessagesAtom, chat.id);
  await settle();
  assert.deepEqual(getFailedSaves(), {});
  work();
  await retryUnsaved();
  assert.deepEqual(await names(), []);
});

test('incognito chats, and saves left behind with a workspace, are not reported', async () => {
  const store = open();
  const chat = named('Private');
  fail(quota);
  store.set(threadAtom, { ...chat, metadata: { ...chat.metadata, incognito: true } });
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  assert.deepEqual(getFailedSaves(), {});

  const saved = named('Saved');
  store.set(threadAtom, saved);
  store.set(threadMessagesAtom, { [saved.id]: [message('b')] });
  await settle();
  assert.ok(describeFailedSaves(getFailedSaves()));
  // As when the account changes: the last try fails too, and is no longer about what is open.
  store.set(workspaceReadyAtom, false);
  store.set(threadAtom, null);
  store.set(clearThreadMessagesAtom);
  assert.deepEqual(getFailedSaves(), {});
  await settle();
  setActiveWorkspaceAccount('other');
  await settle();
  assert.deepEqual(getFailedSaves(), {});
  work();
  await retryUnsaved();
  assert.deepEqual(await names(), []);
});

test('settings that could not be read are not replaced with the defaults', async () => {
  await setConfig({ ...defaultConfig, language: 'fr' });
  const store = open();
  store.set(configAtom, defaultConfig);
  await settle();
  assert.equal((await getConfig())?.language, 'fr');
});

test('a change after settings could not be read leaves the other stored ones', async () => {
  const stored = { ...defaultConfig, language: 'fr', readAloudSpeed: 1.5 } as const;
  await setConfig(stored);
  const store = open();
  store.set(configAtom, (current) => ({ ...current, quality: 'hd' }));
  await settle();
  assert.deepEqual(await getConfig(), { ...stored, quality: 'hd' });

  // Back to what it was is a change as well, and so is a pick of a default.
  store.set(configAtom, (current) => ({ ...current, quality: 'standard', language: 'de' }));
  store.set(configAtom, (current) => ({ ...current, language: 'en' }));
  await settle();
  assert.deepEqual(await getConfig(), { ...stored, language: 'en' });
});

test('a change waits while the stored settings cannot be read', async () => {
  const stored = { ...defaultConfig, language: 'fr', usesMemories: false } as const;
  await setConfig(stored);
  const store = open();
  changeReads('settings', () => {
    throw new Error('unreadable');
  });
  store.set(configAtom, (current) => ({ ...current, quality: 'hd' }));
  await settle();
  changeReads('settings', null);
  assert.deepEqual(getFailedSaves(), { settings: 'unknown' });
  assert.deepEqual(await getConfig(), stored);
  await retryUnsaved();
  assert.deepEqual(await getConfig(), { ...stored, quality: 'hd' });
  assert.deepEqual(getFailedSaves(), {});
});

test('changes that could not be saved leave the other settings when they are', async () => {
  const stored = { ...defaultConfig, language: 'fr', readAloudSpeed: 1.5 } as const;
  await setConfig(stored);
  const store = open();
  fail(quota, 'settings');
  store.set(configAtom, (current) => ({ ...current, quality: 'hd' }));
  await settle();
  assert.deepEqual(withUnsavedConfig(await getConfig()), { ...stored, quality: 'hd' });
  store.set(configAtom, (current) => ({ ...current, style: 'natural' }));
  await settle();
  work();
  await retryUnsaved();
  assert.deepEqual(await getConfig(), { ...stored, quality: 'hd', style: 'natural' });
  assert.deepEqual(getFailedSaves(), {});
});

test('settings of one account are not saved into the next', async () => {
  const store = open();
  store.set(configAtom, { ...defaultConfig, language: 'fr', quality: 'hd' });
  await settle();
  store.set(workspaceReadyAtom, false);
  store.set(clearThreadMessagesAtom);
  store.set(configAtom, defaultConfig);
  await settle();
  setActiveWorkspaceAccount(`${account}-next`);
  const stored = { ...defaultConfig, language: 'de' } as const;
  await setConfig(stored);
  // Its own can't be read.
  store.set(workspaceReadyAtom, true);
  store.set(configAtom, (current) => ({ ...current, style: 'natural' }));
  await settle();
  assert.deepEqual(await getConfig(), { ...stored, style: 'natural' });
});

test('the text only says the browser is full when it said so', () => {
  assert.match(describeFailedSaves({ messages: 'full' })!.text, /no space left/);
  assert.match(describeFailedSaves({ messages: 'unknown' })!.text, /If this device is low/);
  assert.match(
    describeFailedSaves({ messages: 'unknown', settings: 'full' }, true)!.title,
    /^Your latest messages and settings still aren't saved$/
  );
});

test('an earlier write that fails is not written over a newer one', async () => {
  const store = open();
  const chat = named('Trip');
  const other = named('Other');
  const reply = (content: string) => [message('q'), { ...message('r'), content } as IMessage];
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('q')], [other.id]: [message('o')] });
  await settle();

  failSlowly((count) => count === 1);
  store.set(threadMessagesAtom, (all) => ({ ...all, [chat.id]: reply('Half a rep') }));
  void enqueuePersistence(async () => undefined);
  await wait(5);
  // The end of the reply, a chat removed and a new one, all while that write is failing.
  const added = named('New');
  store.set(removeThreadMessagesAtom, other.id);
  store.set(threadMessagesAtom, (all) => ({
    ...all,
    [chat.id]: reply('Half a reply and the rest'),
    [added.id]: [message('n')],
  }));
  await enqueuePersistence(async () => undefined);
  await wait(900);
  await settle();
  const stored = (await getMessages())!;
  assert.equal(stored[chat.id][1].content, 'Half a reply and the rest');
  assert.deepEqual(await contents(added.id), ['n']);
  assert.deepEqual(await contents(other.id), []);
  assert.deepEqual(getFailedSaves(), {});
});

test('when two writes fail, the newest text is the one tried again', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  failSlowly(() => true);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  void enqueuePersistence(async () => undefined);
  await wait(5);
  store.set(threadMessagesAtom, { [chat.id]: [message('a'), message('b')] });
  void enqueuePersistence(async () => undefined);
  await settle();
  assert.deepEqual(getFailedSaves(), { messages: 'full' });
  work();
  await retryUnsaved();
  assert.deepEqual(await contents(chat.id), ['a', 'b']);
  assert.deepEqual(getFailedSaves(), {});
});

test('a name that could not be saved is saved later', async () => {
  const store = open();
  const fork = named('Fork 1 of Trip');
  store.set(threadAtom, fork);
  store.set(threadMessagesAtom, { [fork.id]: [message('q')] });
  await settle();
  fail(quota, 'chats');
  const metadata = { ...fork.metadata, name: 'What about trains', nameSource: 'prompt' as const };
  store.set(threadAtom, { ...fork, metadata });
  await settle();
  store.set(threadAtom, null);
  assert.equal(withUnsavedChats((await getThreads())!)[0].metadata.name, 'What about trains');
  work();
  await retryUnsaved();
  assert.deepEqual(await names(), ['What about trains']);
  assert.deepEqual(getFailedSaves(), {});
});

test('a rename or pin made in another tab stays, unless this tab changed it too', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  const rename = (name: string) =>
    updateThreads((threads) =>
      threads.map((thread) => ({
        ...thread,
        metadata: { ...thread.metadata, name, nameSource: 'custom' as const, pinned: true },
      }))
    );
  await rename('Renamed elsewhere');
  store.set(updateThreadSettingsAtom, { profile: 'custom' });
  // The name a prompt gives doesn't replace one given by hand.
  store.set(threadAtom, (open) => ({
    ...open!,
    metadata: { ...open!.metadata, name: 'Hello', nameSource: 'prompt' },
  }));
  await settle();
  let [saved] = (await getThreads())!;
  assert.equal(saved.metadata.name, 'Renamed elsewhere');
  assert.equal(saved.metadata.pinned, true);
  assert.equal(saved.settings.profile, 'custom');

  store.set(threadAtom, (open) => ({
    ...open!,
    metadata: { ...open!.metadata, name: 'Mine', nameSource: 'custom' },
  }));
  await settle();
  [saved] = (await getThreads())!;
  assert.equal(saved.metadata.name, 'Mine');
  assert.equal(saved.metadata.pinned, true);
});

test('settings that could not be saved stay when they are loaded again', async () => {
  const store = open();
  const language = (code: string) => ({ ...defaultConfig, language: code as never });
  store.set(configAtom, language('fr'));
  await settle();
  fail(quota, 'settings');
  store.set(configAtom, language('de'));
  await settle();
  // As when another chat opens.
  store.set(configAtom, withUnsavedConfig(await getConfig()));
  await settle();
  assert.equal(store.get(configAtom).language, 'de');
  assert.deepEqual(getFailedSaves(), { settings: 'full' });
  work();
  await retryUnsaved();
  assert.equal((await getConfig())?.language, 'de');
  assert.deepEqual(getFailedSaves(), {});
});

test('a chat another tab uses is left to it, and unsaved messages join it after', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a'), message('b')] });
  await settle();
  fail(quota);
  const longer = { ...message('b'), content: 'b, longer' } as IMessage;
  store.set(threadMessagesAtom, { [chat.id]: [message('a'), longer, message('mine')] });
  await settle();
  work();

  store.set(chatsBusyElsewhereAtom, { [chat.id]: true });
  store.set(updateThreadSettingsAtom, { profile: 'custom' });
  const theirs = (...ids: string[]) =>
    updateMessages((stored) => ({ ...stored, [chat.id]: ids.map(message) }));
  await theirs('a', 'b', 'c');
  await retryUnsaved();
  assert.deepEqual(await contents(chat.id), ['a', 'b', 'c']);
  assert.notEqual((await getThreads())![0].settings.profile, 'custom');
  assert.deepEqual(getFailedSaves(), { messages: 'full' });

  await theirs('a', 'b', 'c', 'd');
  await store.set(reloadChatFromStorageAtom, chat.id);
  await retryUnsaved();
  assert.deepEqual(await contents(chat.id), ['a', 'b', 'c', 'd', 'mine']);
  assert.equal((await getMessages())![chat.id][1].content, 'b, longer');
  assert.equal((await getThreads())![0].settings.profile, 'custom');
  assert.deepEqual(getFailedSaves(), {});
});

test('an unsaved reply cut off by a takeover joins the chat, and other tabs hear of it', async () => {
  const store = open();
  const chat = named('Trip');
  const heard: string[] = [];
  const channel = new BroadcastChannel('polychat-chats');
  channel.onmessage = ({ data }) => heard.push(data.threadId);
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  fail(quota, 'messages');
  const pending = (id: string, role: IMessage['role'], content: string) =>
    ({ id, role, type: 'text', content, metadata: { requestState: 'streaming' } }) as IMessage;
  store.set(threadMessagesAtom, {
    [chat.id]: [message('a'), pending('b', 'user', 'b'), pending('b1', 'assistant', 'Some')],
  });
  const sent = { accountId: account, threadId: chat.id, thread: chat };
  store.set(activeChatJobsAtom, [
    {
      ...sent,
      id: 'job',
      userMessageId: 'b',
      assistantMessageId: 'b1',
    } as unknown as ChatJob,
  ]);
  await settle();

  store.set(giveUpChatAtom, chat.id);
  store.set(activeChatJobsAtom, []);
  store.set(chatsBusyElsewhereAtom, { [chat.id]: true });
  work();
  await updateMessages((stored) => ({ ...stored, [chat.id]: [message('a'), message('c')] }));
  await retryUnsaved();
  assert.deepEqual(await contents(chat.id), ['a', 'c']);
  assert.deepEqual(heard, []);

  await store.set(reloadChatFromStorageAtom, chat.id);
  await settle();
  await wait(20);
  assert.deepEqual(
    (await getMessages())![chat.id].map(({ id, metadata }) => [id, metadata.requestState]),
    [
      ['a', undefined],
      ['c', undefined],
      ['b', 'interrupted'],
      ['b1', 'interrupted'],
    ]
  );
  assert.deepEqual(heard, [chat.id]);
  assert.deepEqual(getFailedSaves(), {});
  channel.close();
});

test('messages the other tab changed or removed are not brought back', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: ['a', 'b', 'c'].map(message) });
  await settle();
  fail(quota, 'messages');
  const longer = (id: string) => ({ ...message(id), content: `${id}, longer` }) as IMessage;
  store.set(threadMessagesAtom, { [chat.id]: [message('a'), longer('b'), longer('c')] });
  await settle();
  work();
  store.set(chatsBusyElsewhereAtom, { [chat.id]: true });
  // Edited there, and one regenerated.
  const edited = { ...message('b'), content: 'b, edited' } as IMessage;
  await updateMessages((stored) => ({
    ...stored,
    [chat.id]: [message('a'), edited, message('d')],
  }));
  await store.set(reloadChatFromStorageAtom, chat.id);
  await retryUnsaved();
  const stored = (await getMessages())![chat.id].map(({ content }) => content);
  assert.deepEqual(stored, ['a', 'b, edited', 'd']);
  assert.deepEqual(getFailedSaves(), {});
});

test('a first prompt cancelled while its chat could not be saved leaves no chat', async () => {
  const store = open();
  const chat = named('Hello');
  fail(quota, 'chats');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  // Before the write has had its turn, and after it failed.
  for (const isSettled of [false, true]) {
    if (isSettled) await settle();
    store.set(threadMessagesAtom, {});
    store.set(removeThreadMessagesAtom, chat.id);
    await settle();
    assert.deepEqual(getFailedSaves(), {});
    store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  }
  store.set(removeThreadMessagesAtom, chat.id);
  store.set(threadAtom, null);
  work();
  await retryUnsaved();
  assert.deepEqual(await names(), []);
  assert.deepEqual(getFailedSaves(), {});
});

test('a chat deleted in another tab is not added again by a retry', async () => {
  const store = open();
  const chat = named('Gone');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  fail(quota, 'chats');
  store.set(updateThreadSettingsAtom, { profile: 'custom' });
  await settle();
  work();
  await removeChats(() => [chat.id]);
  assert.deepEqual(withUnsavedChats((await getThreads())!), []);
  await retryUnsaved();
  assert.deepEqual(await names(), []);
  assert.deepEqual(getFailedSaves(), {});
});

test('a chat another tab removed is listed again once something is sent in it', async () => {
  const store = open();
  // As a fork nobody has written in yet, which any tab that opens a chat cleans up.
  const chat = named('Fork 1 of Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  await removeChats(() => [chat.id]);
  store.set(updateThreadSettingsAtom, { profile: 'custom' });
  await settle();
  assert.deepEqual(await names(), []);

  store.set(enqueueChatJobAtom, {
    id: 'job',
    accountId: account,
    threadId: chat.id,
    thread: store.get(threadAtom),
    prompt: 'mine',
    imageAttachments: [],
    userMessageId: 'mine',
    assistantMessageId: 'reply',
    createdAt: 1,
  } as unknown as ChatJob);
  await settle();
  assert.deepEqual(await names(), ['Fork 1 of Trip']);
  assert.deepEqual(await contents(chat.id), ['a', 'mine']);
  assert.equal((await getThreads())![0].settings.profile, 'custom');
  // Not again after that, should another tab delete it.
  await removeChats(() => [chat.id]);
  store.set(updateThreadSettingsAtom, { profile: 'normal' });
  await settle();
  assert.deepEqual(await names(), []);
});

test('a chat loaded again and not changed here is not written over the other tab', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  const theirs = (...ids: string[]) =>
    updateMessages((stored) => ({ ...stored, [chat.id]: ids.map(message) }));
  await theirs('a', 'b');
  fail(quota, 'messages');
  await store.set(reloadChatFromStorageAtom, chat.id);
  await wait(MESSAGE_PERSIST_DELAY_MS + 50);
  await settle();
  assert.deepEqual(getFailedSaves(), {});
  work();
  await theirs('a', 'b', 'c');
  store.set(threadMessagesAtom, (all) => ({ ...all, other: [message('d')] }));
  await settle();
  assert.deepEqual(await contents(chat.id), ['a', 'b', 'c']);
});

test('an account whose chats could not be read keeps them', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  // Another account and back, as the home route does it, with a read that fails.
  for (const next of [`${account}-other`, account]) {
    store.set(workspaceReadyAtom, false);
    store.set(threadAtom, null);
    store.set(clearThreadMessagesAtom);
    await settle();
    setActiveWorkspaceAccount(next);
    if (next !== account) store.set(hydrateThreadMessagesAtom, {});
    store.set(threadAtom, getDefaultThread());
    store.set(workspaceReadyAtom, true);
    store.set(threadMessagesAtom, (all) => ({ ...all }));
    await settle();
  }
  assert.deepEqual(await contents(chat.id), ['a']);
});

test('a save before the chats of a returning account are loaded removes none', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  // The same account at once, as while sign-in loads again, and then after another one.
  for (const accounts of [[account], [`${account}-other`, account]]) {
    for (const next of accounts) {
      store.set(workspaceReadyAtom, false);
      store.set(threadAtom, null);
      store.set(clearThreadMessagesAtom);
      await settle();
      setActiveWorkspaceAccount(next);
      store.set(workspaceReadyAtom, true);
      await settle();
    }
    assert.deepEqual(await contents(chat.id), ['a']);
    await store.set(loadOtherChatsAtom, [chat.id]);
    assert.equal(store.get(threadMessagesAtom)[chat.id]?.length, 1);
  }
  // One that is removed here still goes.
  store.set(removeThreadMessagesAtom, chat.id);
  await settle();
  assert.deepEqual(await contents(chat.id), []);
});

test('a chat that was empty for a while is stored again with its next message', async () => {
  const store = open();
  const chat = named('Hello');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  store.set(threadMessagesAtom, {});
  await settle();
  await updateThreads(() => []);
  store.set(threadMessagesAtom, { [chat.id]: [message('b')] });
  await settle();
  assert.deepEqual(await names(), ['Hello']);

  // The same for one that was incognito for a while.
  const { metadata } = chat;
  store.set(threadAtom, { ...chat, metadata: { ...metadata, incognito: true } });
  await updateThreads(() => []);
  await settle();
  store.set(threadAtom, chat);
  await settle();
  assert.deepEqual(await names(), ['Hello']);
});

test('the notice goes once a rename stored what could not be saved', async () => {
  const store = open();
  const chat = named('Trip');
  fail(quota, 'chats');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  work();
  await saveChatMetadata(chat.id, { name: 'New', nameSource: 'custom' });
  await retryUnsaved();
  assert.deepEqual(getFailedSaves(), {});
  assert.deepEqual(await names(), ['New']);
});

test('a chat renamed while an older name of it is unsaved keeps the new one', async () => {
  const store = open();
  const chat = named('Trip', { nameSource: 'custom' });
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  await settle();
  // Kept again after a moment as incognito, all of it counts as changed.
  fail(quota, 'chats');
  store.set(threadAtom, { ...chat, metadata: { ...chat.metadata, incognito: true } });
  store.set(threadAtom, chat);
  await settle();
  store.set(threadAtom, named('Other'));
  await settle();
  work();
  await saveChatMetadata(chat.id, { name: 'New', nameSource: 'custom' });
  await retryUnsaved();
  assert.deepEqual(await names(), ['New']);
  assert.deepEqual(getFailedSaves(), {});
});

test('a chat whose messages could not be deleted is listed again', async () => {
  const chats = [named('One'), named('Two')];
  await setThreads(chats);
  await setMessages(Object.fromEntries(chats.map(({ id }) => [id, [message('a')]])));
  failWrites('messages', quota, { withDeletes: true });
  await assert.rejects(removeChats(() => [chats[0].id]));
  assert.deepEqual(await names(), ['One', 'Two']);
  assert.deepEqual(await contents(chats[0].id), ['a']);
  work();
  await removeChats(() => [chats[0].id]);
  assert.deepEqual(await names(), ['Two']);
  assert.deepEqual(await contents(chats[0].id), []);
});

// The last one: this tab's database stays closed.
test('a tab that lets go of the database for a newer version saves first, then says so', async () => {
  const store = open();
  const chat = named('Trip');
  store.set(threadAtom, chat);
  store.set(threadMessagesAtom, { [chat.id]: [message('a')] });
  // Version 2 of the database in another tab, which waits until this one has closed it.
  const other = await openOtherTab(db.verno + 1);
  assert.equal(await other.table('messages').count(), 1);

  store.set(threadMessagesAtom, { [chat.id]: [message('a'), message('b')] });
  await settle();
  assert.deepEqual(getFailedSaves(), { messages: 'outdated' });
  const notice = describeFailedSaves(getFailedSaves())!;
  assert.ok(notice.needsReload);
  assert.doesNotMatch(notice.text, /space/);
  assert.equal(await other.table('messages').count(), 1);
  other.close();
});
