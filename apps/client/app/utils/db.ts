/*
 * The database for all of the app's data but API keys. The only file that opens it, and the one place
 * that sets `createdAt` and `updatedAt`. Every function takes the account and nothing here needs the page,
 * so a worker can use it too.
 *
 * Nothing but Dexie calls may be awaited inside a transaction: anything else ends it, in Chromium
 * only sometimes. So files are read, hashed and stored before, and `change` callbacks can't be async.
 */
import Dexie, { type Table } from 'dexie';

import type { IMessage, IThreads } from '@/store';
import {
  chatOwner,
  projectOwner,
  runOwner,
  toFileUses,
  toProjectUses,
  toRunUses,
  type FileUse,
  type RunWithPictures,
} from '@/utils/file-uses';
import { dropKeptFiles } from '@/utils/hosted-files';
import { assignListedAt, assignOrders, moveListed, withOthers } from '@/utils/message-order';
import type { Project } from '@/utils/projects';
import { isStorageFull } from '@/utils/save-status';
import { storedTables, type StoredTableName } from '@/utils/storage-keys';
import { upgradeThread } from '@/utils/thread-version';

type Thread = IThreads[number];

/** `createdAt` is the item's own time. `updatedAt` is when a write last changed the row. */
interface Dated {
  createdAt: number;
  updatedAt: number;
}

export interface ChatRow extends Dated {
  account: string;
  id: string;
  /** Its place in the list, which goes from the largest down. */
  listedAt: number;
  chat: Thread;
}

export interface MessageRow extends Dated {
  account: string;
  chatId: string;
  id: string;
  /** Its place in the chat. */
  order: number;
  message: IMessage;
}

export interface FileRow extends Dated {
  account: string;
  /** The SHA-256 of its bytes. */
  id: string;
  size: number;
  mediaType: string;
}

interface BlobRow {
  account: string;
  id: string;
  blob: Blob;
}

/** A saved video, by the provider's job. Its data is apart, so sizes add up without reading it. */
interface VideoRow {
  account: string;
  id: string;
  size: number;
}

/** A setting, a document or an item of a list. */
interface ValueRow<T = unknown> {
  account: string;
  id: string;
  /** Where in its list, which goes from the smallest up. */
  position?: number;
  value: T;
}

export type ListTable =
  | 'assistants'
  | 'memories'
  | 'projects'
  | 'savedReports'
  | 'compareRuns'
  | 'compareVotes'
  | 'compareSuites'
  | 'movieUniverses';
export type ValueTable = ListTable | 'settings' | 'movieWorlds' | 'movieStories' | 'movieTakes';
export type BlobTable = 'videoData' | 'movieBlobs';

type Rows = {
  chats: ChatRow;
  messages: MessageRow;
  files: FileRow;
  fileData: BlobRow;
  fileUses: FileUse;
  videos: VideoRow;
} & Record<ValueTable, ValueRow> &
  Record<BlobTable, BlobRow>;

export type AppDatabase = Dexie & { [Name in StoredTableName]: Table<Rows[Name], string[]> };

export const DATABASE_NAME = 'polychat-db';
/** How long a tab that has to let go of the database may take to save. */
const CLOSE_WAIT_MS = 2000;

let saveBeforeClosing: () => Promise<unknown> = async () => {};
/** Saves what is pending when a newer version in another tab needs this one to let go. */
export const onStorageOutdated = (save: () => Promise<unknown>) => {
  saveBeforeClosing = save;
};

export const db = new Dexie(DATABASE_NAME, { cache: 'disabled' }) as AppDatabase;
// 3: added `projects`. 4: added `memories`.
db.version(4).stores(
  Object.fromEntries(Object.entries(storedTables).map(([name, { schema }]) => [name, schema]))
);
db.on('versionchange', () => {
  const close = () => db.close({ disableAutoOpen: true });
  const limit = new Promise((resolve) => setTimeout(resolve, CLOSE_WAIT_MS));
  void Promise.race([saveBeforeClosing(), limit]).then(close, close);
  // Dexie's own handler opens it again on the next call, for old code to write to the new tables.
  return false;
});

let isBlocked = false;
const blockedListeners = new Set<() => void>();
const setBlocked = (next: boolean) => {
  isBlocked = next;
  blockedListeners.forEach((listener) => listener());
};
/** Whether a tab with an older version keeps this one from opening the database. */
export const isDatabaseBlocked = () => isBlocked;
export const onDatabaseBlockedChange = (listener: () => void) => {
  blockedListeners.add(listener);
  return () => void blockedListeners.delete(listener);
};
db.on('blocked', () => {
  setBlocked(true);
  return false;
});
db.on('ready', () => setBlocked(false), true);

/**
 * Every write that adds data goes through this. With no space left, the files kept by
 * `hosted-files.ts` go first, since they can be downloaded again, and `write` runs once more.
 */
const withRoom = async <T>(write: () => PromiseLike<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    await dropKeptFiles();
    // Also when there was nothing to drop: another write or tab may have made the room meanwhile.
    return write();
  }
};

/** Every row whose key starts with these. */
const startingWith = <Name extends StoredTableName>(table: Name, ...start: string[]) =>
  (db[table] as Table<Rows[Name], string[]>)
    .where(':id')
    .between([...start, Dexie.minKey], [...start, Dexie.maxKey]);

/** An old item may lack it. */
const timeOf = (item: { metadata?: { timestamp?: number } }) => item.metadata?.timestamp ?? 0;

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Chats

const readRows = async (account: string) =>
  (await startingWith('chats', account).toArray()).sort(
    (a, b) => b.listedAt - a.listedAt || (a.id < b.id ? -1 : 1)
  );

export const readChats = async (account: string): Promise<IThreads> =>
  (await readRows(account)).map(({ chat }) => upgradeThread(chat));

/** Writes what differs between the stored chats and `next`, which has the same objects otherwise. */
const writeChats = async (
  account: string,
  { rows, stored }: { rows: readonly ChatRow[]; stored: IThreads },
  next: IThreads,
  now: number
) => {
  if (next === stored) return;
  const known = new Map(rows.map((row) => [row.id, row]));
  const before = new Map<string, Thread>(stored.map((chat) => [chat.id, chat]));
  const ids = new Set<string>(next.map(({ id }) => id));
  const kept = moveListed([...ids], new Map(rows.map(({ id, listedAt }) => [id, listedAt])));
  const places = new Map([...kept, ...assignListedAt(next, kept, now)]);
  await db.chats.bulkDelete(rows.filter(({ id }) => !ids.has(id)).map(({ id }) => [account, id]));
  await db.chats.bulkPut(
    next
      .filter(
        (chat) =>
          before.get(chat.id) !== chat || places.get(chat.id) !== known.get(chat.id)?.listedAt
      )
      .map((chat) => ({
        account,
        id: chat.id,
        listedAt: places.get(chat.id)!,
        createdAt: known.get(chat.id)?.createdAt ?? timeOf(chat),
        updatedAt: now,
        chat,
      }))
  );
};

/**
 * Reads, changes and writes the chat list as one step, so two tabs never undo each other. `change` is
 * given what is stored now: change only the chats meant, and never hand back a list read earlier. The
 * same list handed back writes nothing.
 */
export const updateChats = (
  account: string,
  change: (chats: IThreads) => IThreads,
  now = Date.now()
): Promise<IThreads> =>
  withRoom(() =>
    db.transaction('rw', db.chats, async () => {
      const rows = await readRows(account);
      const stored: IThreads = rows.map(({ chat }) => upgradeThread(chat));
      const next = change(stored);
      await writeChats(account, { rows, stored }, next, now);
      return next;
    })
  );

// Messages

const inOrder = (rows: MessageRow[]) =>
  rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

/** The messages of these chats, or of all of them, by chat. One without any is left out. */
export const readMessages = async (
  account: string,
  chatIds?: readonly string[]
): Promise<Record<string, IMessage[]>> => {
  const rows = chatIds
    ? await db.transaction('r', db.messages, () =>
        Promise.all(chatIds.map((chatId) => startingWith('messages', account, chatId).toArray()))
      )
    : [await startingWith('messages', account).toArray()];
  const byChat: Record<string, MessageRow[]> = {};
  for (const row of rows.flat()) (byChat[row.chatId] ??= []).push(row);
  return Object.fromEntries(
    Object.entries(byChat).map(([chatId, own]) => [
      chatId,
      inOrder(own).map(({ message }) => message),
    ])
  );
};

const deleteChatMessages = async (account: string, chatId: string) => {
  await startingWith('messages', account, chatId).delete();
  await startingWith('fileUses', account, chatOwner(chatId)).delete();
};

/** Null when its files didn't change, which streaming text never does. */
const getUsesChange = (account: string, chatId: string, message: IMessage, before?: IMessage) => {
  const uses = toFileUses(account, chatId, message);
  const was = before ? toFileUses(account, chatId, before) : [];
  return isSame(uses, was) ? null : { uses, hadUses: was.length > 0 };
};

export interface ChatChange {
  /** The messages that are new or changed. */
  changed: readonly IMessage[];
  /** Those this tab knew and the chat no longer has. Never others, which another tab may have added. */
  removedIds: readonly string[];
  /** All of its messages, in the order shown. */
  ids: readonly string[];
  /** No message is new, and none has moved. */
  isInPlace: boolean;
}

/** False when nothing of the chat is stored any more, so what didn't change has to go in again too. */
const writeMessages = async (
  account: string,
  chatId: string,
  { changed, removedIds, ids, isInPlace }: ChatChange,
  now: number
) => {
  const toKey = (id: string) => [account, chatId, id];
  for (const id of removedIds) {
    await startingWith('fileUses', account, chatOwner(chatId), id).delete();
  }
  await db.messages.bulkDelete(removedIds.map(toKey));
  // Only messages went, which says nothing about the rest of the chat.
  if (isInPlace && !changed.length) return true;

  let rows = isInPlace
    ? (await db.messages.bulkGet(changed.map(({ id }) => toKey(id)))).filter(
        (row) => row !== undefined
      )
    : [];
  // Another tab may have removed one of them.
  const isPlaced = isInPlace && rows.length === changed.length;
  if (!isPlaced) rows = await startingWith('messages', account, chatId).toArray();
  if (!rows.length && ids.length > changed.length) return false;
  const stored = new Map(rows.map((row) => [row.id, row]));
  const known = new Map(rows.map(({ id, order }) => [id, order]));
  const orders = isPlaced ? known : assignOrders(withOthers(ids, known), known);

  const written: MessageRow[] = [];
  const contents = new Map<string, IMessage>(changed.map((message) => [message.id, message]));
  for (const [id, order] of orders) {
    const before = stored.get(id);
    const content = contents.get(id);
    const message = content ?? before?.message;
    // Gone in another tab, and unchanged here.
    if (!message) continue;
    const isUnchanged = !content || (before && isSame(before.message, content));
    if (before?.order === order && isUnchanged) continue;
    written.push({
      account,
      chatId,
      id,
      order,
      createdAt: before?.createdAt ?? timeOf(message),
      updatedAt: now,
      message,
    });
    const change = isUnchanged ? null : getUsesChange(account, chatId, message, before?.message);
    // Awaited only with something to write: Dexie loses the transaction after about 100 awaits
    // that don't call it, so a long chat without files would be saved outside of it.
    if (!change) continue;
    if (change.hadUses) await startingWith('fileUses', account, chatOwner(chatId), id).delete();
    await db.fileUses.bulkPut(change.uses);
  }
  await db.messages.bulkPut(written);
  return true;
};

/** Throws when a file is gone that was stored for the messages about to be written. */
const checkFiles = async (account: string, fileIds: Iterable<string> | undefined) => {
  for (const id of fileIds ?? []) {
    if (!(await db.fileData.where(':id').equals([account, id]).count())) {
      throw new Error('A file went missing before its message was saved');
    }
  }
};

export interface MessageChanges {
  chats: Record<string, ChatChange>;
  /** Chats whose messages go. */
  removed: readonly string[];
}

/**
 * Writes what changed, as one step, and gives the chats that another tab removed meanwhile: they are
 * not written, and need all of their messages given as changed. `getChanges` is asked once the
 * transaction has begun. `fileIds` are the files stored just before for these messages. Never pass
 * others: an example's file is not stored here, and one this browser lost must not keep its chat from
 * being saved.
 */
export const saveMessages = (
  account: string,
  getChanges: () => MessageChanges,
  { fileIds, now = Date.now() }: { fileIds?: Iterable<string>; now?: number } = {}
) =>
  withRoom(() =>
    db.transaction('rw', [db.messages, db.fileUses, db.fileData], async () => {
      const { chats, removed } = getChanges();
      await checkFiles(account, fileIds);
      for (const chatId of removed) await deleteChatMessages(account, chatId);
      const gone: string[] = [];
      for (const [chatId, change] of Object.entries(chats)) {
        if (!(await writeMessages(account, chatId, change, now))) gone.push(chatId);
      }
      return gone;
    })
  );

/** The messages of a chat, in place of any it has. */
const replaceMessages = async (
  account: string,
  chatId: string,
  messages: readonly IMessage[],
  now: number
) => {
  await deleteChatMessages(account, chatId);
  const orders = assignOrders(
    messages.map(({ id }) => id),
    new Map()
  );
  await db.messages.bulkPut(
    messages.map((message) => ({
      account,
      chatId,
      id: message.id,
      order: orders.get(message.id)!,
      createdAt: timeOf(message),
      updatedAt: now,
      message,
    }))
  );
  await db.fileUses.bulkPut(messages.flatMap((message) => toFileUses(account, chatId, message)));
};

export interface StoredChats {
  chats: IThreads;
  /** Of the chats asked for. */
  messages: Record<string, IMessage[]>;
}

/** Changes the list and puts whole chats in it, as one step. `read` names chats to look at first. */
export const updateChatsWithMessages = (
  account: string,
  change: (stored: StoredChats) => StoredChats,
  {
    read = [],
    fileIds,
    now = Date.now(),
  }: { read?: readonly string[]; fileIds?: Iterable<string>; now?: number } = {}
) =>
  withRoom(() =>
    db.transaction('rw', [db.chats, db.messages, db.fileUses, db.fileData], async () => {
      const rows = await readRows(account);
      const stored: IThreads = rows.map(({ chat }) => upgradeThread(chat));
      const next = change({ chats: stored, messages: await readMessages(account, read) });
      await checkFiles(account, fileIds);
      await writeChats(account, { rows, stored }, next.chats, now);
      for (const [chatId, messages] of Object.entries(next.messages)) {
        await replaceMessages(account, chatId, messages, now);
      }
    })
  );

/** Removes the chats `choose` names, with their messages. Gives what is left, and what went. */
export const removeChats = (account: string, choose: (chats: IThreads) => readonly string[]) =>
  db.transaction('rw', [db.chats, db.messages, db.fileUses], async () => {
    const stored = await readChats(account);
    const ids = new Set(choose(stored));
    const removed = Object.values(await readMessages(account, [...ids])).flat();
    await db.chats.bulkDelete([...ids].map((id) => [account, id]));
    for (const id of ids) await deleteChatMessages(account, id);
    return { chats: stored.filter(({ id }) => !ids.has(id)), removed };
  });

// Files

export const hasFile = async (account: string, id: string) =>
  Boolean(await db.files.where(':id').equals([account, id]).count());

/** Null when it isn't here. Its content may still be damaged. */
export const readFile = async (account: string, id: string) =>
  (await db.fileData.get([account, id]))?.blob ?? null;

export const readFileIds = async (account: string) =>
  (await startingWith('files', account).primaryKeys()).map(([, id]) => id);

export const deleteFiles = (account: string, ids: readonly string[]) => {
  const keys = ids.map((id) => [account, id]);
  return db.transaction('rw', [db.files, db.fileData], async () => {
    await db.files.bulkDelete(keys);
    await db.fileData.bulkDelete(keys);
  });
};

/** Writes the file, and gives false when it doesn't read back whole. A new one is then removed. */
export const writeFile = async (account: string, id: string, blob: Blob) => {
  const now = Date.now();
  let isNew = false;
  await withRoom(() =>
    db.transaction('rw', [db.files, db.fileData], async () => {
      const before = await db.files.get([account, id]);
      isNew = !before;
      await db.files.put({
        account,
        id,
        size: blob.size,
        mediaType: blob.type,
        createdAt: before?.createdAt ?? now,
        updatedAt: now,
      });
      await db.fileData.put({ account, id, blob });
    })
  );
  const isWhole = await readsBackWhole(blob, () => readFile(account, id));
  // A damaged one is never removed: other chats may use it, and be able to read it.
  if (!isWhole && isNew) await deleteFiles(account, [id]);
  return isWhole;
};

/** Some browsers keep a Blob's size and lose its data, or hand back an empty one. */
export const readsBackWhole = async (blob: Blob, read: () => Promise<Blob | null>) => {
  try {
    const copy = await read();
    const end = await copy?.slice(-1).arrayBuffer();
    return copy?.size === blob.size && end?.byteLength === Math.min(1, blob.size);
  } catch (error) {
    console.error('Failed to read back a file', error);
    return false;
  }
};

/**
 * Removes the files, or those of `among`, that no stored use names and `isInMemory` doesn't know. One
 * step, so a message saved meanwhile either comes first and keeps its file, or finds it gone.
 */
export const removeUnusedFiles = (
  account: string,
  getUsedInMemory: () => ReadonlySet<string>,
  among?: ReadonlySet<string>
) =>
  db.transaction('rw', [db.fileUses, db.files, db.fileData], async () => {
    const used = new Set(
      (
        (await db.fileUses
          .where('[account+fileId]')
          .between([account, Dexie.minKey], [account, Dexie.maxKey])
          .uniqueKeys()) as unknown as string[][]
      ).map(([, fileId]) => fileId)
    );
    const inMemory = getUsedInMemory();
    const unused = (await readFileIds(account)).filter(
      (id) => !used.has(id) && !inMemory.has(id) && (!among || among.has(id))
    );
    if (unused.length) await deleteFiles(account, unused);
  });

/** The provider jobs of the videos that stored messages show. */
export const readVideoJobIds = async (account: string) =>
  new Set(
    (
      await db.fileUses
        .where('[account+kind+createdAt]')
        .between([account, 'video', Dexie.minKey], [account, 'video', Dexie.maxKey])
        .toArray()
    ).flatMap(({ jobId }) => jobId ?? [])
  );

// Settings, documents and lists

export const readIds = async (account: string, table: ValueTable | BlobTable) =>
  (await startingWith(table, account).primaryKeys()).map(([, id]) => id);

export const readValue = async <T>(account: string, table: ValueTable, id: string) =>
  ((await db[table].get([account, id])) as ValueRow<T> | undefined)?.value ?? null;

export const writeValue = async (account: string, table: ValueTable, id: string, value: unknown) =>
  void (await withRoom(() => db[table].put({ account, id, value })));

export const readList = async <T>(account: string, table: ListTable) =>
  ((await startingWith(table, account).toArray()) as ValueRow<T>[]).sort(
    (a, b) => a.position! - b.position!
  );

/** Compare's lists go by time, newest first, and the others stay in the order they are given. */
const getPosition = (table: ListTable, item: object, index: number) => {
  if (!table.startsWith('compare')) return index;
  const { timestamp, createdAt } = item as { timestamp?: number; createdAt?: number };
  return -(timestamp ?? createdAt ?? 0);
};

/** The lists whose items name files. */
const fileHolders: Partial<
  Record<
    ListTable,
    { getOwner: (id: string) => string; toUses: (account: string, value: unknown) => FileUse[] }
  >
> = {
  compareRuns: {
    getOwner: runOwner,
    toUses: (account, run) => toRunUses(account, run as RunWithPictures),
  },
  projects: {
    getOwner: projectOwner,
    toUses: (account, project) => toProjectUses(account, project as Project),
  },
};

/**
 * Reads, changes and writes a list as one step, so two tabs never undo each other. `change` is given
 * what is stored now. `fileIds` are the files stored just before for these items.
 */
export const updateList = <T extends { id: string }>(
  account: string,
  table: ListTable,
  change: (items: T[]) => T[],
  fileIds?: Iterable<string>
): Promise<T[]> =>
  withRoom(() =>
    db.transaction('rw', [db[table], db.fileUses, db.fileData], async () => {
      const rows = await readList<T>(account, table);
      const next = change(rows.map(({ value }) => value));
      await checkFiles(account, fileIds);
      const known = new Map(rows.map((row) => [row.id, row]));
      const ids = new Set(next.map(({ id }) => id));
      const removed = rows.filter(({ id }) => !ids.has(id));
      const written = next
        .map((value, index) => ({
          account,
          id: value.id,
          position: getPosition(table, value, index),
          value,
        }))
        .filter(({ id, position, value }) => {
          const before = known.get(id);
          const isKept = before && (before.value === value || isSame(before.value, value));
          return !isKept || before.position !== position;
        });
      await db[table].bulkDelete(removed.map(({ id }) => [account, id]));
      await db[table].bulkPut(written);
      const holder = fileHolders[table];
      if (!holder) return next;
      for (const { id } of [...removed, ...written]) {
        await startingWith('fileUses', account, holder.getOwner(id)).delete();
      }
      await db.fileUses.bulkPut(written.flatMap(({ value }) => holder.toUses(account, value)));
      return next;
    })
  );

export const deleteValues = (account: string, table: ValueTable | BlobTable, ids: string[]) =>
  db[table].bulkDelete(ids.map((id) => [account, id]));

// Saved videos and Movie Maker's media

export const readBlob = async (account: string, table: BlobTable, id: string) =>
  (await db[table].get([account, id]))?.blob ?? null;

export const writeMovieBlob = async (account: string, id: string, blob: Blob) =>
  void (await withRoom(() => db.movieBlobs.put({ account, id, blob })));

export const readVideoSizes = async (account: string) =>
  new Map((await startingWith('videos', account).toArray()).map(({ id, size }) => [id, size]));

/** Writes the video, unless it is here already or `isRefused` for the sizes of those here. */
export const writeVideo = (
  account: string,
  id: string,
  blob: Blob,
  isRefused: (sizes: ReadonlyMap<string, number>) => boolean
): Promise<'written' | 'here' | 'refused'> =>
  withRoom(() =>
    db.transaction('rw', [db.videos, db.videoData], async () => {
      const sizes = await readVideoSizes(account);
      if (sizes.has(id)) return 'here';
      if (isRefused(sizes)) return 'refused';
      await db.videos.put({ account, id, size: blob.size });
      await db.videoData.put({ account, id, blob });
      return 'written';
    })
  );

export const deleteVideo = (account: string, id: string) =>
  db.transaction('rw', [db.videos, db.videoData], async () => {
    await db.videos.delete([account, id]);
    await db.videoData.delete([account, id]);
  });

/** Removes the videos `isRemoved` names that no stored message shows, as one step. */
export const removeUnusedVideos = (account: string, isRemoved: (id: string) => boolean) =>
  db.transaction('rw', [db.videos, db.videoData, db.fileUses], async () => {
    const shown = await readVideoJobIds(account);
    for (const id of (await readVideoSizes(account)).keys()) {
      if (isRemoved(id) && !shown.has(id)) await deleteVideo(account, id);
    }
  });

// The whole account

/** Deletes all chats with their messages, videos and files, but for the pictures of Compare. */
export const deleteChatRows = (account: string) =>
  db.transaction(
    'rw',
    [db.chats, db.messages, db.fileUses, db.files, db.fileData, db.videos, db.videoData],
    async () => {
      for (const name of ['chats', 'messages', 'videos', 'videoData'] as const) {
        await startingWith(name, account).delete();
      }
      const ofChats = [account, chatOwner('')];
      await db.fileUses
        .where(':id')
        .between(ofChats, [account, `${chatOwner('')}\uffff`])
        .delete();
      await removeUnusedFiles(account, () => new Set());
    }
  );

/** Deletes all of the account's rows, as one step. */
export const deleteAccountRows = (account: string) => {
  const names = Object.keys(storedTables) as StoredTableName[];
  return db.transaction(
    'rw',
    names.map((name) => db[name]),
    async () => {
      for (const name of names) await startingWith(name, account).delete();
    }
  );
};
