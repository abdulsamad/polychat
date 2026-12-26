// The database of `db.ts` for node tests, on fake-indexeddb. Import it before anything else: Dexie
// looks for IndexedDB as it loads.
import 'fake-indexeddb/auto';
import Dexie, { type DBCore, type DBCoreMutateRequest, type Middleware } from 'dexie';

import type { IMessage, IThreads } from '@/store';
import { DATABASE_NAME, db, saveMessages, updateChats, updateChatsWithMessages } from './db';
import { getActiveWorkspaceAccount, getMessages } from './storage';
import type { StoredTableName } from './storage-keys';

type GetError = (rows: readonly unknown[]) => unknown;

const failures = new Map<StoredTableName, { getError: GetError; withDeletes: boolean }>();
const readers = new Map<StoredTableName, (row: unknown) => unknown>();
const pauses = new Map<StoredTableName, () => number>();

const middleware: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'test',
  create: (core) => ({
    ...core,
    table: (name) => {
      const table = core.table(name);
      // Chained rather than awaited, which can end Dexie's transaction from in here.
      const pause = (request: DBCoreMutateRequest, turns: number): Promise<unknown> =>
        turns > 0
          ? table.get({ trans: request.trans, key: ['none'] }).then(() => pause(request, turns - 1))
          : table.get({ trans: request.trans, key: ['none'] });
      const mutate = (request: DBCoreMutateRequest) => {
        const write = () => {
          const rows = request.type === 'put' || request.type === 'add' ? request.values : null;
          const failure = failures.get(name as StoredTableName);
          const error = (rows || failure?.withDeletes) && failure?.getError(rows ?? []);
          if (error) throw error;
          return table.mutate(request);
        };
        const turns = pauses.get(name as StoredTableName)?.() ?? 0;
        return pause(request, turns).then(write);
      };
      const read = (row: unknown) => readers.get(name as StoredTableName)?.(row) ?? row;
      return {
        ...table,
        mutate,
        get: (request) => table.get(request).then(read),
        getMany: (request) => table.getMany(request).then((rows) => rows.map(read)),
        openCursor: (request) => table.openCursor(request).then((cursor) => (read(null), cursor)),
        query: (request) =>
          table
            .query(request)
            .then((response) => ({ ...response, result: response.result.map(read) })),
      };
    },
  }),
};
db.use(middleware);

/** Every write to the table fails for as long as `getError` gives an error. It gets the rows. */
export const failWrites = (
  table: StoredTableName,
  getError: GetError | null,
  { withDeletes = false } = {}
) => {
  if (getError) failures.set(table, { getError, withDeletes });
  else failures.delete(table);
};

/** Has each row read from the table go through `read`, which may throw. It gets null for a cursor. */
export const changeReads = <T>(table: StoredTableName, read: ((row: T) => T) | null) => {
  if (read) readers.set(table, read as (row: unknown) => unknown);
  else readers.delete(table);
};

/** Each change of the table takes this many turns more. */
export const slowWrites = (table: StoredTableName, getTurns: (() => number) | null) => {
  if (getTurns) pauses.set(table, getTurns);
  else pauses.delete(table);
};

/** The keys of all rows but messages. */
export const listRows = async () => {
  const tables = db.tables.filter(({ name }) => name !== 'messages');
  const keys = await Promise.all(tables.map((table) => table.toCollection().primaryKeys()));
  return keys.flatMap((own, index) =>
    own.map((key) => [tables[index].name, ...[key].flat()].join())
  );
};

/** Empties the database. */
export const resetStorage = async () => {
  failures.clear();
  readers.clear();
  pauses.clear();
  await Promise.all(db.tables.map((table) => table.clear()));
};

/** A connection of its own, as another tab has. A higher `version` is a newer app. */
export const openOtherTab = async (version = db.verno) => {
  const other = new Dexie(DATABASE_NAME, { cache: 'disabled' });
  other
    .version(version)
    .stores(Object.fromEntries(db.tables.map(({ name, schema }) => [name, schema.primKey.src])));
  return other.open();
};

const account = () => {
  const accountId = getActiveWorkspaceAccount();
  if (!accountId) throw new Error('No workspace is active.');
  return accountId;
};

/** Replaces the whole list. */
export const setThreads = async (threads: IThreads) => {
  await updateChats(account(), () => []);
  await updateChats(account(), () => threads);
};

/** Replaces all messages of these chats, and removes those of the others. */
export const setMessages = async (messages: Record<string, IMessage[]>) => {
  const others = Object.keys(await getMessages()).filter((id) => !(id in messages));
  await updateChatsWithMessages(account(), ({ chats }) => ({
    chats,
    messages: { ...Object.fromEntries(others.map((id) => [id, []])), ...messages },
  }));
};

/** Changes messages as another tab does: only those that differ from what is stored. */
export const updateMessages = async (
  change: (
    messages: Record<string, IMessage[]>
  ) => Record<string, IMessage[]> | Promise<Record<string, IMessage[]>>
) => {
  const stored = await getMessages();
  const next = await change(stored);
  if (next === stored) return;
  await saveMessages(account(), () => ({
    chats: Object.fromEntries(
      Object.entries(next).map(([id, messages]) => {
        const before = stored[id] ?? [];
        const ids = messages.map((message) => message.id);
        return [
          id,
          {
            changed: messages.filter((message) => !before.includes(message)),
            removedIds: before
              .map((message) => message.id)
              .filter((messageId) => !ids.includes(messageId)),
            ids,
            isInPlace: false,
          },
        ];
      })
    ),
    removed: Object.keys(stored).filter((id) => !(id in next)),
  }));
};
