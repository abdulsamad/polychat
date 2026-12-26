// TEMPORARY, with `move-old-chats.ts`. Bundle with esbuild, swapping localforage for an in-memory
// store, then run node's test runner (see chat-queue.test.ts for the command).
// `scripts/test-storage.mjs` tries it in real browsers.
import { failWrites, resetStorage } from './storage.test-helper';
import Dexie from 'dexie';
import { createStore } from 'jotai';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, test } from 'node:test';

import { workspaceReadyAtom, type IMessage, type IThreads } from '@/store';
import { db } from './db';
import { demoFiles } from './demo-files';
import {
  clearLocalData,
  deleteAllChats,
  getMessages,
  getSavedVideo,
  getThreads,
  readChatFile,
  removeVideosOf,
  saveVideo,
  setActiveWorkspaceAccount,
  sweepSavedVideos,
  updateThreadsWithMessages,
} from './lforage';
import {
  countOldChats,
  deleteOldChats,
  deleteOldChatsAlone,
  MoveError,
  moveOldChats,
  onOldChatsChange,
} from './move-old-chats';
import { getMissingFiles, withFiles } from './stored-files';
import { stubFileReader } from './stored-files.test-stub';

stubFileReader();

const chat = (id: string, timestamp: number, metadata: object = {}) =>
  ({
    id,
    settings: { model: 'x', modelConfig: { temperature: 0.5 } },
    metadata: { name: id, timestamp, ...metadata },
  }) as unknown as IThreads[number];
const message = (id: string, extra: object = {}) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content: `Text ${id}`,
    metadata: { timestamp: 5 },
    ...extra,
  }) as unknown as IMessage;
const idOf = (content: string) => createHash('sha256').update(content).digest('hex');
const pointer = (content: string) => ({
  id: content,
  name: `${content}.csv`,
  mediaType: 'text/csv' as const,
  size: content.length,
  dataUrl: '',
  fileId: idOf(content),
});
const inside = (type: string, content: string) => {
  const { fileId: _fileId, ...file } = pointer(content);
  const dataUrl = `data:${type};base64,${Buffer.from(content).toString('base64')}`;
  return { ...file, mediaType: type, dataUrl };
};
const [demoId] = Object.keys(demoFiles);

/** A workspace as the version before left it. */
const fork = { rootId: 'old', parentId: 'old', sourceId: 'old', messageId: 'a', depth: 1 };
const chats = [
  // Not where its time would put it, as an imported chat isn't.
  chat('newest', 35),
  chat('old', 40, { pinned: true }),
  chat('fork', 30, { fork }),
  chat('empty', 20, { nameSource: 'custom' }),
];
const messages: Record<string, IMessage[]> = {
  newest: [
    message('q', {
      imageAttachments: [
        pointer('table'),
        inside('image/png', 'photo'),
        inside('text/plain', 'note'),
      ],
    }),
    message('drawn', {
      role: 'assistant',
      type: 'image_url',
      image_url: { url: inside('image/png', 'drawn').dataUrl, alt: 'A cat', size: '1x1' },
    }),
  ],
  old: [message('a'), message('lost', { imageAttachments: [pointer('lost')] }), message('b')],
  fork: [
    message('a', { imageAttachments: [pointer('damaged'), { ...pointer('d'), fileId: demoId }] }),
  ],
  unlisted: [message('nobody sees it')],
  demo: [message('example')],
};
const demo = chat('demo', 99, { isDemo: true });

const old = new Dexie('polychat');
old.version(0.1).stores({ keyvaluepairs: '' });
const records = old.table<unknown, string>('keyvaluepairs');
const others: Record<string, unknown> = {
  'config:me': { language: 'hi-IN' },
  'threads:other': [chat('theirs', 1)],
  'chat-file:other:x': 'theirs',
};
const seed = async () => {
  await records.bulkPut(Object.values(others), Object.keys(others));
  await records.put([demo, ...chats], 'threads:me');
  await records.put(messages, 'messages:me');
  await records.put(new Blob(['table']), `chat-file:me:${idOf('table')}`);
  await records.put(new Blob(['other bytes']), `chat-file:me:${idOf('damaged')}`);
  await records.put(new Blob(['nobody']), `chat-file:me:${idOf('nobody')}`);
};
const oldKeys = async () =>
  ((await records.toCollection().primaryKeys()) as string[]).filter((key) => !(key in others));

let store = createStore();
const move = () => moveOldChats(store);
const quietly = async <T>(run: () => Promise<T>) => {
  const { error } = console;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = error;
  }
};
const names = async () => (await getThreads()).map(({ metadata }) => metadata.name);

const checkMoved = async () => {
  const threads = await getThreads();
  assert.deepEqual(await names(), ['newest', 'old', 'fork', 'empty']);
  assert.equal(threads[1].metadata.pinned, true);
  assert.deepEqual(threads[2].metadata.fork, fork);
  // As one read from the old storage was.
  assert.deepEqual(threads[0].settings.modelConfig, { webSearch: false });
  const moved = await getMessages();
  assert.doesNotMatch(JSON.stringify(moved), /base64/);
  assert.deepEqual(Object.keys(moved).sort(), ['fork', 'newest', 'old']);
  const whole = await withFiles(moved.newest);
  assert.deepEqual(
    whole[0].imageAttachments?.slice(1),
    messages.newest[0].imageAttachments?.slice(1)
  );
  assert.deepEqual(whole[1], messages.newest[1]);
  assert.deepEqual([moved.old, moved.fork], [messages.old, messages.fork]);
  assert.deepEqual(
    getMissingFiles(await withFiles(moved.old)).map(({ name }) => name),
    ['lost.csv']
  );
  assert.equal(await (await readChatFile(idOf('table')))?.text(), 'table');
  assert.equal(await db.files.count(), 4);
  const rows = await db.chats.toArray();
  assert.deepEqual(rows.map(({ createdAt }) => createdAt).sort(), [20, 30, 35, 40]);
  const messageRows = await db.messages.toArray();
  assert.ok(messageRows.every(({ createdAt }) => createdAt === 5));
  // When they were last changed isn't known, and the move is no change.
  assert.ok([...rows, ...messageRows].every((row) => row.updatedAt === row.createdAt));
  assert.deepEqual(await oldKeys(), []);
  assert.equal(await countOldChats('me'), 0);
  assert.deepEqual(await records.bulkGet(Object.keys(others)), Object.values(others));
};

/** Every write from the given one on fails, in both databases, as if the tab had been closed. */
const { put, delete: remove } = IDBObjectStore.prototype;
const { delete: removeAt } = IDBCursor.prototype;
let writes = 0;
const dieAt = (at: number) => {
  writes = 0;
  const guard = <Args extends unknown[], Result>(real: (...args: Args) => Result) =>
    function (this: unknown, ...args: Args) {
      writes += 1;
      if (writes >= at) throw new Error('The tab is closed');
      return real.apply(this, args);
    };
  IDBObjectStore.prototype.put = guard(put);
  IDBObjectStore.prototype.delete = guard(remove);
  IDBCursor.prototype.delete = guard(removeAt);
};
const live = () => {
  Object.assign(IDBObjectStore.prototype, { put, delete: remove });
  IDBCursor.prototype.delete = removeAt;
};

beforeEach(async () => {
  live();
  await resetStorage();
  await records.clear();
  store = createStore();
  store.set(workspaceReadyAtom, true);
  setActiveWorkspaceAccount('me');
  await seed();
});

test('everything comes over once, without the examples, and lost files are counted', async () => {
  assert.equal(await countOldChats('me'), 4);
  assert.deepEqual(await move(), { moved: 4, lostFiles: 2 });
  await checkMoved();
  assert.deepEqual(await move(), { moved: 0, lostFiles: 0 });
  await checkMoved();
});

test('it is added to the chats that are here, which stay as they are', async () => {
  const here = [message('mine')];
  await updateThreadsWithMessages(() => ({ chats: [chat('here', 45)], messages: { here } }));
  await move();
  assert.deepEqual(await names(), ['here', 'newest', 'old', 'fork', 'empty']);
  assert.deepEqual((await getMessages()).here, here);
});

test('a file that the database fails to give stops the move, and comes with the next', async () => {
  const { get } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, query) {
    if (String(query).startsWith('chat-file:')) throw new DOMException('Lost', 'UnknownError');
    return get.call(this, query);
  };
  try {
    await assert.rejects(quietly(move), MoveError);
  } finally {
    IDBObjectStore.prototype.get = get;
  }
  assert.equal((await oldKeys()).length, 5);
  await move();
  await checkMoved();
});

test('bytes that cannot be read are tried again, and count as lost only then', async () => {
  const { arrayBuffer } = Blob.prototype;
  let failures = 2;
  Blob.prototype.arrayBuffer = function () {
    if (this.size === 'table'.length && (failures -= 1) >= 0) {
      return Promise.reject(new DOMException('No', 'NotReadableError'));
    }
    return arrayBuffer.call(this);
  };
  try {
    assert.deepEqual(await quietly(move), { moved: 4, lostFiles: 2 });
    await checkMoved();
    await resetStorage();
    await seed();
    store = createStore();
    store.set(workspaceReadyAtom, true);
    failures = 3;
    assert.deepEqual(await quietly(move), { moved: 4, lostFiles: 3 });
  } finally {
    Blob.prototype.arrayBuffer = arrayBuffer;
  }
  assert.deepEqual(await oldKeys(), []);
});

test('a file that localForage kept as text comes over', async () => {
  const kept = { __local_forage_encoded_blob: true, data: btoa('table'), type: 'text/csv' };
  await records.put(kept, `chat-file:me:${idOf('table')}`);
  assert.deepEqual(await move(), { moved: 4, lostFiles: 2 });
  await checkMoved();
  assert.equal((await readChatFile(idOf('table')))?.type, 'text/csv');
});

test('an old tab that went on in a moved chat gives a copy, never a change', async () => {
  await move();
  const [kept, copy] = [chat('newest', 50), chat('old', 60)];
  await records.put([kept, copy], 'threads:me');
  await records.put(
    { newest: messages.newest.slice(0, 1), old: [...messages.old, message('late')] },
    'messages:me'
  );
  // Its files moved before, so only the one that never was here is missing.
  assert.deepEqual(await move(), { moved: 2, lostFiles: 1 });
  assert.deepEqual(await names(), ['old (restored)', 'newest', 'old', 'fork', 'empty']);
  const [{ id }] = await getThreads();
  const all = await getMessages();
  assert.equal(all[id].length, 4);
  assert.deepEqual(all.old, messages.old);
  assert.deepEqual(await oldKeys(), []);
});

test('cut off at any write, the old chats are whole and the next try moves them', async () => {
  const before = await oldKeys();
  let cuts = 0;
  for (let at = 1; ; at += 1) {
    await resetStorage();
    setActiveWorkspaceAccount('me');
    await seed();
    dieAt(at);
    const isDone = await quietly(move).then(
      () => true,
      () => false
    );
    live();
    if (isDone && writes < at) break;
    cuts += 1;
    if (!isDone) {
      assert.deepEqual(await oldKeys(), before, `cut at ${at}`);
      assert.equal(await countOldChats('me'), 4);
      await move();
    }
    await checkMoved();
  }
  assert.ok(cuts > 20, `${cuts} cuts`);
});

test('a full disk is said, and leaves the old chats', async () => {
  const before = await oldKeys();
  const full = () => new DOMException('Full', 'QuotaExceededError');
  for (const table of ['fileData', 'messages', 'chats'] as const) {
    failWrites(table, full);
    await quietly(() =>
      assert.rejects(move(), (error) => {
        assert.ok(error instanceof MoveError);
        assert.match(error.message, /no space left/);
        return true;
      })
    );
    failWrites(table, null);
    assert.deepEqual(await oldKeys(), before);
  }
  await move();
  await checkMoved();
});

test('nothing old is deleted when a chat did not arrive as it was', async () => {
  const before = await oldKeys();
  failWrites('messages', (rows) => {
    // A browser that loses part of what it is given.
    for (const row of rows as { message: IMessage }[]) row.message.content = '';
    return undefined;
  });
  await quietly(() => assert.rejects(move(), MoveError));
  failWrites('messages', null);
  assert.deepEqual(await oldKeys(), before);
});

test('chats an old tab changes meanwhile are not deleted', async () => {
  let isLate = false;
  const moving = quietly(() =>
    moveOldChats(store, (fraction) => {
      if (fraction < 1 || isLate) return;
      isLate = true;
      void records.put([chat('late', 70), demo, ...chats], 'threads:me');
    })
  );
  await assert.rejects(moving, /changed in another tab/);
  assert.equal(await countOldChats('me'), 5);
  await move();
  assert.deepEqual(await names(), ['late', 'newest', 'old', 'fork', 'empty']);
});

test('it waits for no tab: an old one has to be closed, and one tab moves', async () => {
  for (const [name, reason] of [
    ['polychat-files:me', /old version/],
    ['polychat-move:me', /moving them right now/],
  ] as const) {
    let release = () => {};
    let released: Promise<unknown> | undefined;
    await new Promise<void>((resolve) => {
      released = navigator.locks.request(name, { mode: 'shared' }, () => {
        resolve();
        return new Promise<void>((free) => (release = free));
      });
    });
    await assert.rejects(move(), reason);
    assert.deepEqual(await getThreads(), []);
    await assert.rejects(deleteOldChatsAlone('me'), reason);
    assert.equal(await countOldChats('me'), 4);
    release();
    await released;
  }
  await move();
  await checkMoved();
});

test('deleting the old chats, all chats or everything takes them and nothing else', async () => {
  await updateThreadsWithMessages(() => ({ chats: [chat('here', 45)], messages: {} }));
  await deleteOldChats('me');
  assert.deepEqual(await oldKeys(), []);
  assert.deepEqual(await names(), ['here']);
  assert.deepEqual(await records.bulkGet(Object.keys(others)), Object.values(others));

  for (const deleteThem of [deleteAllChats, clearLocalData]) {
    await seed();
    await deleteThem();
    assert.deepEqual(await oldKeys(), []);
    assert.deepEqual(await getThreads(), []);
    assert.deepEqual(await records.bulkGet(Object.keys(others)), Object.values(others));
  }
});

test('messages an old tab writes back after a delete are old chats again', async () => {
  let changes = 0;
  const heard = new Promise<void>((resolve) => {
    const stop = onOldChatsChange(() => {
      changes += 1;
      stop();
      resolve();
    });
  });
  assert.equal(await deleteOldChatsAlone('me'), 4);
  await heard;
  assert.equal(changes, 1);
  assert.equal(await deleteOldChatsAlone('me'), 0);

  await records.put({ old: messages.old, gone: [] }, 'messages:me');
  assert.equal(await countOldChats('me'), 1);
  assert.deepEqual(await move(), { moved: 1, lostFiles: 1 });
  assert.deepEqual(await names(), ['Text a']);
  assert.deepEqual((await getMessages()).old, messages.old);
  assert.deepEqual(await oldKeys(), []);
});

test('no saved video is cleaned up while old chats wait, but one is with only examples', async () => {
  const video = (jobId: string) =>
    message(jobId, { type: 'video_url', video_url: { url: '', jobId } });
  const later = Date.now() + 9 * 24 * 60 * 60 * 1000;
  const check = async (isKept: boolean) => {
    await saveVideo('swept', new Blob(['video']));
    await saveVideo('deleted', new Blob(['video']));
    await sweepSavedVideos();
    await sweepSavedVideos([], later);
    assert.equal(Boolean(await getSavedVideo('swept')), isKept);
    await saveVideo('deleted', new Blob(['video']));
    await removeVideosOf([video('deleted')]);
    assert.equal(Boolean(await getSavedVideo('deleted')), isKept);
  };
  await check(true);
  await records.put([demo], 'threads:me');
  assert.equal(await countOldChats('me'), 0);
  await check(false);
  assert.ok((await oldKeys()).includes('threads:me'));
});
