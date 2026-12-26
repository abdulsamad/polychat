// TEMPORARY, goes with move-old-records.ts. Bundle with esbuild, then run node's test runner (see
// chat-queue.test.ts for the command). `scripts/test-storage.mjs` runs the move in real browsers.
import { changeReads, failWrites, resetStorage, setMessages } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import Dexie, { type Table } from 'dexie';

import type { IConfig, IMessage } from '@/store';
import { LEGACY_ASSISTANT_ID } from './assistants';
import { db } from './db';
import { moveOldRest, moves } from './move-old-records';
import * as storage from './storage';
import { withRunPictures } from './stored-files';
import { stubFileReader } from './stored-files.test-stub';

stubFileReader();

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = `data:image/png;base64,${PNG}`;
const clip = (text: string) => new Blob([text], { type: 'video/mp4' });
const run = (id: string, timestamp: number, image?: string) => ({
  id,
  timestamp,
  prompt: `Prompt ${id}`,
  winner: null,
  ...(image && { outputType: 'image' }),
  columns: [
    { id: 'c1', model: 'm', status: 'done', content: 'Hi' },
    {
      id: 'c2',
      model: 'n',
      status: 'done',
      content: '',
      image: image && { url: image, alt: 'A', size: '' },
    },
  ],
});
const withOld = async <T>(use: (old: Table<unknown, string>) => Promise<T>) => {
  const old = new Dexie('polychat');
  old.version(0.2).stores({ keyvaluepairs: '', 'local-forage-detect-blob-support': '' });
  try {
    return await use(old.table('keyvaluepairs'));
  } finally {
    old.close();
  }
};
const putOld = (records: Record<string, unknown>) =>
  withOld((old) => old.bulkPut(Object.values(records), Object.keys(records)));
const oldKeys = async () =>
  (await Dexie.exists('polychat')) ? withOld((old) => old.toCollection().primaryKeys()) : null;

const recordsOf = (account: string) => ({
  [`config:${account}`]: { language: account, customInstructions: 'Old text' },
  [`user-settings:${account}`]: { model: 'gemini', profile: 'normal' },
  [`has-seen-started-toast:${account}`]: true,
  [`last-backup:${account}`]: 123,
  [`assistants:${account}`]: [
    { id: 'b', name: 'B', instructions: 'b', createdAt: 2 },
    { id: 'a', name: 'A', instructions: 'a', createdAt: 1 },
  ],
  [`compare-votes:${account}`]: [{ id: 'v', timestamp: 5, prompt: 'P', results: [], winner: 'm' }],
  [`compare-suites:${account}`]: [{ id: 's', name: 'S', prompts: ['P'], createdAt: 4 }],
  [`compare-runs:${account}`]: [run('r2', 2, picture), run('r1', 1)],
  [`chat-video:${account}:job:1`]: clip('first'),
  [`chat-video:${account}:job-2`]: clip('second'),
  [`movie-universes:${account}`]: { v: 1, universes: [{ id: 'u', name: 'U', createdAt: 1 }] },
  [`movie-world:${account}:u`]: { v: 1, characters: [], locations: [], props: [] },
  [`movie-blob:${account}:m`]: clip('take'),
});

/** What the app sees, wherever it is. */
const look = async () => ({
  config: await storage.getConfig(),
  settings: (await storage.getUserSettings())?.model,
  backup: await storage.getLastBackupTime(),
  assistants: (await storage.updateAssistants()).map(({ id }) => id),
  votes: (await storage.getCompareVotes()).map(({ id }) => id),
  suites: (await storage.getCompareSuites()).map(({ id }) => id),
  runs: await withRunPictures(await storage.getCompareRuns()),
  videos: [...(await storage.getSavedVideoSizes())].sort(),
  video: await (await storage.getSavedVideo('job:1'))?.text(),
  universes: (await storage.getMovieUniverses()).map(({ name }) => name),
  blobs: [...(await storage.getMovieBlobKeys())],
  blob: await (await storage.getMovieBlob('m'))?.text(),
});

const reload = () => moves.clear();
const open = (account: string) => {
  reload();
  storage.setActiveWorkspaceAccount(account);
};
const quiet = async <T>(work: () => Promise<T>) => {
  const { error } = console;
  const said: unknown[] = [];
  console.error = (...args) => void said.push(args.join(' '));
  try {
    await work();
  } finally {
    console.error = error;
  }
  return said;
};

beforeEach(async () => {
  await resetStorage();
  await Dexie.delete('polychat');
});

test('everything of the account moves, and the old database goes with the last account', async () => {
  await putOld({ ...recordsOf('user_1'), ...recordsOf('user_12'), 'openrouter-model-pricing': {} });
  open('user_1');
  const before = await look();
  assert.deepEqual(before.assistants, ['b', 'a']);
  assert.deepEqual(before.videos, [
    ['job-2', 6],
    ['job:1', 5],
  ]);
  assert.equal(before.runs[0].columns[1].image?.url, picture);
  await moveOldRest('user_1');
  assert.deepEqual(await look(), before);
  assert.ok(
    (await oldKeys())?.every((key) => String(key).includes('12') || !`${key}`.includes(':'))
  );
  assert.equal((await oldKeys())?.length, Object.keys(recordsOf('')).length + 1);

  // Its picture is a file now, as in a chat, and is held by a use.
  const [stored] = await storage.getCompareRuns();
  assert.equal(stored.columns[1].image?.url, '');
  assert.equal((await db.fileUses.toArray())[0].owner, 'compare:r2');
  await storage.removeUnusedFiles(() => []);
  assert.deepEqual(await look(), before);

  open('user_12');
  assert.equal((await storage.getConfig())?.language, 'user_12');
  await moveOldRest('user_12');
  assert.equal(await oldKeys(), null);
});

test('cut off after any write, it all shows, and the next opening finishes it', async () => {
  const store = IDBObjectStore.prototype;
  const originals = { put: store.put, add: store.add, delete: store.delete };
  const restore = () => Object.assign(store, originals);
  let writes = 0;
  let last = Infinity;
  for (const [name, original] of Object.entries(originals)) {
    Object.assign(store, {
      [name](...args: unknown[]) {
        if ((writes += 1) > last) throw new Error('Cut off');
        return (original as (...given: unknown[]) => unknown).apply(this, args);
      },
    });
  }
  try {
    let hasEnded = false;
    for (let cut = 0; !hasEnded; cut += 1) {
      const account = `cut-${cut}`;
      last = Infinity;
      await putOld(recordsOf(account));
      open(account);
      writes = 0;
      last = cut;
      await quiet(() => moveOldRest(account));
      hasEnded = writes <= cut;
      last = Infinity;
      const seen = await look();
      open(account);
      await moveOldRest(account);
      const after = await look();
      assert.deepEqual(seen, after, `cut ${cut}`);
      assert.equal(after.runs[0].columns[1].image?.url, picture);
      assert.deepEqual([after.assistants, after.votes, after.video], [['b', 'a'], ['v'], 'first']);
      assert.equal(await oldKeys(), null, `cut ${cut}`);
      if (hasEnded) assert.ok(cut > 25, `${cut}`);
    }
  } finally {
    restore();
  }
});

test('two tabs at once move it once', async () => {
  await putOld(recordsOf('tabs'));
  open('tabs');
  const first = moveOldRest('tabs');
  reload();
  await Promise.all([first, moveOldRest('tabs')]);
  assert.equal(await oldKeys(), null);
  assert.equal((await storage.getCompareRuns()).length, 2);
  assert.deepEqual((await look()).assistants, ['b', 'a']);
});

test('what does not read back as it was stays there, and is moved the next time', async () => {
  await putOld(recordsOf('check'));
  open('check');
  changeReads('assistants', (row: object) => row && { ...row, value: { id: 'a', name: 'Bad' } });
  changeReads('videoData', (row: object) => row && { ...row, blob: clip('wrong') });
  const said = await quiet(() => moveOldRest('check'));
  assert.equal(said.length, 3);
  changeReads('assistants', null);
  changeReads('videoData', null);
  assert.ok((await oldKeys())?.includes('assistants:check'));
  assert.ok((await oldKeys())?.includes('config:check'));
  assert.equal(await db.assistants.count(), 0);
  assert.equal(await db.videoData.count(), 0);
  assert.deepEqual((await look()).assistants, ['b', 'a']);
  assert.equal((await look()).video, 'first');
  open('check');
  await moveOldRest('check');
  assert.equal((await look()).video, 'first');
  assert.equal(await oldKeys(), null);
});

test('on a full disk the app reads it where it is, and settings can still be told apart', async () => {
  await putOld(recordsOf('full'));
  open('full');
  const full = (rows: readonly unknown[]) =>
    rows.length ? new DOMException('Full', 'QuotaExceededError') : undefined;
  for (const table of ['assistants', 'videoData', 'compareRuns', 'fileData'] as const)
    failWrites(table, full);
  await quiet(() => moveOldRest('full'));
  const seen = await look();
  assert.equal(seen.config?.language, 'full');
  assert.deepEqual([seen.assistants, seen.video], [['b', 'a'], 'first']);
  // A change would leave the rest of the list behind.
  await assert.rejects(storage.updateAssistants(() => []));
  await assert.rejects(storage.setConfig({ language: 'mine' } as unknown as IConfig));
  assert.deepEqual((await look()).assistants, ['b', 'a']);
  assert.equal(await storage.saveVideo('job:1', clip('other')), 'saved');
  // Clearing makes room, so it works all the same.
  await storage.clearCompareRuns();
  assert.deepEqual(await storage.getCompareRuns(), []);
  failWrites('assistants', null);
  await storage.updateAssistants((list) => list.slice(1));
  assert.deepEqual((await look()).assistants, ['a']);
  for (const table of ['videoData', 'compareRuns', 'fileData'] as const) failWrites(table, null);
  open('full');
  await moveOldRest('full');
  assert.deepEqual((await look()).assistants, ['a']);
  assert.deepEqual((await look()).runs, []);
  assert.equal((await look()).video, 'first');
});

test('what was changed or deleted since its move does not come back', async () => {
  const account = 'later';
  await putOld(recordsOf(account));
  open(account);
  await moveOldRest(account);
  await storage.setConfig({ language: 'mine' } as unknown as IConfig);
  await storage.updateAssistants((list) => list.filter(({ id }) => id !== 'a'));
  // A tab of the version before had it all open, and saved it once more with something new.
  await putOld({
    [`config:${account}`]: { language: 'old' },
    [`chat-video:${account}:job-3`]: clip('third'),
    [`compare-runs:${account}`]: [run('r3', 3, picture), run('r1', 1)],
  });
  open(account);
  await moveOldRest(account);
  const after = await look();
  assert.equal(after.config?.language, 'mine');
  assert.deepEqual(after.assistants, ['b']);
  assert.deepEqual(
    after.runs.map(({ id }) => id),
    ['r3', 'r2', 'r1']
  );
  assert.equal(after.videos.length, 3);
  assert.equal(await oldKeys(), null);
});

test('an item that can not be used stays there, without holding up the others', async () => {
  await putOld({
    ...recordsOf('bad'),
    'assistants:bad': [null, { id: 'a', name: 'A' }, { name: 'No id' }, 'text'],
    'compare-votes:bad': 'nothing',
    'compare-runs:bad': [{ id: 'x' }, run('r1', 1)],
    'user-settings:bad': 7,
    'chat-video:bad:job-2': { not: 'a blob' },
    'chat-video:bad:undefined': clip('?'),
    'movie-universes:bad': { v: 1, universes: [{ id: 'u', name: 'U', createdAt: 1 }, 3] },
  });
  open('bad');
  const said = await quiet(() => moveOldRest('bad'));
  assert.ok(said.length >= 6);
  const seen = await look();
  assert.deepEqual([seen.assistants, seen.votes, seen.universes], [['a'], [], ['U']]);
  assert.deepEqual(
    seen.runs.map(({ id }) => id),
    ['r1']
  );
  assert.equal(seen.video, 'first');
  assert.deepEqual((await oldKeys())?.sort(), [
    'assistants:bad',
    'chat-video:bad:job-2',
    'chat-video:bad:undefined',
    'compare-runs:bad',
    'compare-votes:bad',
    'movie-universes:bad',
    'user-settings:bad',
  ]);
  assert.deepEqual(await withOld((old) => old.get('assistants:bad')), [
    null,
    { name: 'No id' },
    'text',
  ]);
  // They don't hold up changes, nor come back.
  await storage.updateAssistants(() => []);
  open('bad');
  await quiet(() => moveOldRest('bad'));
  assert.deepEqual((await look()).assistants, []);
});

test('a run whose picture can not be kept does not hold up the others', async () => {
  const bad = { ...run('bad', 3), columns: [{ content: '', image: { url: picture, alt: 'A' } }] };
  await putOld({ 'compare-runs:column': [bad, run('r1', 1)] });
  open('column');
  assert.equal((await quiet(() => moveOldRest('column'))).length, 1);
  assert.deepEqual(
    (await db.compareRuns.toArray()).map(({ id }) => id),
    ['r1']
  );
  assert.deepEqual(await withOld((old) => old.get('compare-runs:column')), [bad]);
  await storage.deleteCompareRuns(['r1']);
  assert.deepEqual(await storage.getCompareRuns(), []);
});

test('of two with one id the first is used, and the other does not come back', async () => {
  await putOld({
    'assistants:twice': [
      { id: 'x', name: 'First' },
      { id: 'x', name: 'Second' },
      { id: 'y', name: 'Y' },
    ],
  });
  open('twice');
  assert.deepEqual(
    (await storage.updateAssistants()).map(({ name }) => name),
    ['First', 'Y']
  );
  await moveOldRest('twice');
  await storage.updateAssistants((list) => list.filter(({ id }) => id !== 'x'));
  open('twice');
  await moveOldRest('twice');
  assert.deepEqual((await look()).assistants, ['y']);
  assert.equal(await oldKeys(), null);
});

test('while the old database can not be looked into, nothing reads as missing or is written', async () => {
  await putOld({ ...recordsOf('shut'), 'config:shut': { language: 'old' } });
  const { open: openDatabase } = IDBFactory.prototype;
  IDBFactory.prototype.open = function (name, version) {
    if (name === 'polychat') throw new DOMException('Internal error', 'UnknownError');
    return openDatabase.call(this, name, version);
  };
  const mine = { language: 'mine' } as unknown as IConfig;
  try {
    open('shut');
    for (const use of [
      storage.getConfig,
      () => storage.setConfig(mine),
      storage.updateAssistants,
      () => storage.updateAssistants(() => []),
      storage.getCompareRuns,
      () => storage.getSavedVideo('job:1'),
      storage.getSavedVideoSizes,
      storage.getMovieBlobKeys,
      () => storage.removeUnusedFiles(() => []),
      storage.sweepMovieStorage,
      storage.clearLocalData,
    ])
      await assert.rejects(use as () => Promise<unknown>, `${use}`);
    await quiet(async () =>
      assert.equal(await storage.saveVideo('job:1', clip('again')), 'failed')
    );
  } finally {
    IDBFactory.prototype.open = openDatabase;
  }
  // Without a reload.
  assert.equal((await storage.getConfig())?.language, 'old');
  await moveOldRest('shut');
  assert.deepEqual([(await look()).assistants, (await look()).video], [['b', 'a'], 'first']);
  assert.equal(await oldKeys(), null);
});

test('the move leaves alone a video saved meanwhile', async () => {
  await putOld({ 'chat-video:race:job': clip('old') });
  open('race');
  let looks = 0;
  changeReads('videoData', (row: object | null) => {
    // Saved by another tab between the look and the write.
    if (!row && (looks += 1) === 1) {
      const saved = { account: 'race', id: 'job' };
      void Dexie.ignoreTransaction(() =>
        db.transaction('rw', [db.videos, db.videoData], async () => {
          await db.videos.put({ ...saved, size: 3 });
          await db.videoData.put({ ...saved, blob: clip('new') });
        })
      );
    }
    return row!;
  });
  assert.equal((await quiet(() => moveOldRest('race'))).length, 1);
  changeReads('videoData', null);
  assert.equal(await (await db.videoData.get(['race', 'job']))?.blob.text(), 'new');
  assert.deepEqual(await oldKeys(), ['chat-video:race:job']);
  open('race');
  await moveOldRest('race');
  assert.equal(await (await storage.getSavedVideo('job'))?.text(), 'new');
  assert.equal(await oldKeys(), null);
});

test('every write of a move waits for the disk, also when moves overlap', async () => {
  const inner = db as unknown as {
    _options: { chromeTransactionDurability?: string };
    _createTransaction: (...args: unknown[]) => unknown;
  };
  const { _createTransaction: create } = inner;
  const seen: unknown[] = [];
  inner._createTransaction = function (...args) {
    // Only a move's own name these.
    if (args[0] === 'readwrite' && (args[1] as string[]).includes('videoData')) {
      seen.push(inner._options.chromeTransactionDurability);
    }
    return create.apply(this, args);
  };
  try {
    for (const account of ['one', 'two']) await putOld(recordsOf(account));
    // So that it goes on for longer than the other.
    for (let id = 0; id < 8; id += 1) await putOld({ [`chat-video:two:more-${id}`]: clip('x') });
    open('one');
    await storage.getConfig();
    const first = moveOldRest('one');
    const changes = [
      storage.deleteCompareRuns(['r1']),
      storage.saveMovieUniverse({ id: 'u2', name: 'V', createdAt: 1 } as never),
    ];
    storage.setActiveWorkspaceAccount('two');
    await Promise.all([first, ...changes, moveOldRest('two')]);
  } finally {
    inner._createTransaction = create;
  }
  assert.ok(seen.length >= 18);
  assert.ok(
    seen.every((durability) => durability === 'strict'),
    seen.join()
  );
  assert.equal(inner._options.chromeTransactionDurability, undefined);
});

test('deleting also clears what still waits, of this account alone', async () => {
  const others = recordsOf('user_12');
  for (const [name, remove] of Object.entries({
    everything: storage.clearLocalData,
    chats: storage.deleteAllChats,
  })) {
    await putOld({ ...recordsOf('user_1'), ...others, 'threads:user_1': [], 'odd:user_1:x': 1 });
    open('user_1');
    await remove();
    await moveOldRest('user_1');
    const seen = await look();
    assert.deepEqual([seen.videos, seen.video], [[], undefined], name);
    if (name === 'everything') {
      assert.deepEqual(
        [seen.config, seen.assistants, seen.runs, seen.universes],
        [null, [], [], []]
      );
      assert.deepEqual((await oldKeys())?.sort(), Object.keys(others).sort());
      for (const table of db.tables) assert.equal(await table.count(), 0, table.name);
    } else {
      assert.equal(seen.runs[0].columns[1].image?.url, picture);
      assert.equal(seen.assistants.length, 2);
    }
  }
});

test('a video that waits counts, plays, is not saved twice, and goes with its chat', async () => {
  await putOld(recordsOf('video'));
  open('video');
  assert.equal(await storage.getSavedVideoBytes(), 11);
  assert.equal(await storage.saveVideo('job:1', clip('again')), 'saved');
  assert.equal(await storage.saveVideo('job-9', clip('new'), 13), 'full');
  const shown = (jobId: string) =>
    ({ id: jobId, role: 'assistant', type: 'video_url', video_url: { jobId } }) as IMessage;
  await setMessages({ chat: [shown('job:1')] });
  assert.deepEqual(await storage.getShownSavedVideos(), [{ jobId: 'job:1', bytes: 5 }]);
  // Two days unused, which only counts once it is here.
  await storage.sweepSavedVideos([], 0);
  await storage.sweepSavedVideos([], 2 * 24 * 60 * 60 * 1000);
  assert.equal((await storage.getSavedVideoSizes()).size, 2);
  await storage.removeVideosOf([shown('job:1'), shown('job-2')]);
  await moveOldRest('video');
  assert.deepEqual([...(await storage.getSavedVideoSizes()).keys()], ['job:1']);
});

test('Movie Maker sweeps nothing while a part of it waits', async () => {
  await putOld({
    ...recordsOf('movies'),
    'movie-stories:movies:u': { v: 1, stories: [{ id: 'st' }], scenes: [] },
    'movie-takes:movies:st': { v: 1, takes: [{ id: 't', mediaBlobKey: 'm' }] },
  });
  await db.movieBlobs.put({ account: 'movies', id: 'loose', blob: clip('loose') });
  open('movies');
  await storage.sweepMovieStorage();
  assert.equal(await db.movieBlobs.count(), 1);
  await moveOldRest('movies');
  await storage.sweepMovieStorage();
  assert.deepEqual([...(await storage.getMovieBlobKeys())], ['m']);
});

test('the old custom instructions become an assistant once', async () => {
  const config = { customInstructions: '  Use metric units.  ' };
  await putOld({ 'config:custom': config });
  open('custom');
  const [made] = await storage.updateAssistants();
  assert.deepEqual([made.id, made.instructions], [LEGACY_ASSISTANT_ID, 'Use metric units.']);
  await storage.updateAssistants(() => []);
  await putOld({ 'config:custom': config });
  open('custom');
  await moveOldRest('custom');
  assert.deepEqual(await storage.updateAssistants(), []);
  // Someone who deleted all of theirs has an empty list.
  await putOld({ 'config:custom-2': config, 'assistants:custom-2': [] });
  open('custom-2');
  assert.deepEqual(await storage.updateAssistants(), []);
});

test('settings saved after a failed first move do not cost the custom instructions', async () => {
  await putOld({ 'config:late': { language: 'old', customInstructions: 'Use metric units.' } });
  failWrites('settings', (rows) => (rows.length ? new Error('Cut off') : undefined));
  open('late');
  await quiet(() => storage.updateAssistants());
  const config = await storage.getConfig();
  failWrites('settings', null);
  await storage.setConfig({ ...config, language: 'mine' } as unknown as IConfig);
  for (const again of [false, true]) {
    if (again) {
      open('late');
      await moveOldRest('late');
    }
    assert.deepEqual((await look()).assistants, [LEGACY_ASSISTANT_ID]);
    assert.equal((await storage.getConfig())?.language, 'mine');
  }
  assert.equal(await oldKeys(), null);
});

test('a video that localForage kept as text is a video again', async () => {
  await putOld({
    'chat-video:text:job': {
      __local_forage_encoded_blob: true,
      type: 'video/mp4',
      data: btoa('clip'),
    },
  });
  open('text');
  assert.equal(await (await storage.getSavedVideo('job'))?.text(), 'clip');
  await moveOldRest('text');
  const moved = await storage.getSavedVideo('job');
  assert.deepEqual([await moved?.text(), moved?.type], ['clip', 'video/mp4']);
  assert.equal(await oldKeys(), null);
});

test('old example chats go, and chats that never moved stay', async () => {
  const example = { id: 'demo', metadata: { isDemo: true } };
  await putOld({ 'threads:ex': [example], 'messages:ex': { demo: [] } });
  open('ex');
  await moveOldRest('ex');
  assert.equal(await oldKeys(), null);
  await putOld({
    'threads:ex': [example, { id: 'own', metadata: {} }],
    'messages:ex': { own: [] },
  });
  open('ex');
  await moveOldRest('ex');
  assert.equal((await oldKeys())?.length, 2);
});

test('with no old data no old database is made', async () => {
  open('new');
  assert.deepEqual(await storage.updateAssistants(), []);
  await moveOldRest('new');
  assert.equal(await Dexie.exists('polychat'), false);
});
