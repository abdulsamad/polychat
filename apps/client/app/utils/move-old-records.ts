/*
 * TEMPORARY: moves what the app kept with localForage, in a database of its own (`polychat`), to the
 * tables of `db.ts`: settings, lists, saved videos and Movie Maker. No other code knows that format.
 * Run `utils/move-old-records.test.ts` and `scripts/test-storage.mjs` (see their headers) after
 * changing it. To delete it, follow every import of this file.
 *
 * - What is here already is never replaced, and an item is deleted there only once it reads back here.
 *   So it can be cut off anywhere and goes on the next time the app opens.
 * - Until then it is read from there (`readOld...`). A list or setting is changed only once all of its
 *   group is here (`moveOldGroup`), so what is changed or deleted after its move can't come back.
 * - Without knowing what is there, everything that reads or writes through this file fails: nothing
 *   may take what waits for missing.
 * - One tab moves at a time (a Web Lock), and deleting takes the same lock.
 */
import Dexie, { type DexieOptions, type Table } from 'dexie';
import { toast } from 'sonner';

import { migrateCustomInstructions } from '@/utils/assistants';
import { decodeDataUrl } from '@/utils/data-url';
import * as db from '@/utils/db';
import { hashFile } from '@/utils/file-ids';
import { isStorageFull } from '@/utils/save-status';
import { isOpenInOtherTab, isRecordId, LOCK_WAIT_MS, saveChatFile } from '@/utils/storage';
import { storeRunPictures } from '@/utils/stored-files';

type OldTable = db.ValueTable | db.BlobTable;

interface OldKey {
  key: string;
  table: OldTable;
  /** Of a setting its name, and of a list nothing. */
  id: string;
}

const OLD_DATABASE = 'polychat';

/** Every tab with this file holds it, which tells them from tabs with the version before. */
const NEW_TAB_LOCK = 'polychat-new-tab';
let isMarked = false;
/** Before `storage.ts` takes the lock that every version takes. */
export const markNewTab = () => {
  if (isMarked) return;
  isMarked = true;
  void navigator.locks.request(NEW_TAB_LOCK, { mode: 'shared' }, () => new Promise(() => {}));
};

const isOldTabOpen = async () => {
  const { held = [] } = await navigator.locks.query();
  const newTabs = held.filter(({ name }) => name === NEW_TAB_LOCK).map(({ clientId }) => clientId);
  return held.some(
    ({ name, clientId }) => name?.startsWith('polychat-tab:') && !newTabs.includes(clientId)
  );
};

const OLD_TAB_TOAST_ID = 'old-tab';
let hasToldOfOldTab = false;
/** Once per opening. An old tab says it saved a change, but what is here already wins over it. */
const tellOfOldTab = async () => {
  if (!isMarked || !(await isOldTabOpen()) || hasToldOfOldTab) return;
  hasToldOfOldTab = true;
  toast.warning(
    'PolyChat was updated. Reload your other PolyChat tabs, or changes you make there may be lost.',
    { id: OLD_TAB_TOAST_ID, duration: Infinity, action: { label: 'OK', onClick: () => {} } }
  );
  // Back from reloading them.
  document.addEventListener('visibilitychange', async () => {
    if (!(await isOldTabOpen())) toast.dismiss(OLD_TAB_TOAST_ID);
  });
};

const settingNames = [
  'config',
  'user-settings',
  'has-seen-started-toast',
  'demo-threads-dismissed',
  'empty-chats-cleared',
  'chat-videos-unused',
  'last-backup',
];
const lists: Record<string, db.ListTable> = {
  assistants: 'assistants',
  'saved-reports': 'savedReports',
  'compare-votes': 'compareVotes',
  'compare-suites': 'compareSuites',
  'compare-runs': 'compareRuns',
  'movie-universes': 'movieUniverses',
};
/** One key for each record: `<name>:<account>:<id>`. */
const records: Record<string, OldTable> = {
  'movie-world': 'movieWorlds',
  'movie-stories': 'movieStories',
  'movie-takes': 'movieTakes',
  'chat-video': 'videoData',
  'movie-blob': 'movieBlobs',
};

/** What moves together. The first group is small, and nothing is read before it is here. */
const groups: OldTable[][] = [
  ['settings', 'assistants', 'savedReports', 'compareVotes', 'compareSuites'],
  ['compareRuns'],
  ['movieUniverses', 'movieWorlds', 'movieStories', 'movieTakes'],
];

const isOf = (key: string, account: string) => key.split(':')[1] === account;

/** Null for a key of another account, or one that nothing reads. */
const parseKey = (key: string, account: string): OldKey | null => {
  const [name, , ...rest] = key.split(':');
  if (!isOf(key, account)) return null;
  if (name in records) {
    const id = rest.join(':');
    return isRecordId(id) ? { key, table: records[name], id } : null;
  }
  if (rest.length) return null;
  if (name in lists) return { key, table: lists[name], id: '' };
  return settingNames.includes(name) ? { key, table: 'settings', id: name } : null;
};

/** Undefined when there is no such database, which this never makes. */
const withOld = async <T>(run: (old: Table<unknown, string>) => Promise<T>) => {
  const old = new Dexie(OLD_DATABASE, { cache: 'disabled' });
  try {
    await old.open();
    const [table] = old.tables.filter(({ name }) => name === 'keyvaluepairs');
    return table && (await run(table));
  } catch (error) {
    if ((error as Error).name === 'NoSuchDatabaseError') return undefined;
    throw error;
  } finally {
    old.close();
  }
};

const listKeys = async () =>
  (await withOld((old) => old.toCollection().primaryKeys()))?.filter(
    (key) => typeof key === 'string'
  );

/** As a value, since Firefox reports an error thrown inside a lock as one that nobody caught. */
const alone = async <T>(account: string, run: () => Promise<T>): Promise<T> => {
  if (typeof navigator === 'undefined' || !navigator.locks) return run();
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS);
  try {
    const outcome = await navigator.locks.request(
      `polychat-move:${account}`,
      { signal: waiting.signal },
      () => {
        clearTimeout(timer);
        return run().then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        );
      }
    );
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  } finally {
    clearTimeout(timer);
  }
};

/** Moves going on, as two accounts' may overlap. */
let running = 0;
/**
 * `alone`, with writes that wait for the disk, or a power cut could take them back once the old are
 * gone.
 */
const safely = <T>(account: string, run: () => Promise<T>) =>
  alone(account, async () => {
    const { _options: options } = db.db as unknown as { _options: DexieOptions };
    running += 1;
    options.chromeTransactionDurability = 'strict';
    try {
      return await run();
    } finally {
      running -= 1;
      if (!running) delete options.chromeTransactionDurability;
    }
  });

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A picture is kept by its column's id. */
const isColumn = (column: unknown) =>
  isObject(column) && (!column.image || (isObject(column.image) && isRecordId(column.id)));

interface OldItem {
  table: db.ValueTable;
  row: db.ValueRow<{ id: string }>;
}

/** The items under a key, without what is no item at all, which stays where it is. */
const toItems = (account: string, { key, table, id }: OldKey, value: unknown) => {
  const toItem = (itemId: string, item: unknown, position?: number) => ({
    table: table as db.ValueTable,
    row: { account, id: itemId, position, value: item as { id: string } },
  });
  const isDocument = table !== 'settings' || id === 'config' || id === 'user-settings';
  let items: OldItem[] = [];
  let left: unknown;
  if (id) {
    if (isDocument && !isObject(value)) left = value;
    else items = [toItem(id, value)];
  } else {
    const list = table === 'movieUniverses' ? (value as { universes?: unknown }).universes : value;
    if (Array.isArray(list)) {
      const isUsable = (item: unknown): item is { id: string } =>
        isObject(item) &&
        isRecordId(item.id) &&
        (table !== 'compareRuns' || (Array.isArray(item.columns) && item.columns.every(isColumn)));
      const ids = new Set<string>();
      // The app only ever used the first with an id, so another goes. Left, it would come back.
      const good = list.filter(isUsable).filter(({ id: own }) => !ids.has(own) && ids.add(own));
      items = good.map((item, index) => toItem(item.id, item, index));
      const bad = list.filter((item) => !isUsable(item));
      if (bad.length) left = table === 'movieUniverses' ? { universes: bad } : bad;
    } else left = value;
  }
  if (left !== undefined) console.error(`Part of ${key} can't be read, and stays where it was`);
  return { items, left };
};

/** What the keys hold. */
const collect = async (account: string, keys: readonly OldKey[]) => {
  const values =
    (await withOld((old) => old.bulkGet(keys.map(({ key }) => key)))) ?? keys.map(() => undefined);
  const found = keys.flatMap((key, index) => {
    const value = values[index];
    return value === undefined || value === null
      ? []
      : [{ ...key, value, ...toItems(account, key, value) }];
  });
  const items = found.flatMap((each) => each.items);
  // The text of the old "Custom instructions" becomes an assistant where none was saved yet.
  const config = found.find(({ id }) => id === 'config')?.items[0]?.row.value;
  if (config && !found.some(({ table }) => table === 'assistants')) {
    const { customInstructions } = config as { customInstructions?: unknown };
    const made = migrateCustomInstructions(
      typeof customInstructions === 'string' ? customInstructions : undefined
    );
    // Settings are written here only once the old ones are, so one here was made into one then.
    if (!(await db.readValue(account, 'settings', 'config'))) {
      items.push(
        ...made.map((value, position) => ({
          table: 'assistants' as const,
          row: { account, id: value.id, position, value },
        }))
      );
    }
  }
  return { found, items };
};

/** What a list's key names, or all of a small one: enough to tell if it changed meanwhile. */
const describe = (value: unknown) =>
  Array.isArray(value)
    ? value.map((item: { id?: unknown } | null) => item?.id)
    : isObject(value)
      ? value
      : String(value);

const isList = (table: OldTable): table is db.ListTable =>
  (Object.values(lists) as OldTable[]).includes(table);

/** So that it is tried again from the start. A setting that someone changed since is left. */
const undo = (account: string, added: readonly OldItem[]) =>
  db.db.transaction('rw', db.db.tables, async () => {
    for (const { table, row } of added) {
      if (isList(table)) {
        await db.updateList(account, table, (here) => here.filter(({ id }) => id !== row.id));
      } else if (isSame(await db.readValue(account, table, row.id), row.value)) {
        await db.deleteValues(account, table, [row.id]);
      }
    }
  });

/** Moves settings, lists and documents. */
const moveValues = async (account: string, { waiting }: Move, keys: readonly OldKey[]) => {
  const { found, items } = await collect(account, keys);
  let fileIds: Iterable<string> | undefined;
  const runs = items.filter(({ table }) => table === 'compareRuns');
  if (runs.length) {
    const pictures = await storeRunPictures(
      runs.map(({ row }) => row.value as unknown as Parameters<typeof storeRunPictures>[0][number]),
      (id, blob) => saveChatFile(id, blob, account)
    );
    fileIds = pictures.fileIds;
    runs.forEach(({ row }, index) => {
      row.value = pictures.stored[index] as unknown as { id: string };
    });
  }

  const tables = [...new Set(items.map(({ table }) => table))];
  const added: OldItem[] = [];
  await db.db.transaction('rw', db.db.tables, async () => {
    for (const table of tables) {
      const keys = await db.db[table]
        .where(':id')
        .between([account, Dexie.minKey], [account, Dexie.maxKey])
        .primaryKeys();
      const here = new Set(keys.map(([, id]) => id));
      const missing = items.filter((item) => item.table === table && !here.has(item.row.id));
      if (!missing.length) continue;
      added.push(...missing);
      const own = missing.map(({ row }) => row);
      if (isList(table)) {
        const values = own.map(({ value }) => value);
        await db.updateList(account, table, (here) => [...here, ...values], fileIds);
      } else await db.db[table].bulkPut(own);
    }
  });

  for (const table of tables) {
    const own = added.filter((item) => item.table === table).map(({ row }) => row);
    const copies = await db.db[table].bulkGet(own.map(({ id }) => [account, id]));
    if (own.every(({ value }, index) => isSame(copies[index]?.value, value))) continue;
    await undo(account, added);
    throw new Error(`${table} didn't read back as it was`);
  }

  const changed = new Set<string>();
  await withOld((old) =>
    old.db.transaction('rw', old, async () => {
      for (const { key, value, items: moved, left } of found) {
        // A tab from before the move may have added something since.
        if (!isSame(describe(await old.get(key)), describe(value))) changed.add(key);
        else if (left === undefined) await old.delete(key);
        else if (moved.length) await old.put(left, key);
      }
    })
  );
  for (const { key } of keys) if (!changed.has(key)) waiting.delete(key);
  if (changed.size) throw new Error('A tab with the version before is still saving');
};

/** What localForage kept instead in a browser that it thought couldn't store Blobs. */
const toBlob = (value: unknown) => {
  if (value instanceof Blob) return value;
  const {
    __local_forage_encoded_blob: isEncoded,
    data,
    type,
  } = (value ?? {}) as {
    __local_forage_encoded_blob?: boolean;
    data?: unknown;
    type?: string;
  };
  return isEncoded && typeof data === 'string'
    ? new Blob([decodeDataUrl(`,${data}`)], { type })
    : null;
};

/**
 * A blob of its bytes alone: in WebKit one from another database loses its data once that deletes it.
 * Null when it is gone, or can't be read.
 */
const readOldBlob = async (key: string) => {
  const value = await withOld((old) => old.get(key));
  if (value === undefined || value === null) return null;
  try {
    const blob = toBlob(value);
    const bytes = await blob?.arrayBuffer();
    if (blob && bytes?.byteLength === blob.size) return new Blob([bytes], { type: blob.type });
  } catch (error) {
    console.error('Failed to read an old file', error);
  }
  console.error(`${key} can't be read, and stays where it was`);
  return null;
};

/** Moves a saved video or a file of Movie Maker, unless a whole one is here already. */
const moveBlob = async (account: string, { waiting }: Move, { key, table, id }: OldKey) => {
  const blobs = table as db.BlobTable;
  const blob = await readOldBlob(key);
  if (blob) {
    const readHere = () => db.readBlob(account, blobs, id);
    const here = await readHere();
    if (!here || !(await db.readsBackWhole(here, readHere))) {
      const remove = () =>
        blobs === 'videoData' ? db.deleteVideo(account, id) : db.deleteValues(account, blobs, [id]);
      if (here) await remove();
      // Both leave alone one saved meanwhile, which only the tab that wrote it may remove.
      if (blobs === 'movieBlobs') await db.db.movieBlobs.add({ account, id, blob });
      else if ((await db.writeVideo(account, id, blob)) !== 'written') {
        throw new Error(`${key} is being saved in another tab`);
      }
      const copy = await readHere();
      const isWhole = copy && (await hashFile(copy).catch(() => null)) === (await hashFile(blob));
      if (!isWhole) {
        await remove();
        throw new Error(`${key} didn't read back as it was`);
      }
    }
    await withOld((old) => old.delete(key));
  }
  waiting.delete(key);
};

/** The example chats of the version before, which was all that some browsers had. Nothing reads them. */
const deleteOldExamples = (account: string) =>
  withOld(async (old) => {
    const keys = [`threads:${account}`, `messages:${account}`];
    const [threads, messages] = await old.bulkGet(keys);
    if (!Array.isArray(threads)) return;
    const examples = threads.filter((thread) => thread?.metadata?.isDemo).map(({ id }) => id);
    const hasOthers = Object.keys(messages ?? {}).some((id) => !examples.includes(id));
    if (examples.length === threads.length && !hasOthers) await old.bulkDelete(keys);
  });

/** Keys without an account are from before there were any, or public prices. */
const deleteOldDatabase = async (account: string) => {
  // A tab from before the move could save something between the look and the end.
  if ((await isOpenInOtherTab(account)) || (await isOldTabOpen())) return;
  const keys = await listKeys();
  if (keys && !keys.some((key) => key.includes(':'))) await Dexie.delete(OLD_DATABASE);
};

interface Move {
  /** Not moved yet, by key. */
  waiting: Map<string, OldKey>;
  /** Resolves once the first group is here or can't be moved. Rejects when nobody knows what waits. */
  started: Promise<void>;
  rest?: Promise<void>;
}

/** By account, for as long as the page is open. Exported for the tests, which reload by clearing it. */
export const moves = new Map<string, Move>();
/** So the first screen has the disk to itself. */
const REST_DELAY_MS = 3000;

const attempt = async (step: () => Promise<unknown>) => {
  try {
    await step();
  } catch (error) {
    // It stays there, is read from there, and is tried again the next time the app opens.
    console.error('Failed to move old data', error);
    return !isStorageFull(error);
  }
  return true;
};

const inGroup = ({ waiting }: Move, group: readonly OldTable[]) =>
  [...waiting.values()].filter(({ table }) => group.includes(table));

const moveRest = async (account: string, move: Move) => {
  await move.started;
  const steps: Array<() => Promise<unknown>> = groups.slice(1).map((group) => async () => {
    const keys = inGroup(move, group);
    if (keys.length) await moveValues(account, move, keys);
  });
  // One at a time, so the disk never holds two copies of them all.
  for (const key of inGroup(move, ['videoData', 'movieBlobs'])) {
    steps.push(() => moveBlob(account, move, key));
  }
  for (const step of steps) {
    if (!(await attempt(() => safely(account, step)))) return;
  }
  await attempt(() => deleteOldExamples(account));
  await attempt(() => deleteOldDatabase(account));
};

const getMove = (account: string): Move => {
  let move = moves.get(account);
  if (move) return move;
  const start = async (current: Move) => {
    const keys = await listKeys();
    if (!keys) return;
    for (const key of keys) {
      const old = parseKey(key, account);
      if (old) current.waiting.set(key, old);
    }
    setTimeout(() => {
      void moveOldRest(account);
      tellOfOldTab().catch((error) => console.error('Failed to look for an old tab', error));
    }, REST_DELAY_MS);
    const first = inGroup(current, groups[0]);
    if (first.length) {
      await attempt(() => safely(account, () => moveValues(account, current, first)));
    }
  };
  move = { waiting: new Map(), started: Promise.resolve() };
  moves.set(account, move);
  const current = move;
  current.started = start(current);
  // The next call looks again.
  current.started.catch(() => moves.get(account) === current && moves.delete(account));
  return move;
};

/** Moves what doesn't have to be here before the app shows. It starts by itself, a moment later. */
export const moveOldRest = (account: string) => {
  const move = getMove(account);
  return (move.rest ??= moveRest(account, move));
};

/** What waits, once the first group is here. */
const getWaiting = async (account: string) => {
  const move = getMove(account);
  await move.started;
  return move;
};

export const isWaiting = async (account: string, tables: readonly OldTable[]) =>
  inGroup(await getWaiting(account), tables).length > 0;

export const readOldIds = async (account: string, table: OldTable) =>
  inGroup(await getWaiting(account), [table]).map(({ id }) => id);

/** A setting, document or blob that still waits. */
export const readOldValue = async <T>(account: string, table: OldTable, id: string) => {
  const key = inGroup(await getWaiting(account), [table]).find((old) => old.id === id);
  if (!key) return null;
  if (table === 'videoData' || table === 'movieBlobs') return (await readOldBlob(key.key)) as T;
  return ((await collect(account, [key])).items[0]?.row.value ?? null) as T | null;
};

export const readOldList = async <T>(account: string, table: db.ListTable) => {
  const move = await getWaiting(account);
  // An assistant may still have to be made from the settings.
  const keys = inGroup(move, table === 'assistants' ? ['assistants', 'settings'] : [table]);
  if (!keys.length) return [];
  const { items } = await collect(account, keys);
  return items.flatMap((item) => (item.table === table ? [item.row as db.ValueRow<T>] : []));
};

export const readOldVideoSizes = async (account: string) => {
  const sizes = new Map<string, number>();
  for (const { key, id } of inGroup(await getWaiting(account), ['videoData'])) {
    const blob = toBlob(await withOld((old) => old.get(key)));
    if (blob) sizes.set(id, blob.size);
  }
  return sizes;
};

/** For a change to a list or setting: rejects while what waits of its group can't be moved. */
export const moveOldGroup = async (account: string, table: db.ListTable | 'settings') => {
  const move = await getWaiting(account);
  const group = groups.find((tables) => tables.includes(table))!;
  if (!inGroup(move, group).length) return;
  await safely(account, () => moveValues(account, move, inGroup(move, group)));
};

/** Deletes the account's data that waits, or what `isDeleted` names. It gets null for unknown keys. */
export const deleteOldRecords = async (
  account: string,
  isDeleted: (old: OldKey | null) => boolean = () => true
) => {
  const { waiting } = await getWaiting(account);
  await alone(account, () =>
    withOld((old) =>
      old.db.transaction('rw', old, async () => {
        const keys = (await old.toCollection().primaryKeys()).filter(
          (key) =>
            typeof key === 'string' && isOf(key, account) && isDeleted(parseKey(key, account))
        );
        await old.bulkDelete(keys);
        keys.forEach((key) => waiting.delete(key));
      })
    )
  );
};
