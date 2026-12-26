/*
 * TEMPORARY, with `components/MoveOldChats.tsx`: brings over the chats of the storage before `db.ts`,
 * which had one record with all chats, one with all messages and a Blob for each file. No other code
 * knows that format. Run `utils/move-old-chats.test.ts` and `scripts/test-storage.mjs` (see their
 * headers) after changing it.
 */
import Dexie, { type DexieOptions, type Table } from 'dexie';
import type { useStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  announceRestore,
  enqueuePersistence,
  getDefaultThread,
  getDefaultThreadName,
  loadRestoredAtom,
  type IImageMessage,
  type IMessage,
  type IThreads,
} from '@/store';
import { decodeDataUrl, isBase64Url } from '@/utils/data-url';
import { db } from '@/utils/db';
import { isDemoFile } from '@/utils/demo-files';
import {
  collectFileIds,
  getActiveWorkspaceAccount,
  getMessages,
  getThreads,
  hashFile,
  readChatFile,
} from '@/utils/lforage';
import { getPromptName } from '@/utils/prompt-name';
import { isStorageFull } from '@/utils/save-status';
import { upgradeThread } from '@/utils/thread-version';

type Records = Table<unknown, string>;

const listKey = (account: string) => `threads:${account}`;
const messagesKey = (account: string) => `messages:${account}`;
const filePrefix = (account: string) => `chat-file:${account}:`;
const moveLock = (account: string) => `polychat-move:${account}`;
/** Every tab with the version before holds it, shared, for as long as it is open. */
const oldTabLock = (account: string) => `polychat-files:${account}`;

/** The database localForage made, where settings and the rest still are. */
const withOldRecords = async <T>(run: (records: Records) => Promise<T>): Promise<T> => {
  const old = new Dexie('polychat', { cache: 'disabled' });
  old.version(0.1).stores({ keyvaluepairs: '' });
  try {
    return await run(old.table('keyvaluepairs'));
  } finally {
    old.close();
  }
};

/** The last of each id, without what is no item at all. */
const uniqueById = <T extends { id: string }>(items: unknown): T[] => [
  ...new Map(
    (Array.isArray(items) ? (items as Array<T | null>) : []).flatMap((item) =>
      typeof item?.id === 'string' ? [[item.id, item] as const] : []
    )
  ).values(),
];

const readMessages = async (records: Records, account: string) =>
  ((await records.get(messagesKey(account))) ?? {}) as Record<string, IMessage[]>;

/** A chat of which only the messages are left. The same for the same messages. */
const nameChat = (id: string, messages: readonly IMessage[]): IThreads[number] => {
  const thread = getDefaultThread();
  const timestamp = messages[0].metadata?.timestamp ?? 0;
  const prompt = messages.find(({ role }) => role === 'user')?.content ?? '';
  const name = getPromptName(prompt) || getDefaultThreadName(new Date(timestamp));
  return {
    ...thread,
    id: id as IThreads[number]['id'],
    metadata: { ...thread.metadata, name, nameSource: 'prompt', timestamp },
  };
};

/** Without the examples, which come with the app. Nobody could write in one. */
const readList = async (records: Records, account: string) => {
  const list = await records.get(listKey(account));
  if (list) {
    return uniqueById<IThreads[number]>(list).filter(({ metadata }) => !metadata?.isDemo);
  }
  // A tab with the version before, open while all was deleted, writes back only the messages.
  return Object.entries(await readMessages(records, account))
    .map(([id, messages]) => [id, uniqueById<IMessage>(messages)] as const)
    .filter(([, messages]) => messages.length)
    .map(([id, messages]) => nameChat(id, messages));
};

export const countOldChats = (account: string) =>
  withOldRecords(async (records) => (await readList(records, account)).length);

/** What localForage kept instead in a browser that it thought couldn't store Blobs. */
interface EncodedBlob {
  __local_forage_encoded_blob: true;
  data: string;
  type?: string;
}
const isEncodedBlob = (value: unknown): value is EncodedBlob =>
  Boolean((value as Partial<EncodedBlob> | undefined)?.__local_forage_encoded_blob);

const FILE_READS = 3;
const FILE_READ_PAUSE_MS = 200;

/**
 * A file of its bytes alone: in WebKit a Blob from one database, stored in another, loses its data once
 * the first one deletes it. Null when it is gone, or its bytes can't be read however often. An error of
 * the database is thrown, as the file may well be there.
 */
const readFile = async (account: string, fileId: string) => {
  for (let read = 1; read <= FILE_READS; read += 1) {
    const kept = await withOldRecords((records) => records.get(`${filePrefix(account)}${fileId}`));
    if (kept === undefined || kept === null) return null;
    try {
      if (isEncodedBlob(kept)) {
        return new Blob([decodeDataUrl(`,${kept.data}`)], { type: kept.type });
      }
      const blob = kept as Blob;
      const bytes = await blob.arrayBuffer();
      if (bytes.byteLength === blob.size) return new Blob([bytes], { type: blob.type });
    } catch (error) {
      console.error('Failed to read an old file', error);
    }
    if (read < FILE_READS) await new Promise((resolve) => setTimeout(resolve, FILE_READ_PAUSE_MS));
  }
  return null;
};

/** While they wait, a video that looks unused may be in one of them. */
export const hasOldChats = async (account: string | null) =>
  Boolean(account && (await countOldChats(account)));

const CHANNEL = 'polychat-old-chats';
/** Calls back when old chats were moved or deleted, here or in another tab. */
export const onOldChatsChange = (listener: () => void) => {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = listener;
  return () => channel.close();
};
const announceChange = () => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(null);
  channel.close();
};

/** In one step, so a cut leaves all of it or none. `check` can still stop it. */
const deleteRecords = async (account: string, check?: (records: Records) => Promise<void>) => {
  await withOldRecords((records) =>
    records.db.transaction('rw', records, async () => {
      await check?.(records);
      await records.bulkDelete([listKey(account), messagesKey(account)]);
      await records.where(':id').startsWith(filePrefix(account)).delete();
    })
  );
  announceChange();
};

/** Waits for a move in another tab, which would bring back some of what is deleted next. */
export const deleteOldChats = async (account: string) => {
  const run = () => deleteRecords(account);
  if (navigator.locks) await navigator.locks.request(moveLock(account), run);
  else await run();
};

/** Why the chats can't be moved, for the person. Nothing was deleted. */
export class MoveError extends Error {}

/** Runs `run` alone, or throws what `reason` says when another tab has the lock. */
const alone = async <T>(name: string, reason: string, run: () => Promise<T>): Promise<T> => {
  if (!navigator.locks) return run();
  // As a value: Firefox reports an error thrown in here as one that nobody caught.
  const outcome = await navigator.locks.request(name, { ifAvailable: true }, (lock) =>
    lock
      ? run().then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        )
      : { error: new MoveError(reason) }
  );
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
};

/**
 * Runs `run` unless another tab is moving them, or a tab with the version before is open, which could
 * write some of it back. A move holds both, so its own lock comes first.
 */
const withoutOtherTabs = <T>(account: string, run: () => Promise<T>) =>
  alone(moveLock(account), 'Another PolyChat tab is moving them right now.', () =>
    alone(
      oldTabLock(account),
      'PolyChat is still open in another tab with the old version. Close or reload that tab first.',
      run
    )
  );

/** For the person who asks for it. Gives how many went. */
export const deleteOldChatsAlone = (account: string) =>
  withoutOtherTabs(account, async () => {
    const count = await countOldChats(account);
    await deleteRecords(account);
    return count;
  });

/** Has the moved chats take each other's places until they are in the order they were in. */
const restoreOrder = (account: string, ids: readonly string[]) =>
  db.transaction('rw', db.chats, async () => {
    const found = await db.chats.bulkGet(ids.map((id) => [account, id]));
    const rows = found.filter((row) => row !== undefined);
    const places = rows.map(({ listedAt }) => listedAt).sort((a, b) => b - a);
    await db.chats.bulkPut(rows.map((row, index) => ({ ...row, listedAt: places[index] })));
  });

/** When it was last changed isn't known, so not later than it was made. */
const keepTime = (_key: unknown, row: { createdAt: number; updatedAt: number }) => {
  row.updatedAt = row.createdAt;
};

/**
 * Rows get the times of what is moved. Writes wait until they are on disk, or a power cut could take
 * them back once the old are gone.
 */
const asMove = async <T>(run: () => Promise<T>) => {
  const { _options: options } = db as unknown as { _options: DexieOptions };
  options.chromeTransactionDurability = 'strict';
  const tables = [db.chats, db.messages];
  tables.forEach((table) => table.hook('creating', keepTime));
  try {
    return await run();
  } finally {
    delete options.chromeTransactionDurability;
    tables.forEach((table) => table.hook('creating').unsubscribe(keepTime));
  }
};

/** The file's hash, however the message keeps it. */
const identify = async (url: string | undefined, fileId: string | undefined) => {
  if (!url || !isBase64Url(url)) return url || fileId;
  try {
    return await hashFile(new Blob([decodeDataUrl(url)]));
  } catch {
    return url;
  }
};

const getFileIdsOf = (message: IMessage) => {
  const { image_url: picture } = message as Partial<IImageMessage>;
  const files: ImageAttachment[] = [
    ...(message.imageAttachments ?? []),
    ...(message.fileAttachments ?? []),
  ];
  return Promise.all([
    ...files.map(({ dataUrl, fileId }) => identify(dataUrl, fileId)),
    identify(picture?.url, picture?.fileId),
  ]);
};

/** Whether `here` has all of the old messages, in order and with their files. It may have more. */
const hasAll = async (
  here: readonly IMessage[],
  old: readonly IMessage[],
  isWhole: (fileId: string) => Promise<boolean>
) => {
  const ids = new Set<string>(old.map(({ id }) => id));
  const copies = here.filter(({ id }) => ids.has(id));
  if (copies.length !== old.length) return false;
  for (const [index, message] of old.entries()) {
    const copy = copies[index];
    if (copy.id !== message.id || !copy.content.startsWith(message.content)) return false;
    const files = await getFileIdsOf(copy);
    if (JSON.stringify(files) !== JSON.stringify(await getFileIdsOf(message))) return false;
  }
  for (const fileId of collectFileIds(copies)) if (!(await isWhole(fileId))) return false;
  return true;
};

const CHATS_PER_WRITE = 25;

/**
 * Adds the old chats to those here, checks that all of them arrived, and only then deletes the old
 * ones. A chat here is never changed (`backup/chats.ts`), so it can be cut off anywhere and tried
 * again. Gives how many there were, and how many of their files this browser had lost before.
 */
export const moveOldChats = (
  store: ReturnType<typeof useStore>,
  onProgress?: (fraction: number) => void
): Promise<{ moved: number; lostFiles: number }> => {
  const account = getActiveWorkspaceAccount();
  if (!account) throw new MoveError('No chats are open.');
  const run = async () => {
    const [{ chatsSection }, section] = await Promise.all([
      import('@/utils/backup/chats'),
      import('@/utils/backup/section'),
    ]);
    const describe = (error: unknown) =>
      isStorageFull(error)
        ? "There's no space left for PolyChat. Free some up on this device, then try again."
        : section.describeFailure(error);
    const checkAccount = () => {
      if (getActiveWorkspaceAccount() !== account) throw new MoveError('The account was changed.');
    };
    const restorer = chatsSection.createRestorer({
      store,
      write: (change) =>
        enqueuePersistence(async () => {
          checkAccount();
          return change();
        }),
    });
    const add = async (items: unknown[]) => {
      const { failed, note, lost } = await restorer.add(items);
      // It gives the text, not the error.
      const full = new DOMException('', 'QuotaExceededError');
      if (failed) {
        throw new MoveError(note === section.describeFailure(full) ? describe(full) : note);
      }
      return Boolean(lost?.length);
    };

    const old = await withOldRecords(async (records) => {
      const list = await readList(records, account);
      const messages = await readMessages(records, account);
      return { list, messages };
    });
    if (!old.list.length) return { moved: 0, lostFiles: 0 };
    const chats = old.list.map((thread) => ({
      thread: upgradeThread(thread),
      messages: uniqueById<IMessage>(old.messages[thread.id]),
      lost: [],
    }));

    try {
      const lostFiles = new Set<string>();
      const fileIds = [...collectFileIds(chats)].filter((fileId) => !isDemoFile(fileId));
      const steps = fileIds.length + chats.length;
      let done = 0;
      for (const fileId of fileIds) {
        const blob = await readFile(account, fileId);
        // One that moved before is here, and no longer there.
        const isLost = blob ? await add([{ key: fileId, blob }]) : !(await readChatFile(fileId));
        if (isLost) lostFiles.add(fileId);
        onProgress?.((done += 1) / steps);
      }
      for (let at = 0; at < chats.length; at += CHATS_PER_WRITE) {
        const batch = chats.slice(at, at + CHATS_PER_WRITE);
        await add(batch);
        onProgress?.((done += batch.length) / steps);
      }

      await restoreOrder(
        account,
        chats.map(({ thread }) => thread.id)
      );

      const listed = new Set<string>((await getThreads()).map(({ id }) => id));
      const whole = new Set<string>();
      const isWhole = async (fileId: string) => {
        if (lostFiles.has(fileId) || isDemoFile(fileId) || whole.has(fileId)) return true;
        if (!(await readChatFile(fileId))) return false;
        whole.add(fileId);
        return true;
      };
      for (const { thread, messages } of chats) {
        const contents = messages.flatMap(({ id, content }) => [id, content]);
        const ids = [thread.id, await section.deriveId(thread.id, ...contents)];
        const here = await getMessages(ids);
        let isHere = false;
        for (const id of ids) {
          isHere ||= listed.has(id) && (await hasAll(here[id] ?? [], messages, isWhole));
        }
        if (!isHere) throw new Error(`Chat ${thread.id} did not arrive whole`);
      }
      checkAccount();
      // A tab of the version before that opened meanwhile may have gone on without its lock.
      await deleteRecords(account, async (records) => {
        const list = await readList(records, account);
        const messages = await readMessages(records, account);
        const isSame =
          JSON.stringify(list) === JSON.stringify(old.list) &&
          list.every(({ id }) => JSON.stringify(messages[id]) === JSON.stringify(old.messages[id]));
        if (!isSame) throw new MoveError('They were changed in another tab meanwhile.');
      });
      return { moved: chats.length, lostFiles: lostFiles.size };
    } catch (error) {
      if (error instanceof MoveError) throw error;
      console.error('Failed to move the old chats', error);
      throw new MoveError(describe(error));
    } finally {
      await restorer
        .finish?.()
        .catch((error) => console.error('Failed to finish moving chats', error));
      if (getActiveWorkspaceAccount() === account) {
        announceRestore(account);
        await store
          .set(loadRestoredAtom)
          .catch((error) => console.error('Failed to load the moved chats', error));
      }
    }
  };
  return withoutOtherTabs(account, () => asMove(run));
};
