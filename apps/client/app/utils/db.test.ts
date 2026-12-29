// Bundle with esbuild, then run node's test runner (see python/document-text.test.ts for the
// command).
import { changeReads, failWrites, resetStorage } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { IMessage, IThreads } from '@/store';
import {
  db,
  deleteAccountRows,
  hasFile,
  readChats,
  readFile,
  readFileIds,
  readMessages,
  readVideoJobIds,
  removeChats,
  removeUnusedFiles,
  saveMessages,
  updateChats,
  updateChatsWithMessages,
  writeFile,
  type ChatChange,
} from './db';
import { THREAD_VERSION } from './thread-version';

const chat = (id: string, timestamp = 1, name = id) =>
  ({
    id,
    settings: {},
    metadata: { name, timestamp, version: THREAD_VERSION },
  }) as unknown as IThreads[number];
const message = (id: string, content = id, extra: object = {}) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content,
    metadata: { timestamp: 5 },
    ...extra,
  }) as unknown as IMessage;
const withFile = (id: string, fileId: string) =>
  message(id, id, {
    imageAttachments: [
      { id: 'f', name: 'f.csv', mediaType: 'text/csv', size: 1, dataUrl: '', fileId },
    ],
  });
const change = (
  ids: string[],
  changed: IMessage[],
  extra: Partial<ChatChange> = {}
): ChatChange => ({ ids, changed, removedIds: [], isInPlace: false, ...extra });
const save = (
  chatId: string,
  given: ChatChange,
  options: Parameters<typeof saveMessages>[2] = { now: 10 }
) => saveMessages('me', () => ({ chats: { [chatId]: given }, removed: [] }), options);
const contents = async (chatId: string, account = 'me') =>
  ((await readMessages(account, [chatId]))[chatId] ?? []).map(({ content }) => content);

beforeEach(resetStorage);

test('a save writes only the rows that changed, and says when', async () => {
  await save('c', change(['a', 'b'], [message('a'), message('b')]));
  await save('c', change(['a', 'b'], [message('b', 'longer')], { isInPlace: true }), { now: 20 });
  // The same again, as when a tab isn't sure it was written.
  await save('c', change(['a', 'b'], [message('a'), message('b', 'longer')]), { now: 30 });
  const rows = await db.messages.toArray();
  assert.deepEqual(
    rows.map(({ id, createdAt, updatedAt }) => [id, createdAt, updatedAt]),
    [
      ['a', 5, 10],
      ['b', 5, 20],
    ]
  );
});

test('two tabs that change different messages of a chat both keep theirs', async () => {
  await save('c', change(['a', 'b'], [message('a'), message('b')]));
  await save('c', change(['a', 'b', 'mine'], [message('mine')]));
  await save('c', change(['a', 'b', 'theirs'], [message('theirs')]));
  assert.deepEqual(await contents('c'), ['a', 'b', 'mine', 'theirs']);
  // One deleted there is not written again by a change to another.
  await save('c', change(['a'], [], { removedIds: ['b'] }));
  await save('c', change(['a', 'b', 'mine'], [message('mine', 'new')]));
  assert.deepEqual(await contents('c'), ['a', 'new', 'theirs']);
});

test('a chat deleted elsewhere is named instead of coming back in part', async () => {
  await save('c', change(['a', 'b'], [message('a'), message('b')]));
  await removeChats('me', () => ['c']);
  assert.deepEqual(await save('c', change(['a', 'b'], [message('b', 'new')])), ['c']);
  assert.deepEqual(await contents('c'), []);
  assert.deepEqual(await save('c', change(['a', 'b'], [message('a'), message('b')])), []);
  assert.deepEqual(await contents('c'), ['a', 'b']);
});

test('deleting a message leaves what another tab did in the chat', async () => {
  await save('c', change(['a', 'b', 'x'], [message('a'), message('b'), message('x')]));
  await save('c', change(['a', 'b', 'x'], [message('a', 'edited')], { isInPlace: true }));
  const removeB = change(['a', 'x'], [], { removedIds: ['b'], isInPlace: true });
  assert.deepEqual(await save('c', removeB), []);
  assert.deepEqual(await contents('c'), ['edited', 'x']);
  // Also when nothing is left of it there.
  await removeChats('me', () => ['c']);
  assert.deepEqual(await save('c', removeB), []);
  assert.deepEqual(await contents('c'), []);
});

test('a save that names a file which went in between writes nothing', async () => {
  await assert.rejects(
    save('c', change(['a'], [withFile('a', 'gone')]), { fileIds: ['gone'] }),
    /went missing/
  );
  assert.equal(await db.messages.count(), 0);
  // One lost long ago is not among the files just stored, and holds nothing back.
  await save('c', change(['a'], [withFile('a', 'gone')]));
  assert.equal(await db.messages.count(), 1);
});

// Dexie loses its transaction after about 100 awaits that don't reach the database.
const longIds = Array.from({ length: 624 }, (_, index) => `m${index}`);

test('a long chat of text only is saved whole, in its order', async () => {
  assert.deepEqual(
    await save(
      'c',
      change(
        longIds,
        longIds.map((id) => message(id))
      )
    ),
    []
  );
  assert.deepEqual(await contents('c'), longIds);
  assert.equal(await db.fileUses.count(), 0);
});

test('a long chat with a few files keeps what uses them', async () => {
  const files = new Map([
    ['m0', 'x'],
    ['m300', 'y'],
    ['m623', 'z'],
  ]);
  const messages = longIds.map((id) =>
    files.has(id) ? withFile(id, files.get(id)!) : message(id)
  );
  await save('c', change(longIds, messages));
  const listUses = async () =>
    (await db.fileUses.toArray()).map(({ item, fileId }) => [item, fileId]);
  assert.deepEqual(await contents('c'), longIds);
  assert.deepEqual(await listUses(), [...files]);
  // All of them change, one loses its file, one gets another and one is new to files.
  const edited = longIds.map((id) => {
    if (id === 'm300') return withFile(id, 'other');
    if (id === 'm400') return withFile(id, 'new');
    return id === 'm623' ? withFile(id, 'z') : message(id, `${id} edited`);
  });
  await save('c', change(longIds, edited, { isInPlace: true }));
  assert.deepEqual(
    await contents('c'),
    edited.map(({ content }) => content)
  );
  assert.deepEqual(await listUses(), [
    ['m300', 'other'],
    ['m400', 'new'],
    ['m623', 'z'],
  ]);
});

test('a long save that fails at its end leaves nothing behind', async () => {
  await save('old', change(['a'], [withFile('a', 'x')]));
  await save('first', change(['b'], [message('b')]));
  const read = async () => [await db.messages.toArray(), await db.fileUses.toArray()];
  const before = await read();
  const messages = longIds.map((id) => (id === 'm0' ? withFile(id, 'y') : message(id)));
  const saveAll = () =>
    saveMessages('me', () => ({
      chats: {
        first: change(['b', 'c'], [message('b', 'edited'), withFile('c', 'z')]),
        long: change(longIds, messages),
      },
      removed: ['old'],
    }));
  // The last of all writes, after the other chats and the file uses.
  failWrites('messages', (rows) =>
    rows.length === longIds.length ? new Error('The last write failed') : null
  );
  await assert.rejects(saveAll(), /The last write failed/);
  assert.deepEqual(await read(), before);
  failWrites('messages', null);
  assert.deepEqual(await saveAll(), []);
  assert.deepEqual(await contents('long'), longIds);
  assert.deepEqual(await contents('first'), ['edited', 'c']);
  assert.deepEqual(await contents('old'), []);
});

test('the list keeps its order, and a change writes only the chats it changed', async () => {
  await updateChats('me', () => [chat('b', 2), chat('a', 1)], 100);
  await updateChats('me', (chats) => [chat('new', 3), ...chats], 200);
  await updateChats(
    'me',
    (chats) => chats.map((item) => (`${item.id}` === 'a' ? chat('a', 1, 'Renamed') : item)),
    300
  );
  assert.deepEqual(
    (await readChats('me')).map(({ metadata }) => metadata.name),
    ['new', 'b', 'Renamed']
  );
  const rows = await db.chats.toArray();
  assert.deepEqual(
    rows.map(({ id, createdAt, updatedAt }) => [id, createdAt, updatedAt]),
    [
      ['a', 1, 300],
      ['b', 2, 100],
      ['new', 3, 200],
    ]
  );
  const same = await updateChats('me', (chats) => chats, 400);
  assert.equal(same.length, 3);
  assert.ok((await db.chats.toArray()).every(({ updatedAt }) => updatedAt < 400));
});

test('chats put in another order are listed so', async () => {
  await updateChats('me', () => [chat('u', 9), chat('d1', 3), chat('d2', 2)], 100);
  const before = await db.chats.get(['me', 'u']);
  await updateChats('me', ([u, d1, d2]) => [u, d2, chat('new', 1), d1], 200);
  assert.deepEqual(
    (await readChats('me')).map(({ id }) => `${id}`),
    ['u', 'd2', 'new', 'd1']
  );
  assert.deepEqual(await db.chats.get(['me', 'u']), before);
});

test('chats and their messages come and go as one step', async () => {
  failWrites('chats', () => new DOMException('Full', 'QuotaExceededError'));
  const add = () =>
    updateChatsWithMessages('me', ({ chats }) => ({
      chats: [chat('c'), ...chats],
      messages: { c: [withFile('a', 'x'), message('b')] },
    }));
  await assert.rejects(add());
  assert.equal(await db.messages.count(), 0);
  failWrites('chats', null);
  await add();
  assert.equal(await db.fileUses.count(), 1);
  const { chats, removed } = await removeChats('me', () => ['c']);
  assert.deepEqual([chats.length, removed.length], [0, 2]);
  assert.deepEqual([await db.messages.count(), await db.fileUses.count()], [0, 0]);
});

test('what uses a file follows its message', async () => {
  await save('c', change(['a'], [withFile('a', 'x')]));
  await save('c', change(['a'], [withFile('a', 'y')], { isInPlace: true }));
  assert.deepEqual(
    (await db.fileUses.toArray()).map(({ fileId }) => fileId),
    ['y']
  );
  await save('c', change([], [], { removedIds: ['a'] }));
  assert.equal(await db.fileUses.count(), 0);
  const video = { url: 'x', mediaType: 'video/mp4', size: 1, jobId: 'job' };
  await save('c', change(['v'], [message('v', '', { type: 'video_url', video_url: video })]));
  assert.deepEqual([...(await readVideoJobIds('me'))], ['job']);
  assert.deepEqual([...(await readVideoJobIds('you'))], []);
});

test('the sweep takes only files that nothing names, of one account', async () => {
  for (const [account, id] of [
    ['me', 'used'],
    ['me', 'held'],
    ['me', 'loose'],
    ['you', 'loose'],
  ]) {
    assert.ok(await writeFile(account, id, new Blob([id])));
  }
  await save('c', change(['a'], [withFile('a', 'used')]));
  await removeUnusedFiles('me', () => new Set(['held']), new Set(['used']));
  assert.equal((await readFileIds('me')).length, 3);
  await removeUnusedFiles('me', () => new Set(['held']));
  assert.deepEqual((await readFileIds('me')).sort(), ['held', 'used']);
  assert.equal(await (await readFile('you', 'loose'))?.text(), 'loose');
  assert.equal(await db.fileData.count(), 3);
});

test('a file keeps when it first came, and one that does not read back whole goes', async () => {
  assert.ok(await writeFile('me', 'x', new Blob(['x'], { type: 'text/csv' })));
  const [before] = await db.files.toArray();
  assert.ok(await writeFile('me', 'x', new Blob(['x'], { type: 'text/csv' })));
  const [after] = await db.files.toArray();
  assert.deepEqual([after.createdAt, after.size], [before.createdAt, 1]);

  changeReads('fileData', (row: object) => ({ ...row, blob: new Blob([]) }));
  assert.equal(await writeFile('me', 'y', new Blob(['y'])), false);
  // It may be readable again, and other chats may have it.
  assert.equal(await writeFile('me', 'x', new Blob(['x'])), false);
  changeReads('fileData', null);
  assert.deepEqual([await hasFile('me', 'x'), await hasFile('me', 'y')], [true, false]);
});

test('deleting an account leaves the others, also one whose name begins the same', async () => {
  for (const account of ['me', 'me2']) {
    await updateChatsWithMessages(account, () => ({
      chats: [chat('c')],
      messages: { c: [withFile('a', 'x')] },
    }));
    await writeFile(account, 'x', new Blob(['x']));
  }
  await deleteAccountRows('me');
  for (const table of [db.chats, db.messages, db.fileUses, db.files, db.fileData]) {
    const rows = (await table.toArray()) as { account: string }[];
    assert.deepEqual(
      rows.map(({ account }) => account),
      ['me2'],
      table.name
    );
  }
});
