// Random orders of typing, attaching files, streaming, switching, deleting, renaming, reloading,
// leaving the account and coming back, another tab, failed writes and retries, each checked against what should be stored, with files kept
// in their messages and apart from them, and with chats still loading.  Bundle as save-status.test.ts. A failure
// names its seed: run it alone with SEED=<seed>, or more of them with RUNS=<count>.
import { failWrites, resetStorage, slowWrites, updateMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  activeChatJobsAtom,
  cancelQueuedChatJobAtom,
  chatsBusyElsewhereAtom,
  clearThreadMessagesAtom,
  configAtom,
  configSaveEffect,
  defaultConfig,
  enqueuePersistence,
  fileHoldersAtom,
  getDefaultThread,
  hydrateThreadMessagesAtom,
  loadChatAtom,
  incognitoThreadsAtom,
  isKeptChat,
  loadOtherChatsAtom,
  loadRestoredAtom,
  MESSAGE_PERSIST_DELAY_MS,
  messageSaveEffect,
  noteStoredChat,
  queuedChatJobsAtom,
  reloadChatFromStorageAtom,
  removeThreadMessagesAtom,
  retryUnsaved,
  saveChatMetadata,
  threadAtom,
  threadMessagesAtom,
  threadSaveEffect,
  updateThreadSettingsAtom,
  waitForPersistence,
  whenAllLoaded,
  waitForQueuedWrites,
  readRecords,
  workspaceReadyAtom,
  type ChatJob,
  type IMessage,
} from '@/store';
import {
  collectFileIds,
  getChatFile,
  getChatFileIds,
  getConfig,
  getMessages,
  getThreads,
  removeChats,
  removeUnusedFiles,
  setActiveWorkspaceAccount,
  updateThreads,
  updateThreadsWithMessages,
} from '@/utils/storage';
import { db } from './db';
import { toFileUses, type FileUse } from './file-uses';
import { getFailedSaves } from './save-status';
import { fileStore, withFile } from './stored-files';
import { stubFileReader } from './stored-files.test-stub';

stubFileReader();

const RUNS = Number(process.env.RUNS) || 150;
const STEPS = 40;

// An open channel would keep node running after the last test.
const { BroadcastChannel: Channel } = globalThis;
globalThis.BroadcastChannel = class extends Channel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref: () => void }).unref();
  }
};

/** Mulberry32. */
const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** What should be stored of a chat in the end. */
interface Expected {
  name: string;
  isCustom: boolean;
  isPinned: boolean;
  /** One of the settings: the name of the assistant it is for. */
  assistant?: string;
  messages: { id: string; content: string; file?: string }[];
  /** Messages another tab added while the chat was in use here too, which this one doesn't show. */
  theirs: Set<string>;
  /** Messages another tab deleted meanwhile, which this one still shows. */
  taken: Set<string>;
  /** Another tab deleted it: it must stay away, even while open here, until something is sent in it. */
  isGone?: boolean;
}

let clock = 0;
const message = (
  id: string,
  content: string,
  role: 'user' | 'assistant' = 'user',
  imageAttachments?: ImageAttachment[]
) =>
  ({
    id,
    role,
    type: 'text',
    content,
    metadata: { timestamp: (clock += 1) },
    ...(imageAttachments && { imageAttachments }),
  }) as unknown as IMessage;
const toDataUrl = (text: string) => `data:text/csv;base64,${btoa(text)}`;
/** A file is told by its name, which is its content. */
const texts = (messages: readonly IMessage[] = []) =>
  messages.map(({ id, content, imageAttachments: [file] = [] }) => ({
    id: `${id}`,
    content: `${content}`,
    ...(file && { file: file.name }),
  }));

const full = () => new DOMException('Full', 'QuotaExceededError');

const run = async (seed: number, { mock }: TestContext) => {
  const random = createRandom(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  // Its own, or how storage's turns fall would change the order of the steps.
  const randomPause = createRandom(seed + 1_000_000);
  const pause = async (turns = Math.floor(randomPause() * 6)) => {
    for (let turn = 0; turn < turns; turn += 1) await new Promise(setImmediate);
  };
  let count = 0;
  const next = (kind: string) => `${kind}${(count += 1)}`;
  const steps: string[] = [];

  await resetStorage();
  const account = `model-${seed}`;
  setActiveWorkspaceAccount(account);
  const failing = new Set<string>();
  for (const table of ['chats', 'messages', 'fileData', 'settings'] as const) {
    slowWrites(table, () => Math.floor(randomPause() * 4));
    // One of many small files doesn't fit now and then.
    failWrites(table, () =>
      failing.has(table) && (table !== 'fileData' || randomPause() < 0.7) ? full() : undefined
    );
  }

  const store = createStore();
  store.set(workspaceReadyAtom, true);
  const stops = [messageSaveEffect, threadSaveEffect, configSaveEffect].map((effect) =>
    store.sub(effect, () => {})
  );
  const chats = new Map<string, Expected>();
  const deleted = new Set<string>();
  /** Incognito copies of chats, with what they show. */
  const forks = new Map<string, Expected['messages']>();
  /** Taken out of the list and put back here, so another tab may delete the old record first. */
  const reused = new Set<string>();
  /** Taking an emptied chat out of the list is tried once, so a full browser may leave it there. */
  const cancelled = new Set<string>();
  let hasListFailed = false;
  const secrets: string[] = [];
  fileStore.isWriting = random() < 0.7;
  let language = '';
  const settle = async () => {
    await waitForPersistence().catch(() => undefined);
    // A write that worked may have queued the records that hadn't.
    await waitForQueuedWrites();
  };
  const openId = () => store.get(threadAtom)?.id as string | undefined;
  const isBusy = (id: string) => Boolean(store.get(chatsBusyElsewhereAtom)[id]);
  const listedHere = () => [...chats].filter(([, { isGone }]) => !isGone).map(([id]) => id);
  const setMessagesOf = (id: string, change: (messages: IMessage[]) => IMessage[]) => {
    store.set(threadMessagesAtom, (all) => ({ ...all, [id]: change(all[id] ?? []) }));
    const expected = chats.get(id);
    if (expected) expected.messages = texts(store.get(threadMessagesAtom)[id]);
  };
  const rename = (name: string) => ({ name, nameSource: 'custom' as const });

  const actions: Record<string, () => Promise<void> | void> = {
    newChat: () => {
      store.set(threadAtom, getDefaultThread());
    },
    type: () => {
      const open = store.get(threadAtom);
      if (!open || isBusy(open.id)) return;
      const text = next('text');
      if (open.metadata.incognito) {
        secrets.push(text);
        store.set(threadMessagesAtom, (all) => ({
          ...all,
          [open.id]: [...(all[open.id] ?? []), message(text, text)],
        }));
        return;
      }
      if (!chats.has(open.id)) {
        const { name } = open.metadata;
        if (deleted.delete(open.id)) reused.add(open.id);
        chats.set(open.id, {
          name,
          isCustom: false,
          isPinned: false,
          assistant: open.settings.assistant?.name,
          messages: [],
          theirs: new Set(),
          taken: new Set(),
        });
      }
      const isFirst = !store.get(threadMessagesAtom)[open.id]?.length;
      setMessagesOf(open.id, (all) => [
        ...all,
        message(text, text),
        message(`${text}-reply`, '', 'assistant'),
      ]);
      if (isFirst && open.metadata.nameSource === 'default') {
        store.set(threadAtom, {
          ...open,
          metadata: { ...open.metadata, name: text, nameSource: 'prompt' },
        });
        const expected = chats.get(open.id)!;
        if (!expected.isCustom) expected.name = text;
      }
    },
    // One of a few files, so chats share some.
    attach: () => {
      const open = store.get(threadAtom);
      const { incognito } = open?.metadata ?? {};
      if (!open || isBusy(open.id) || !(incognito || chats.has(open.id))) return;
      const text = next('file');
      const name = incognito ? next('secret') : `data ${Math.floor(random() * 4)}`;
      if (incognito) secrets.push(name);
      const file = {
        id: text,
        name,
        mediaType: 'text/csv',
        size: name.length,
        dataUrl: toDataUrl(name),
      };
      const add = (all: IMessage[]) => [...all, message(text, text, 'user', [file])];
      if (!incognito) return setMessagesOf(open.id, add);
      store.set(threadMessagesAtom, (all) => ({ ...all, [open.id]: add(all[open.id] ?? []) }));
    },
    // Its files are named by the messages it copies, which may be all that does.
    forkIncognito: () => {
      const id = pick(listedHere());
      const copied = id && store.get(threadMessagesAtom)[id];
      if (!copied) return;
      const thread = getDefaultThread();
      const fork = { ...thread, metadata: { ...thread.metadata, incognito: true } };
      store.set(incognitoThreadsAtom, (all) => [...all, fork]);
      store.set(threadMessagesAtom, (all) => ({ ...all, [fork.id]: copied }));
      forks.set(fork.id, texts(copied));
    },
    sweep: async () => {
      await enqueuePersistence(() => removeUnusedFiles(() => store.get(fileHoldersAtom))).catch(
        () => undefined
      );
    },
    turnSwitch: () => {
      fileStore.isWriting = !fileStore.isWriting;
    },
    // From here on, files kept apart are only named in memory.
    reload: async () => {
      await settle();
      if (failing.size || Object.keys(getFailedSaves()).length) return;
      store.set(workspaceReadyAtom, false);
      store.set(threadAtom, null);
      store.set(clearThreadMessagesAtom);
      forks.clear();
      await settle();
      const stored = await getMessages();
      for (const [id, expected] of chats) {
        if (!expected.theirs.size && !expected.taken.size) continue;
        expected.messages = texts(stored[id]);
        expected.theirs.clear();
        expected.taken.clear();
      }
      await actions.open();
      store.set(workspaceReadyAtom, true);
    },
    // Another account and back, or sign-in loading again. As the pages do it, but with saves that go
    // out before any chat is loaded.
    leaveAndReturn: async () => {
      await settle();
      if (failing.size || Object.keys(getFailedSaves()).length) return;
      for (const accountId of random() < 0.5 ? [account] : [`${account}-other`, account]) {
        store.set(workspaceReadyAtom, false);
        store.set(threadAtom, null);
        store.set(clearThreadMessagesAtom);
        await settle();
        setActiveWorkspaceAccount(accountId);
        store.set(configAtom, (await readRecords()).config);
        store.set(workspaceReadyAtom, true);
        await actions[pick(['flush', 'timePasses', 'settle'])]();
        await pause();
      }
      forks.clear();
      const stored = await getMessages();
      for (const [id, expected] of chats) {
        if (!expected.theirs.size && !expected.taken.size) continue;
        expected.messages = texts(stored[id]);
        expected.theirs.clear();
        expected.taken.clear();
      }
      await actions.open();
    },
    stream: () => {
      const id = pick(listedHere().filter((chatId) => !isBusy(chatId)));
      const last = id && store.get(threadMessagesAtom)[id]?.at(-1);
      if (!id || !last || last.role !== 'assistant') return;
      const more = { ...last, content: `${last.content} ${next('word')}` } as IMessage;
      setMessagesOf(id, (all) => [...all.slice(0, -1), more]);
    },
    deleteMessage: () => {
      const id = pick(listedHere().filter((chatId) => !isBusy(chatId)));
      const shown = (id && store.get(threadMessagesAtom)[id]) || [];
      if (!shown.length) return;
      const gone = pick(shown);
      const { taken } = chats.get(id)!;
      // With nothing of it stored, the chat counts as deleted there, and all of it goes in again.
      if (taken.size && shown.every((item) => item === gone || taken.has(item.id))) return;
      setMessagesOf(id, (all) => all.filter((item) => item !== gone));
      // Emptied, it is a new chat again with its next message.
      if (shown.length === 1) reused.add(id);
    },
    // What the home route does.
    open: async () => {
      const id = pick(listedHere());
      if (!id) return;
      await waitForQueuedWrites();
      const records = await readRecords();
      const thread = records.chats.find((chat) => chat.id === id);
      if (!thread) return;
      store.set(configAtom, records.config);
      if (!(id in store.get(threadMessagesAtom))) {
        store.set(hydrateThreadMessagesAtom, await getMessages([id]));
      }
      // The rest comes in while other things go on.
      void store.set(
        loadOtherChatsAtom,
        records.chats.map((chat) => chat.id)
      );
      if (records.storedIds.has(thread.id)) noteStoredChat(id);
      store.set(threadAtom, thread);
    },
    changeSettings: () => {
      const id = openId();
      if (!id) return;
      const assistant = next('assistant');
      store.set(updateThreadSettingsAtom, { assistant: { id: 'a', name: assistant } });
      const expected = chats.get(id);
      if (expected) expected.assistant = assistant;
    },
    changeLanguage: () => {
      language = next('language');
      store.set(configAtom, { ...store.get(configAtom), language: language as never });
    },
    // What the sidebar does.
    rename: async () => {
      const id = pick(listedHere().filter((chatId) => !isBusy(chatId)));
      if (!id) return;
      const isPin = random() < 0.4;
      const name = next('name');
      const metadata = isPin ? { pinned: true } : rename(name);
      const change = <T extends { id: string; metadata: object }>(chat: T): T =>
        chat.id === id ? { ...chat, metadata: { ...chat.metadata, ...metadata } } : chat;
      try {
        await saveChatMetadata(id, metadata);
      } catch {
        return;
      }
      noteStoredChat(id);
      store.set(threadAtom, (open) => (open?.id === id ? change(open) : open));
      const expected = chats.get(id)!;
      if (isPin) expected.isPinned = true;
      else Object.assign(expected, { name, isCustom: true });
    },
    remove: async () => {
      const id = pick(listedHere().filter((chatId) => !isBusy(chatId)));
      if (!id) return;
      try {
        await enqueuePersistence(async () => {
          const { removed } = await removeChats(() => [id]);
          store.set(removeThreadMessagesAtom, id);
          await removeUnusedFiles(() => store.get(fileHoldersAtom), collectFileIds(removed)).catch(
            () => undefined
          );
        });
      } catch {
        return;
      }
      if (openId() === id) store.set(threadAtom, null);
      chats.delete(id);
      deleted.add(id);
    },
    cancelFirstPrompt: async () => {
      await actions.newChat();
      const thread = store.get(threadAtom)!;
      await actions.type();
      const [prompt, reply] = store.get(threadMessagesAtom)[thread.id];
      await pause();
      const job = {
        id: next('job'),
        accountId: account,
        threadId: thread.id,
        thread,
        userMessageId: prompt.id,
        assistantMessageId: reply.id,
        isFirstPrompt: true,
        rename: { from: thread.metadata.name, to: store.get(threadAtom)!.metadata.name },
      };
      store.set(queuedChatJobsAtom, [job as unknown as ChatJob]);
      store.set(cancelQueuedChatJobAtom, job.id as ChatJob['id']);
      chats.delete(thread.id);
      deleted.add(thread.id);
      cancelled.add(thread.id);
      // The chat stays open, and may be used again.
      if (random() < 0.5) {
        await pause();
        await actions.type();
      }
    },
    incognito: () => {
      const thread = getDefaultThread();
      store.set(threadAtom, { ...thread, metadata: { ...thread.metadata, incognito: true } });
      return actions.type();
    },
    turnIncognitoOff: async () => {
      const open = store.get(threadAtom);
      if (!open || !chats.has(open.id) || isBusy(open.id) || chats.get(open.id)!.isGone) return;
      const { messages, theirs, taken } = chats.get(open.id)!;
      // One without messages is kept only from its next.
      if (!messages.length || theirs.size || taken.size) return;
      store.set(threadAtom, { ...open, metadata: { ...open.metadata, incognito: true } });
      reused.add(open.id);
      let isRemoved = false;
      const removal = enqueuePersistence(() =>
        updateThreads((stored) => {
          isRemoved = !isKeptChat(open.id);
          return isRemoved ? stored.filter(({ id }) => id !== open.id) : stored;
        })
      ).catch(() => {
        isRemoved = false;
      });
      if (random() < 0.5) await pause();
      store.set(incognitoThreadsAtom, (all) => all.filter(({ id }) => id !== open.id));
      store.set(threadAtom, open);
      await removal;
      // It is stored as it is here again, over what another tab gave the old record.
      const expected = chats.get(open.id)!;
      const { name, nameSource, pinned } = open.metadata;
      if (isRemoved || !expected.isCustom || nameSource === 'custom') {
        Object.assign(expected, { name, isCustom: nameSource === 'custom' });
      }
      if (isRemoved) expected.isPinned = Boolean(pinned);
      await settle();
    },
    otherTabRenames: async () => {
      const id = pick(((await getThreads()) ?? []).map((chat) => `${chat.id}`));
      if (!id || !chats.has(id) || (reused.has(id) && getFailedSaves().chats)) return;
      const name = next('theirs');
      const isPin = random() < 0.4;
      let isFound = false;
      const work = updateThreads((stored) =>
        stored.map((chat) => {
          if (chat.id !== id) return chat;
          isFound = true;
          return {
            ...chat,
            metadata: { ...chat.metadata, ...(isPin ? { pinned: true } : rename(name)) },
          };
        })
      );
      if (!(await work.then(() => true).catch(() => false)) || !isFound) return;
      const expected = chats.get(id)!;
      if (isPin) expected.isPinned = true;
      else Object.assign(expected, { name, isCustom: true });
    },
    otherTabDeletes: async () => {
      const id = pick(((await getThreads()) ?? []).map((chat) => `${chat.id}`));
      if (!id || !chats.has(id) || isBusy(id) || reused.has(id)) return;
      let isFound = false;
      const work = removeChats((stored) => {
        isFound = stored.some((chat) => chat.id === id);
        return isFound ? [id] : [];
      });
      if (!(await work.then(() => true).catch(() => false)) || !isFound) return;
      chats.get(id)!.isGone = true;
      chats.get(id)!.taken.clear();
    },
    // Both send in the chat at once, as two tabs opened offline from the same copy may.
    otherTabAdds: async () => {
      const id = pick(listedHere());
      if (!id || isBusy(id) || reused.has(id) || !(await getMessages([id]))[id]) return;
      // In memory already, or what it adds is simply loaded.
      if (!(id in store.get(threadMessagesAtom))) return;
      const word = next('added');
      const isAdded = await updateMessages((all) =>
        all[id] ? { ...all, [id]: [...all[id], message(word, word)] } : all
      )
        .then(() => true)
        .catch(() => false);
      if (isAdded && (await getMessages([id]))[id]?.some((item) => `${item.id}` === word)) {
        chats.get(id)!.theirs.add(word);
      }
    },
    otherTabDeletesMessage: async () => {
      await settle();
      if (failing.size || Object.keys(getFailedSaves()).length) return;
      const id = pick(listedHere());
      if (!id || isBusy(id) || reused.has(id) || !(id in store.get(threadMessagesAtom))) return;
      const stored = (await getMessages([id]))[id] ?? [];
      const { theirs, taken } = chats.get(id)!;
      const gone = pick(stored.filter((item) => item.role === 'user' && !theirs.has(item.id)));
      if (!gone || stored.length < 2) return;
      await updateMessages((all) => ({
        ...all,
        [id]: all[id].filter((item) => item.id !== gone.id),
      }));
      taken.add(gone.id);
    },
    // It takes the chat over, goes on from what is stored, and lets it go.
    otherTabUses: async () => {
      await settle();
      const id = pick(((await getThreads()) ?? []).map((chat) => `${chat.id}`));
      const expected = id && chats.get(id);
      const stored = id && (await getMessages())?.[id];
      if (!expected || !stored || isBusy(id)) return;
      const mine = store.get(threadMessagesAtom)[id] ?? [];
      store.set(chatsBusyElsewhereAtom, { [id]: true });
      const word = next('theirs');
      const isRemoving = random() < 0.3;
      const isWritten = await updateMessages((all) => ({
        ...all,
        [id]: [...(isRemoving ? all[id].slice(0, -1) : all[id]), message(word, word)],
      }))
        .then(() => true)
        .catch(() => false);
      for (let step = Math.floor(random() * 3); step > 0; step -= 1) {
        await actions[pick(['type', 'changeSettings', 'retry', 'stream', 'flush'])]();
      }
      await store.set(reloadChatFromStorageAtom, id);
      // What it changed or removed stays so. The rest is as here, and what is only here is last.
      const theirs = isRemoving && isWritten ? stored.slice(0, -1) : stored;
      const before = new Set(stored.map((item) => `${item.id}`));
      expected.messages = texts([
        ...theirs.map((item) => mine.find((own) => own.id === item.id) ?? item),
        ...(isWritten ? [message(word, word)] : []),
        ...mine.filter((item) => !before.has(`${item.id}`) && !expected.taken.has(item.id)),
      ]);
      expected.theirs.clear();
      expected.taken.clear();
    },
    otherTabRestores: async () => {
      const thread = getDefaultThread();
      const name = next('restored');
      const content = [message(next('text'), 'restored')];
      const added = { ...thread, metadata: { ...thread.metadata, ...rename(name) } };
      const isAdded = await updateThreadsWithMessages((stored) => ({
        chats: [added, ...stored.chats],
        messages: { [added.id]: content },
      }))
        .then(() => true)
        .catch(() => false);
      if (isAdded) {
        chats.set(added.id, {
          name,
          isCustom: true,
          isPinned: false,
          messages: texts(content),
          theirs: new Set(),
          taken: new Set(),
        });
      }
      await store.set(loadRestoredAtom).catch(() => undefined);
    },
    fail: () => {
      const record = pick(['chats', 'messages', 'messages', 'settings', 'fileData', 'fileData']);
      failing.add(record);
      hasListFailed ||= record === 'chats';
    },
    work: () => failing.clear(),
    retry: () => retryUnsaved(),
    flush: () => void enqueuePersistence(async () => undefined).catch(() => undefined),
    settle: () => settle(),
    // The save of a reply being streamed, and no lock's limit.
    timePasses: () => mock.timers.tick(MESSAGE_PERSIST_DELAY_MS),
  };
  const names = Object.keys(actions);
  const weights = {
    type: 4,
    attach: 4,
    reload: 2,
    leaveAndReturn: 2,
    sweep: 2,
    stream: 8,
    open: 3,
    flush: 4,
    timePasses: 3,
    changeSettings: 2,
    deleteMessage: 3,
    otherTabDeletesMessage: 3,
    fail: 2,
    retry: 2,
  };
  const pool = names.flatMap((name) =>
    Array.from({ length: weights[name as keyof typeof weights] ?? 1 }, () => name)
  );

  const check = async (when: string) => {
    const threads = (await getThreads()) ?? [];
    const messages = (await getMessages()) ?? {};
    const shown = `seed ${seed}, ${when}, after ${steps.join(' ')}`;
    assert.equal(new Set(threads.map(({ id }) => id)).size, threads.length, `twice: ${shown}`);
    for (const { id } of threads) {
      if (hasListFailed && cancelled.has(id) && deleted.has(id) && !messages[id]?.length) continue;
      assert.ok(!deleted.has(id), `a deleted chat is back (${id.slice(0, 4)}): ${shown}`);
      assert.ok(chats.has(id) && !chats.get(id)!.isGone, `a chat too many: ${shown}`);
    }
    for (const [id, expected] of chats) {
      if (expected.isGone) continue;
      const thread = threads.find((chat) => chat.id === id);
      // Emptied before it was stored, which leaves nothing to keep.
      if (!thread && !expected.messages.length && reused.has(id)) continue;
      assert.ok(thread, `a chat is missing (${id.slice(0, 4)} ${expected.name}): ${shown}`);
      const { name, pinned } = thread.metadata;
      assert.deepEqual(
        { name, isPinned: Boolean(pinned), assistant: thread.settings.assistant?.name },
        { name: expected.name, isPinned: expected.isPinned, assistant: expected.assistant },
        shown
      );
      const stored = texts(messages[id]);
      const own = stored.filter((item) => !expected.theirs.has(item.id));
      const left = expected.messages.filter((item) => !expected.taken.has(item.id));
      assert.deepEqual(own, left, shown);
      assert.equal(stored.length - own.length, expected.theirs.size, `theirs is gone: ${shown}`);
    }
    const inMemory = [...forks.keys()].flatMap((id) => store.get(threadMessagesAtom)[id] ?? []);
    for (const { imageAttachments: [file] = [] } of [
      ...Object.values(messages).flat(),
      ...inMemory,
    ]) {
      if (!file) continue;
      const { dataUrl } = await withFile(file);
      assert.equal(dataUrl, toDataUrl(file.name), `a file is gone (${file.name}): ${shown}`);
    }
    for (const [id, copied] of forks) {
      assert.deepEqual(texts(store.get(threadMessagesAtom)[id]), copied, shown);
    }
    const files = await Promise.all((await getChatFileIds()).map(getChatFile));
    for (const file of files) assert.doesNotMatch((await file?.text()) ?? '', /secret/, shown);
    if (language) assert.equal((await getConfig())?.language, language, shown);
    const all = JSON.stringify([threads, messages]);
    for (const secret of secrets) assert.ok(!all.includes(`"${secret}"`), `incognito: ${shown}`);
  };

  /** What the database says beside the messages has to agree with them. */
  const checkRows = async (when: string) => {
    const shown = `seed ${seed}, ${when}, after ${steps.join(' ')}`;
    const rows = await db.messages.toArray();
    for (const [id, { theirs }] of chats) {
      const orders = rows
        .filter(({ chatId, id: messageId }) => chatId === id && !theirs.has(messageId))
        .map(({ order }) => order);
      assert.equal(new Set(orders).size, orders.length, `two in one place: ${shown}`);
    }
    for (const { createdAt, updatedAt, message: stored } of rows) {
      assert.equal(createdAt, stored.metadata.timestamp, shown);
      assert.ok(updatedAt >= createdAt, shown);
    }
    const byKey = (uses: FileUse[]) =>
      uses.map((use) => JSON.stringify(Object.entries(use).sort())).sort();
    const uses = rows.flatMap((row) => toFileUses(row.account, row.chatId, row.message));
    assert.deepEqual(byKey(await db.fileUses.toArray()), byKey(uses), `uses: ${shown}`);
    const list = await db.chats.toArray();
    assert.equal(new Set(list.map(({ listedAt }) => listedAt)).size, list.length, shown);
    const kept = (await db.fileData.toCollection().primaryKeys()).sort();
    assert.deepEqual((await db.files.toCollection().primaryKeys()).sort(), kept, shown);
  };

  try {
    // Another tab made a few chats before.
    for (let chat = 0; chat < 3; chat += 1) await actions.otherTabRestores();
    await actions.open();
    for (let step = 0; step < STEPS; step += 1) {
      const name = pick(pool);
      steps.push(name);
      await actions[name]();
      if (random() < 0.5) await pause();
      // Without a notice, everything is stored.
      if (name === 'settle' && !Object.keys(getFailedSaves()).length) await check('no notice');
    }
    failing.clear();
    await settle();
    await retryUnsaved();
    await settle();
    assert.deepEqual(getFailedSaves(), {}, `seed ${seed}: the notice stays, after ${steps}`);
    await check('at the end');
    await checkRows('at the end');
    await whenAllLoaded();
    for (const [id, { isGone, messages }] of chats) {
      if (isGone) continue;
      const shown = texts(await store.set(loadChatAtom, id as never));
      assert.deepEqual(shown, messages, `seed ${seed}: memory differs, after ${steps}`);
    }
    await actions.sweep();
    await check('after a sweep');
    const used = collectFileIds([await getMessages(), store.get(fileHoldersAtom)]);
    for (const id of await getChatFileIds())
      assert.ok(used.has(id), `seed ${seed}: a file is left`);
  } finally {
    fileStore.isWriting = false;
    failing.clear();
    store.set(activeChatJobsAtom, []);
    store.set(workspaceReadyAtom, false);
    store.set(threadAtom, null);
    store.set(clearThreadMessagesAtom);
    store.set(configAtom, defaultConfig);
    await settle();
    mock.timers.tick(MESSAGE_PERSIST_DELAY_MS);
    await settle();
    stops.forEach((stop) => stop());
  }
};

test(`${RUNS} random orders of changes, failures and other tabs store what they should`, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { error } = console;
  console.error = () => {};
  try {
    const only = Number(process.env.SEED);
    if (only) return await run(only, t);
    for (let seed = 1; seed <= RUNS; seed += 1) await run(seed, t);
  } finally {
    console.error = error;
  }
});
