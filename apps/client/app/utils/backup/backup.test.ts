// Bundle with esbuild, then run node's test runner
// from the repository root (the last tests read the source):
//   esbuild apps/client/app/utils/backup/backup.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' '--define:import.meta.env={}' \
//     "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
//     --outfile=/tmp/backup.test.mjs
//   node --test /tmp/backup.test.mjs
import {
  changeReads,
  failWrites,
  listRows,
  resetStorage,
  setThreads,
  setMessages,
  slowWrites,
  updateMessages,
} from '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createStore } from 'jotai';
import { MOVIE_SAMPLES, resolveAiBehaviour, shouldAutoConfirm, type MovieTake } from 'utils';

import {
  assistantsAtom,
  clearThreadMessagesAtom,
  configAtom,
  defaultConfig,
  getDefaultThread,
  incognitoThreadsAtom,
  enqueuePersistence,
  fileHoldersAtom,
  hydrateThreadMessagesAtom,
  messageSaveEffect,
  restoredCountAtom,
  restoreSyncEffect,
  retryUnsaved,
  threadAtom,
  threadMessagesAtom,
  restoringFileIdsAtom,
  threadSaveEffect,
  waitForPersistence,
  workspaceReadyAtom,
  type IMessage,
  type IThreads,
} from '@/store';
import type { Assistant } from '@/utils/assistants';
import { MEMORY_LIMIT_TEXT, type Memory } from '@/utils/memories';
import { findProject, type Project } from '@/utils/projects';
import { MAX_SAVED_REPORTS } from '@/utils/saved-reports/limits';
import type { SavedReport } from '@/utils/saved-reports/schema';
import {
  clearLocalData,
  getChatFile,
  getChatFileIds,
  removeUnusedFiles,
  saveChatFile,
  getCompareRuns,
  getCompareSuites,
  getCompareVotes,
  getConfig,
  getLastBackupTime,
  getMessages,
  getMovieBlob,
  getMovieStories,
  getMovieTakes,
  getMovieUniverses,
  getMovieWorld,
  getSavedVideo,
  getThreads,
  getUserSettings,
  MAX_COMPARE_MEDIA_RUNS,
  MAX_COMPARE_RUNS,
  removeChats,
  deleteAllChats,
  saveCompareRuns,
  saveCompareSuite,
  saveCompareVote,
  saveMovieBlob,
  saveMovieBundle,
  saveMovieStories,
  saveMovieTakes,
  saveMovieUniverse,
  saveVideo,
  setActiveWorkspaceAccount,
  setConfig,
  setUserSettings,
  sweepMovieStorage,
  updateAssistants,
  updateMemories,
  updateProjects,
  updateThreads,
  updateSavedReports,
  type ICompareRun,
  type ICompareVote,
} from '@/utils/storage';
import { resumeMovieTakes } from '@/utils/movie-runner';
import { enqueueMovieWrite } from '@/utils/movie-writes';
import { db } from '@/utils/db';
import { createVault } from '@/utils/byok-vault';
import { getFailedSaves } from '@/utils/save-status';
import { withFiles, withRunPictures } from '@/utils/stored-files';
import { stubFileReader } from '@/utils/stored-files.test-stub';
import {
  backupSectionIds,
  storedKeys,
  storedTables,
  type BackupSectionId,
  type StoredKeyName,
} from '@/utils/storage-keys';

import { createBackup, getBackupParts, inspectBackup, restoreBackup } from './index';
import { backupLimits } from './file';
import {
  BackupFileError,
  BackupLoadError,
  describeCreateError,
  describeMissingChats,
  describeRestore,
  describeRestoreError,
  loadBackup,
} from './messages';
import { runningRestoreAtom, startRestore, stopRestore, type RestoreEnd } from './running-restore';
import { backupSections } from './sections';

stubFileReader();

const deviceStorage = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => deviceStorage.get(key) ?? null,
      setItem: (key: string, value: string) => deviceStorage.set(key, value),
    },
    dispatchEvent: () => true,
  },
  StorageEvent: class {},
});

const openWorkspace = (accountId: string) => {
  setActiveWorkspaceAccount(accountId);
  const store = createStore();
  store.set(workspaceReadyAtom, true);
  return store;
};

beforeEach(async () => {
  await resetStorage();
  deviceStorage.clear();
  openWorkspace('old');
});

const id = (value: number) =>
  `00000000-0000-4000-8000-${`${value}`.padStart(12, '0')}` as IMessage['id'];

const chat = (value: number, metadata: Partial<IThreads[number]['metadata']> = {}) => {
  const thread = getDefaultThread({ model: 'claude-x', modelProvider: 'anthropic' });
  return {
    ...thread,
    id: id(value),
    metadata: { ...thread.metadata, name: `Chat ${value}`, timestamp: value, ...metadata },
  } as IThreads[number];
};
const message = (value: number, content = `Message ${value}`, extra: object = {}) =>
  ({
    id: id(value),
    role: value % 2 ? 'user' : 'assistant',
    type: 'text',
    content,
    metadata: { profile: null, timestamp: value, model: 'claude-x' },
    ...extra,
  }) as IMessage;

const png = 'data:image/png;base64,aGk=';
/** A file kept apart from its message. */
const pointerTo = (content: string) => ({
  id: content,
  name: 'sales.csv',
  mediaType: 'text/csv' as const,
  size: content.length,
  dataUrl: '',
  fileId: createHash('sha256').update(content).digest('hex'),
});
const keepFile = (content: string) =>
  updateMessages(async (stored) => {
    await saveChatFile(pointerTo(content).fileId, new Blob([content], { type: 'text/csv' }));
    return stored;
  });
const readFile = async (content: string) => (await getChatFile(pointerTo(content).fileId))?.text();
const richChat: IMessage[] = [
  message(1, 'What is in this picture?', {
    isLeftOut: true,
    imageAttachments: [{ id: 'a', name: 'a.png', mediaType: 'image/png', size: 2, dataUrl: png }],
  }),
  message(2, 'A cat [1]', {
    reasoning: 'Let me look.',
    sources: [{ url: 'https://example.com', title: 'Cats' }],
    citations: [{ url: 'https://example.com', start: 0, end: 5 }],
    searchQueries: ['cat'],
    arePicturesLeftOut: true,
    wereRefused: true,
    pythonRuns: [{ id: '0', code: 'print(1)', status: 'done', output: '1', note: 'No font' }],
    metadata: {
      profile: 'normal',
      timestamp: 2,
      model: 'claude-x',
      usage: { inputTokens: 3, outputTokens: 4 },
      firstInputTokens: 2,
      timing: { ttftMs: 5, totalMs: 9 },
    },
  }),
  message(3, 'Film it', {
    imageAttachments: [
      pointerTo('kept apart'),
      { ...pointerTo('inside'), dataUrl: 'data:text/csv;base64,aW5zaWRl', fileId: undefined },
    ].map(({ fileId, ...file }) => (fileId ? { ...file, fileId } : file)),
    metadata: { profile: null, timestamp: 3, model: 'veo', videoKey: 'paid-once' },
  }),
  message(4, '', {
    type: 'video_url',
    video_url: {
      url: 'https://example.com/v.mp4',
      mediaType: 'video/mp4',
      size: 5,
      status: 'ready',
      jobId: 'job-1',
      cost: 0.4,
    },
  }),
];

const assistant: Assistant = {
  id: 'writer',
  name: 'Writer',
  instructions: 'Write well.',
  createdAt: 5,
};
/** Every field there is, so one that a backup would drop fails the tests. */
const monthly: Required<SavedReport> = {
  id: 'monthly',
  name: 'Monthly sales',
  createdAt: 6,
  steps: [
    { code: 'd["x"]', stopped: { line: 1 } },
    { code: 'import pandas as pd\nprint(pd.read_csv("sales.csv"))', oldNumbers: ['1,015'] },
  ],
  files: [
    {
      name: 'sales.csv',
      type: 'csv',
      hash: 'a'.repeat(64),
      isOldText: true,
      sheets: ['October', 'Prices'],
      tables: [
        {
          name: '',
          at: 0,
          rows: 12,
          isPart: true,
          totals: 1,
          repeats: 2,
          skipped: 3,
          columns: [
            {
              name: 'Date',
              type: 'date',
              blank: 0,
              dates: { count: 12, from: 1, to: 2, days: 2, order: 'day-first' },
            },
            {
              name: 'Total',
              type: 'number',
              blank: 1,
              isUsed: true,
              numbers: {
                count: 11,
                sum: 1116.5,
                largest: 200,
                zero: 1,
                negative: 2,
                writings: ['plain', 'brackets'],
              },
              odd: 1,
            },
            {
              name: 'Region',
              type: 'category',
              blank: 0,
              kinds: 2,
              isKey: true,
              words: [{ text: 'North', rows: 6 }],
            },
          ],
        },
      ],
    },
  ],
  did: {
    picked: ['Total'],
    notes: [{ kind: 'merge-left', names: ['Region'], rows: [12, 3], lost: [1, 0], more: 2 }],
  },
  changesEachTime: true,
  chatId: 'chat-1',
  lastRun: { time: 7, files: ['nov.csv'] },
};
const run = (value: number, extra: Partial<ICompareRun> = {}): ICompareRun => ({
  id: id(value),
  timestamp: value,
  prompt: 'Compare',
  winner: null,
  columns: [
    {
      id: id(value + 1000),
      model: 'claude-x',
      modelLabel: 'Claude X',
      provider: 'anthropic',
      status: 'done',
      content: 'Hi',
      totalMs: 10,
      arePicturesLeftOut: true,
    },
  ],
  ...extra,
});
const vote: ICompareVote = {
  id: id(1),
  timestamp: 1,
  prompt: 'Compare',
  winner: 'claude-x',
  results: [{ model: 'claude-x', provider: 'anthropic', ttftMs: 1, totalMs: 2, failed: false }],
};

const makeUniverse = () => {
  let count = 0;
  const { bundle, files } = MOVIE_SAMPLES[0].create(
    { newId: () => `m-${++count}`, now: 100 },
    JSON.parse(readFileSync('apps/client/public/movie-samples/halcyon-guard/manifest.json', 'utf8'))
  );
  return { bundle, files };
};

const trip: Project = {
  id: 'trip',
  name: 'Trip',
  instructions: 'Two weeks in April.',
  createdAt: 4,
};

const tea: Memory = { id: 'tea', text: 'I drink tea.', createdAt: 5 };

/** One of everything, in the open workspace. Returns what a restore should bring back. */
const fillWorkspace = async () => {
  await setConfig({
    ...defaultConfig,
    language: 'hi',
    customInstructions: 'Old text',
    usesMemories: false,
    voiceInputLanguage: 'detect',
    readAloudLanguage: 'es-MX',
    readAloudVoice: 'Paulina',
    readAloudSpeed: 1.5,
  });
  await setUserSettings(
    getDefaultThread({ model: 'claude-x', modelProvider: 'anthropic', showDetailedUsage: true })
      .settings
  );
  deviceStorage.set('theme', 'dark').set('polychat-compare-blind', '1');
  await updateAssistants(() => [assistant]);
  await updateMemories(() => [tea]);
  await updateProjects(() => [trip]);
  await updateSavedReports(() => [monthly]);
  await setThreads([
    chat(20, {
      fork: { rootId: id(10), parentId: id(10), sourceId: id(10), messageId: id(2), depth: 1 },
    }),
    chat(10, { pinned: true, projectId: trip.id }),
    chat(1, { isDemo: true }),
  ]);
  await setMessages({ [id(10)]: richChat, [id(20)]: richChat.slice(0, 2), [id(1)]: [message(9)] });
  await keepFile('kept apart');
  await saveVideo('job-1', new Blob(['video'], { type: 'video/mp4' }));
  await saveCompareRuns([run(1), run(2, { outputType: 'image' })]);
  await saveCompareVote(vote);
  await saveCompareSuite({ id: id(3), name: 'Suite', prompts: ['One', 'Two'], createdAt: 3 });
  const { bundle, files } = makeUniverse();
  for (const { blobKey, mediaType } of files) {
    await saveMovieBlob(blobKey, new Blob([`media ${blobKey}`], { type: mediaType }));
  }
  await saveMovieBundle(bundle);
};

/** Everything in the open workspace, for comparing two. */
const snapshot = async () => {
  const universes = await getMovieUniverses();
  return {
    language: (await getConfig())?.language,
    defaults: await getUserSettings(),
    usesMemories: (await getConfig())?.usesMemories,
    voiceInputLanguage: (await getConfig())?.voiceInputLanguage,
    readAloudLanguage: (await getConfig())?.readAloudLanguage,
    readAloudVoice: (await getConfig())?.readAloudVoice,
    readAloudSpeed: (await getConfig())?.readAloudSpeed,
    assistants: await updateAssistants(),
    memories: await updateMemories(),
    projects: await updateProjects(),
    steps: await updateSavedReports(),
    threads: await getThreads(),
    // With the files themselves, which the ones that came back have to have too.
    messages: Object.fromEntries(
      await Promise.all(
        Object.entries(await getMessages()).map(async ([chatId, own]) => [
          chatId,
          await withFiles(own),
        ])
      )
    ),
    runs: await getCompareRuns(),
    votes: await getCompareVotes(),
    suites: await getCompareSuites(),
    movies: await Promise.all(
      universes.map(async (universe) => {
        const { stories, scenes } = await getMovieStories(universe.id);
        return {
          universe,
          world: await getMovieWorld(universe.id),
          stories,
          scenes,
          takes: await Promise.all(stories.map((story) => getMovieTakes(story.id))),
        };
      })
    ),
  };
};

const backUp = async (without: readonly BackupSectionId[] = []) => {
  const parts = (await getBackupParts()).filter((part) => !without.includes(part.id));
  const { file, warnings } = await createBackup(parts);
  assert.deepEqual(warnings, []);
  return file;
};
const everything = new Set(backupSectionIds);
const summaries = (result: Awaited<ReturnType<typeof restoreBackup>>) =>
  Object.fromEntries(result.sections.map(({ id: section, summary }) => [section, summary]));

const notesOf = (result: Awaited<ReturnType<typeof restoreBackup>>) =>
  Object.fromEntries(result.sections.map(({ id: section, note }) => [section, note]));

const linesOf = async (file: Blob) =>
  gunzipSync(new Uint8Array(await file.arrayBuffer()))
    .toString()
    .trimEnd()
    .split('\n');
const fileOf = (lines: readonly unknown[]) =>
  new Blob([
    gzipSync(
      lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') +
        '\n'
    ),
  ]);
/** A file with the given lines between a sound start and end. */
const handmade = (lines: readonly object[], header: object = {}) =>
  fileOf([
    {
      format: 'polychat-backup',
      version: 1,
      createdAt: '2026-12-24T10:00:00.000Z',
      sections: backupSectionIds.map((section) => ({ id: section, label: section, version: 1 })),
      ...header,
    },
    ...lines,
    { end: true, lines: lines.length + 1 },
  ]);
const chatLine = (thread: object, messages: readonly unknown[]) => ({
  section: 'chats',
  item: { thread, messages },
});

test('everything comes back in another browser', async () => {
  await fillWorkspace();
  const before = await snapshot();
  const file = await backUp();

  const summary = await inspectBackup(file);
  assert.deepEqual(
    Object.fromEntries(summary.contents.map(({ id: section, content }) => [section, content])),
    {
      settings: 'Look, language, voice and how new chats begin',
      assistants: '1 assistant',
      memories: '1 memory',
      projects: '1 project',
      'saved-reports': '1 saved report',
      chats: '2 chats',
      videos: '1 video',
      'compare-runs': '2 runs',
      'compare-votes': '1 vote',
      'compare-suites': '1 suite',
      movies: '1 universe',
    }
  );
  assert.ok(summary.contents.every(({ unreadable }) => unreadable === 0));
  assert.equal(summary.isIncomplete, false);
  assert.deepEqual(summary.unknown, []);

  const store = openWorkspace('new');
  deviceStorage.clear();
  const result = await restoreBackup(file, { store, replacing: everything });
  assert.equal(result.reason, undefined);
  assert.equal(result.hasLeftOut, false);
  assert.equal(describeRestore(result).title, 'Your backup is restored');

  const after = await snapshot();
  const isOwn = ({ metadata }: IThreads[number]) => !metadata.isDemo;
  const { [id(1)]: _demo, ...ownMessages } = before.messages!;
  assert.deepEqual(after, {
    ...before,
    threads: before.threads!.filter(isOwn),
    messages: ownMessages,
  });
  assert.equal(await (await getSavedVideo('job-1'))?.text(), 'video');
  assert.equal(await readFile('kept apart'), 'kept apart');
  assert.doesNotMatch(JSON.stringify(await getMessages()), /base64/);
  for (const { blobKey } of makeUniverse().files) {
    assert.equal(await (await getMovieBlob(blobKey))?.text(), `media ${blobKey}`);
  }
  assert.equal(deviceStorage.get('theme'), 'dark');
  assert.equal(deviceStorage.get('polychat-compare-blind'), '1');
  // The open tab has it too, or its next save would write the old values back.
  assert.equal(store.get(configAtom).language, 'hi');
  assert.equal(store.get(assistantsAtom)[0].name, 'Writer');
  assert.equal(store.get(threadMessagesAtom)[id(10)].length, 4);
});

test('what a restore brought is all there after leaving the account and coming back', async () => {
  await fillWorkspace();
  const file = await backUp();
  const store = openWorkspace('new');
  const stop = store.sub(messageSaveEffect, () => {});
  await restoreBackup(file, { store, replacing: everything });
  await waitForPersistence();
  const restored = await snapshot();
  assert.equal(Object.keys(restored.messages).length, 2);

  for (const accounts of [['new'], ['other', 'new']]) {
    for (const accountId of accounts) {
      store.set(workspaceReadyAtom, false);
      store.set(clearThreadMessagesAtom);
      await waitForPersistence();
      setActiveWorkspaceAccount(accountId);
      store.set(workspaceReadyAtom, true);
      // Before the chats are loaded.
      await waitForPersistence();
    }
    assert.deepEqual(await snapshot(), restored);
  }
  stop();
});

test('restoring the same file twice adds nothing', async () => {
  await fillWorkspace();
  const file = await backUp();
  const store = openWorkspace('new');
  await restoreBackup(file, { store, replacing: everything });
  const once = await snapshot();
  const keys = await listRows();
  const result = await restoreBackup(file, { store, replacing: new Set() });
  assert.deepEqual(await snapshot(), once);
  assert.deepEqual(await listRows(), keys);
  assert.equal(describeRestore(result).title, 'You already have everything in this backup');
  assert.deepEqual(summaries(result), {
    settings: 'Kept yours',
    assistants: '1 already here',
    memories: '1 already here',
    projects: '1 already here',
    'saved-reports': '1 already here',
    chats: '2 already here',
    videos: '1 already here',
    'compare-runs': '2 already here',
    'compare-votes': '1 already here',
    'compare-suites': '1 already here',
    movies: '1 already here',
  });
});

test('a chat that went on here stays, and one that lost messages gets a copy, once', async () => {
  await setThreads([chat(1), chat(2)]);
  await setMessages({ [id(1)]: [message(11)], [id(2)]: [message(21), message(22)] });
  const file = await backUp();

  await setMessages({ [id(1)]: [message(11), message(12)], [id(2)]: [message(21)] });
  const store = openWorkspace('old');
  for (const expected of ['1 added, 1 already here', '2 already here']) {
    const result = await restoreBackup(file, { store, replacing: new Set() });
    assert.equal(summaries(result).chats, expected);
    const threads = (await getThreads())!;
    const messages = (await getMessages())!;
    assert.equal(threads.length, 3);
    assert.equal(messages[id(1)].length, 2);
    assert.equal(messages[id(2)].length, 1);
    const copy = threads.find(({ metadata }) => metadata.name === 'Chat 2 (restored)')!;
    assert.deepEqual(
      messages[copy.id].map(({ content }) => content),
      ['Message 21', 'Message 22']
    );
  }
});

test('an assistant changed here stays, and the saved one comes in beside it, once', async () => {
  await updateAssistants(() => [assistant]);
  const file = await backUp();
  await updateAssistants(() => [{ ...assistant, instructions: 'Changed.' }]);
  const store = openWorkspace('old');
  for (let time = 0; time < 2; time += 1) {
    await restoreBackup(file, { store, replacing: new Set() });
    const assistants = await updateAssistants();
    assert.deepEqual(assistants.map(({ name, instructions }) => [name, instructions]).sort(), [
      ['Writer (2)', 'Write well.'],
      ['Writer', 'Changed.'],
    ]);
  }
});

test('a memory changed here stays, and the saved one comes in beside it, once', async () => {
  await updateMemories(() => [tea]);
  const file = await backUp();
  await updateMemories(() => [{ ...tea, text: 'I drink coffee.' }]);
  const store = openWorkspace('old');
  for (const expected of ['1 added', '1 already here']) {
    const result = await restoreBackup(file, { store, replacing: new Set() });
    assert.equal(summaries(result).memories, expected);
    const texts = (await updateMemories()).map(({ text }) => text);
    assert.deepEqual(texts.sort(), ['I drink coffee.', 'I drink tea.']);
  }
});

test('memories that do not fit or cannot be used stay out, and those here stay', async () => {
  const lines = [
    { ...tea, id: 'long', text: 'x'.repeat(201) },
    { ...tea, id: 'empty', text: ' ' },
    { ...tea, id: 'unseen', text: '\u200b\u{e0041}' },
    { ...tea, id: '../path' },
    { ...tea, id: 'same', text: 'Mine 3' },
    { ...tea, id: 'lines', text: 'Two\nlines' },
    { ...tea, id: 'extra', text: 'One too many' },
  ].map((item) => ({ section: 'memories', item }));
  const store = openWorkspace('new');
  const mine = Array.from({ length: 29 }, (_, at) => ({
    id: `mine-${at}`,
    text: `Mine ${at}`,
    createdAt: 10 + at,
  }));
  await updateMemories(() => mine);
  const result = await restoreBackup(handmade(lines), { store, replacing: new Set() });
  assert.deepEqual(await updateMemories(), [{ ...tea, id: 'lines', text: 'Two lines' }, ...mine]);
  assert.match(JSON.stringify(notesOf(result).memories), new RegExp(MEMORY_LIMIT_TEXT));
});

test('a backup from before memories leaves them and their switches as they are', async () => {
  await updateMemories(() => [tea]);
  await setConfig({ ...defaultConfig, sharesMemoriesWithFreeModels: true });
  const file = handmade([{ section: 'settings', item: { config: { language: 'ur' } } }], {
    sections: [{ id: 'settings', label: 'Settings', version: 1 }],
  });
  await restoreBackup(file, { store: openWorkspace('old'), replacing: everything });
  assert.deepEqual(await updateMemories(), [tea]);
  const config = await getConfig();
  assert.deepEqual([config?.language, config?.sharesMemoriesWithFreeModels], ['ur', true]);
});

test('a project changed here stays, and the chats in the file go into it', async () => {
  await updateProjects(() => [trip]);
  await setThreads([chat(1, { projectId: trip.id })]);
  await setMessages({ [id(1)]: [message(11)] });
  const file = await backUp();
  await deleteAllChats();
  const changed = { ...trip, name: 'Japan' };
  await updateProjects(() => [changed]);
  const store = openWorkspace('old');
  for (const added of ['1 added', '1 already here']) {
    const result = await restoreBackup(file, { store, replacing: new Set() });
    assert.equal(summaries(result).chats, added);
    assert.equal(result.hasDifferent, true);
    assert.deepEqual(await updateProjects(), [changed]);
    const [{ metadata }] = await getThreads();
    assert.equal(findProject([changed], metadata), changed);
  }
});

test('projects in a crafted file are checked, and a chat of a missing one still comes in', async () => {
  const lines = [
    { ...trip, id: 'one', name: ' ' },
    { ...trip, id: 'two', instructions: 'x'.repeat(4001) },
    { ...trip, id: '../three' },
    { ...trip, id: 'four', createdAt: 'now' },
    { ...trip, id: 'five', secret: true },
  ].map((item) => ({ section: 'projects', item }));
  const own = chat(1, { projectId: 'gone' });
  const store = openWorkspace('new');
  await restoreBackup(handmade([...lines, chatLine(own, [message(11)])]), {
    store,
    replacing: new Set(),
  });
  assert.deepEqual(await updateProjects(), [{ ...trip, id: 'five' }]);
  const [{ metadata }] = await getThreads();
  assert.equal(findProject(await updateProjects(), metadata), undefined);
});

test('saved reports changed here stay, and the ones in the file come in beside them, once', async () => {
  await fillWorkspace();
  const file = await backUp();
  await updateSavedReports(() => [{ ...monthly, steps: [{ code: 'print(2)' }] }]);
  for (const expected of ['1 added', '1 already here']) {
    const result = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
    assert.equal(summaries(result)['saved-reports'], expected);
  }
  const saved = await updateSavedReports();
  assert.deepEqual(saved.map(({ name }) => name).sort(), ['Monthly sales', 'Monthly sales (2)']);
  const copy = saved.find(({ name }) => name === 'Monthly sales (2)')!;
  assert.deepEqual(copy, { ...monthly, id: copy.id, name: copy.name });
});

test('saved reports in a crafted file are checked, and the list keeps its limit', async () => {
  const lines = [
    { ...monthly, name: 7 },
    { ...monthly, files: [{ ...monthly.files[0], name: '../x.csv' }] },
    { ...monthly, id: 'one', autorun: true },
    { ...monthly, id: 'two', name: 'Second' },
  ].map((item) => ({ section: 'saved-reports', item }));
  await updateSavedReports(() =>
    Array.from({ length: MAX_SAVED_REPORTS - 1 }, (_, at) => ({
      ...monthly,
      id: `s${at}`,
      name: `S${at}`,
    }))
  );
  const store = openWorkspace('old');
  const result = await restoreBackup(handmade(lines), { store, replacing: new Set() });
  const saved = await updateSavedReports();
  assert.equal(saved.length, MAX_SAVED_REPORTS);
  assert.ok(!('autorun' in saved.find(({ id: savedId }) => savedId === 'one')!));
  const part = result.sections.find(({ id: section }) => section === 'saved-reports')!;
  assert.match(part.note ?? '', /most you can keep/);
});

test('settings are replaced only when asked to', async () => {
  await setConfig({ ...defaultConfig, language: 'hi' });
  const file = await backUp();
  await setConfig({ ...defaultConfig, language: 'tr', customInstructions: 'Mine' });
  const [{ question }] = (await inspectBackup(file)).contents;
  assert.equal(question?.isOnByDefault, false);

  const store = openWorkspace('old');
  await restoreBackup(file, { store, replacing: new Set() });
  assert.equal((await getConfig())?.language, 'tr');
  await restoreBackup(file, { store, replacing: new Set(['settings']) });
  assert.equal((await getConfig())?.language, 'hi');
  assert.equal((await getConfig())?.customInstructions, 'Mine');

  openWorkspace('new');
  assert.equal((await inspectBackup(file)).contents[0].question?.isOnByDefault, true);
});

test('settings that may share memories with free models are not taken unasked', async () => {
  await setConfig({ ...defaultConfig, sharesMemoriesWithFreeModels: true });
  await updateMemories(() => [tea]);
  const file = await backUp();
  const isTicked = async () => (await inspectBackup(file)).contents[0].question?.isOnByDefault;

  openWorkspace('with-memories');
  await updateMemories(() => [{ ...tea, id: 'mine' }]);
  assert.equal(await isTicked(), false);
  const { error } = console;
  console.error = () => {};
  changeReads('memories', () => {
    throw new Error('Unreadable');
  });
  assert.equal(await isTicked(), false);
  changeReads('memories', null);
  console.error = error;

  // In a new browser the person's own choice comes along with their memories.
  const store = openWorkspace('new');
  assert.equal(await isTicked(), true);
  await restoreBackup(file, { store, replacing: new Set(['settings']) });
  assert.equal((await getConfig())?.sharesMemoriesWithFreeModels, true);
  assert.deepEqual(await updateMemories(), [tea]);
});

test('a vote made here since stays, and a full history loses nothing', async () => {
  await saveCompareVote(vote);
  await saveCompareRuns([run(5000), run(5001)]);
  const file = await backUp();
  await saveCompareVote({ ...vote, winner: 'tie' });
  await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.deepEqual(
    (await getCompareVotes()).map(({ winner }) => winner),
    ['tie']
  );

  const store = openWorkspace('new');
  const here = Array.from({ length: MAX_COMPARE_RUNS - 1 }, (_, index) => run(index + 1));
  await saveCompareRuns(here);
  const result = await restoreBackup(file, { store, replacing: new Set() });
  assert.equal(summaries(result)['compare-runs'], '1 added, 1 not added');
  const runs = await getCompareRuns();
  assert.equal(runs.length, MAX_COMPARE_RUNS);
  assert.ok(here.every((mine) => runs.some((saved) => saved.id === mine.id)));
  assert.equal(runs[0].timestamp, 5001);
});

test('restored pictures never push out the ones in the history here', async () => {
  const pictures = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      const made = run(from + index, { outputType: 'image' });
      made.columns[0].image = { url: png, alt: '', size: '' };
      return made;
    });
  await saveCompareRuns(pictures(100, 5));
  const file = await backUp();
  const store = openWorkspace('new');
  await saveCompareRuns(pictures(1, 18));
  await restoreBackup(file, { store, replacing: new Set() });
  const runs = await getCompareRuns();
  assert.ok(runs.filter(({ timestamp }) => timestamp < 100).every((mine) => !mine.isMediaPruned));
  assert.equal(runs.filter(({ isMediaPruned }) => !isMediaPruned).length, 20);
});

test('a restore that had to make room counts each thing once', async () => {
  const video = (index: number) => run(index, { outputType: 'video' });
  await saveCompareRuns(Array.from({ length: 5 }, (_, index) => video(100 + index)));
  // Of each, the first is there already, the second differs there, and the third is missing.
  const three = <T extends { id: string }>(first: T) => [
    first,
    { ...first, id: 'second', name: 'Second' },
    { ...first, id: 'third', name: 'Third' },
  ];
  const two = <T extends { id: string }>(first: T, change: Partial<T>) => {
    const [same, other] = three(first);
    return [same, { ...other, ...change }];
  };
  const [milk, water] = ['milk', 'water'].map((id) => ({ ...tea, id, text: `I drink ${id}.` }));
  await updateAssistants(() => three(assistant));
  await updateMemories(() => [tea, milk, water]);
  await updateProjects(() => three(trip));
  await updateSavedReports(() => three(monthly));
  await setThreads([chat(3), chat(2), chat(1)]);
  await setMessages({
    [id(1)]: [message(1, 'Hello')],
    [id(2)]: [message(2, 'Hello')],
    [id(3)]: [message(3, 'Hello')],
  });
  const file = await backUp();
  const restore = async (isFull: boolean) => {
    const store = openWorkspace(`room-${isFull}`);
    await saveCompareRuns(Array.from({ length: 18 }, (_, index) => video(1 + index)));
    await updateAssistants(() => two(assistant, { instructions: 'Mine.' }));
    await updateMemories(() => [tea, { ...milk, text: 'Mine.' }]);
    await updateProjects(() => two(trip, { instructions: 'Mine.' }));
    await updateSavedReports(() => two(monthly, { steps: [{ code: 'mine' }] }));
    await setThreads([chat(2), chat(1)]);
    await setMessages({ [id(1)]: [message(1, 'Hello')], [id(2)]: [message(2, 'Mine')] });
    const tables = [
      'assistants',
      'chats',
      'compareRuns',
      'memories',
      'projects',
      'savedReports',
    ] as const;
    let failures = 0;
    for (const table of tables) {
      let hasFailed = !isFull;
      failWrites(table, () => {
        if (hasFailed) return undefined;
        hasFailed = true;
        failures += 1;
        return new DOMException('Full', 'QuotaExceededError');
      });
    }
    const result = await restoreBackup(file, { store, replacing: new Set() });
    for (const table of tables) failWrites(table, null);
    assert.equal(failures, isFull ? tables.length : 0);
    return [summaries(result), notesOf(result)];
  };
  assert.deepEqual(await restore(true), await restore(false));
});

const isVideoTake = ({ tier, mediaBlobKey, deletedAt }: MovieTake) =>
  tier !== 'preview' && Boolean(mediaBlobKey) && !deletedAt;
const takesOf = async (universeId: string) => {
  const { stories } = await getMovieStories(universeId);
  const found = await Promise.all(
    stories.map(async ({ id: storyId }) => ({ storyId, takes: await getMovieTakes(storyId) }))
  );
  return found.find(({ takes }) => takes.length)!;
};
/** As Movie Maker does it. */
const deleteTake = async (universeId: string) => {
  const { storyId, takes } = await takesOf(universeId);
  const { mediaBlobKey, contactSheetBlobKey: _sheet, ...take } = takes.find(isVideoTake)!;
  await saveMovieTakes(
    storyId,
    takes.map((entry) => (entry.id === take.id ? { ...take, deletedAt: 5 } : entry))
  );
  // The sweep comes right after a write that held sweeps off.
  await enqueueMovieWrite(async () => {}, { sweep: true });
  return mediaBlobKey!;
};

test('a universe that lost a take or a story comes back whole as a copy, once', async () => {
  await fillWorkspace();
  const file = await backUp();
  const full = (await snapshot()).movies[0];
  const [universe] = await getMovieUniverses();
  const blobKey = await deleteTake(universe.id);
  assert.equal(await getMovieBlob(blobKey), null);
  const store = openWorkspace('old');
  for (const expected of ['1 added', '1 already here']) {
    const result = await restoreBackup(file, { store, replacing: everything });
    assert.equal(summaries(result).movies, expected);
    const { movies } = await snapshot();
    assert.deepEqual(
      movies.map(({ universe: { name } }) => name),
      [universe.name, `${universe.name} (restored)`]
    );
    // The copy has all of it, under ids of its own.
    assert.equal(movies[1].takes.flat().length, full.takes.flat().length);
    assert.ok(movies[1].takes.flat().every(({ deletedAt }) => !deletedAt));
    assert.ok(await getMovieBlob(blobKey));
    const ids = new Set(JSON.stringify(full).match(/m-\d+/g));
    const blobKeys = new Set(makeUniverse().files.map((entry) => entry.blobKey));
    for (const [text] of JSON.stringify({
      ...movies[1],
      universe: { ...movies[1].universe, sourceUniverseId: '' },
    }).matchAll(/"(m-\d+)"/g)) {
      assert.ok(blobKeys.has(text.slice(1, -1)), `${text} still points at the original`);
    }
    assert.ok(ids.size > 50);
  }

  // Newer here, and with its stories gone.
  const other = openWorkspace('new');
  await restoreBackup(file, { store: other, replacing: new Set() });
  await saveMovieStories(universe.id, { stories: [], scenes: [] });
  await saveMovieUniverse({ ...universe, updatedAt: universe.updatedAt + 9 });
  assert.equal(
    summaries(await restoreBackup(file, { store: other, replacing: new Set() })).movies,
    '1 added'
  );
});

test('universes and settings with a language code from before come back', async () => {
  await fillWorkspace();
  const text = (await linesOf(await backUp()))
    .join('\n')
    .replaceAll('"language":"en"', '"language":"en-IN"')
    .replaceAll('"language":"hi"', '"language":"hi-IN"');
  assert.match(text, /"language":"en-IN"[^]*"language":"hi-IN"|"hi-IN"[^]*"en-IN"/);
  const file = fileOf(text.split('\n'));
  const [universe] = await getMovieUniverses();
  await saveMovieUniverse({ ...universe, language: 'en-IN' as never });
  assert.equal((await getMovieUniverses())[0].language, 'en');
  const same = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.equal(summaries(same).movies, '1 already here');
  assert.equal(notesOf(same).movies, undefined);

  const result = await restoreBackup(file, { store: openWorkspace('new'), replacing: everything });
  assert.equal(summaries(result).movies, '1 added');
  assert.equal(summaries(result).settings, 'Restored');
  assert.equal((await getMovieUniverses())[0].language, 'en');
  assert.equal((await getConfig())?.language, 'hi');
});

test('a take made without touching its universe still comes along', async () => {
  await fillWorkspace();
  const older = await backUp();
  const [universe] = await getMovieUniverses();
  const { storyId, takes } = await takesOf(universe.id);
  await saveMovieBlob('paid-media', new Blob(['paid'], { type: 'video/mp4' }));
  await saveMovieTakes(storyId, [
    ...takes,
    { ...takes[0], id: 'paid', mediaBlobKey: 'paid-media' },
  ]);
  const newer = await backUp();
  const store = openWorkspace('new');
  await restoreBackup(older, { store, replacing: new Set() });
  await restoreBackup(newer, { store, replacing: new Set() });
  assert.equal(await (await getMovieBlob('paid-media'))?.text(), 'paid');
  assert.equal((await getMovieUniverses()).length, 2);
  // The one with more keeps standing for the older file.
  const again = openWorkspace('third');
  await restoreBackup(newer, { store: again, replacing: new Set() });
  const result = await restoreBackup(older, { store: again, replacing: new Set() });
  assert.equal(summaries(result).movies, '1 already here');
  assert.equal(result.hasDifferent, true);
  assert.equal(describeRestore(result).title, 'Nothing was added');
});

test('a restored universe asks before it spends, whatever limit the file has', async () => {
  await fillWorkspace();
  const [universe] = await getMovieUniverses();
  await saveMovieUniverse({
    ...universe,
    ai: { ...universe.ai, spend: 'auto-all-under-limit', autoConfirmLimit: 500 },
  });
  const { stories, scenes } = await getMovieStories(universe.id);
  await saveMovieStories(universe.id, {
    scenes,
    stories: stories.map((story) => ({
      ...story,
      aiOverride: { spend: 'auto-all-under-limit', autoConfirmLimit: 900 },
    })),
  });
  const file = await backUp();
  // Here, where the person allowed it, it stays, and is no difference.
  const same = await restoreBackup(file, { store: createStore(), replacing: new Set() });
  assert.equal(same.hasDifferent, false);
  assert.equal((await getMovieUniverses())[0].ai.autoConfirmLimit, 500);

  const store = openWorkspace('new');
  await restoreBackup(file, { store, replacing: new Set() });
  const [restored] = await getMovieUniverses();
  const [story] = (await getMovieStories(restored.id)).stories;
  const behaviour = resolveAiBehaviour(restored, story);
  assert.equal(behaviour.spend, 'auto-all-under-limit');
  assert.equal(shouldAutoConfirm(behaviour, 'render', 0.01), false);
  assert.equal(shouldAutoConfirm(resolveAiBehaviour(restored), 'render', 0.01), false);
});

test('a copied universe keeps its spend and the videos still being made', async () => {
  await fillWorkspace();
  const [universe] = await getMovieUniverses();
  const { storyId, takes } = await takesOf(universe.id);
  const { mediaBlobKey: _media, ...take } = takes.find(isVideoTake)!;
  await saveMovieTakes(storyId, [
    ...takes,
    { ...take, id: 'accepted', status: 'generating', jobId: 'job-paid', sentAt: 7 },
    { ...take, id: 'sending', status: 'submitting', jobId: undefined },
    { ...take, id: 'wasted', deletedAt: 8, actualCost: 3 },
  ]);
  const file = await backUp();
  await deleteTake(universe.id);
  const store = openWorkspace('old');
  await restoreBackup(file, { store, replacing: new Set() });
  const [, copy] = await getMovieUniverses();
  const copied = (await takesOf(copy.id)).takes;
  assert.equal(copied.length, takes.length + 3);
  assert.deepEqual(
    copied.slice(-3).map(({ status, jobId, sentAt, deletedAt, actualCost }) => ({
      status,
      jobId,
      sentAt,
      deletedAt,
      actualCost,
    })),
    [
      {
        status: 'generating',
        jobId: 'job-paid',
        sentAt: 7,
        deletedAt: undefined,
        actualCost: take.actualCost,
      },
      {
        status: 'submitting',
        jobId: undefined,
        sentAt: take.sentAt,
        deletedAt: undefined,
        actualCost: take.actualCost,
      },
      {
        status: take.status,
        jobId: take.jobId,
        sentAt: take.sentAt,
        deletedAt: 8,
        actualCost: 3,
      },
    ]
  );

  // Opening the copy asks for nothing new: a take without a job fails, and one with a job is only
  // ever asked about.
  const requests: string[] = [];
  const { fetch } = globalThis;
  globalThis.fetch = (async (url: string) => {
    requests.push(url);
    throw new Error('Offline');
  }) as typeof globalThis.fetch;
  try {
    const story = await takesOf(copy.id);
    resumeMovieTakes(story.takes, {
      storyId: story.storyId,
      universeId: copy.id,
      accountId: 'old',
    });
    for (let at = 0; at < 20; at += 1) await waitForPersistence();
    assert.deepEqual(requests, []);
    const after = (await takesOf(copy.id)).takes.slice(-3);
    assert.deepEqual(
      after.map(({ status, jobId }) => [status, jobId]),
      [
        ['generating', 'job-paid'],
        ['failed', undefined],
        [take.status, take.jobId],
      ]
    );
  } finally {
    globalThis.fetch = fetch;
  }
});

test('a sweep during a restore leaves its media alone, and missing media is said', async () => {
  await fillWorkspace();
  const file = await backUp(['videos']);
  const store = openWorkspace('new');
  let sweeps = 0;
  slowWrites('movieBlobs', () => {
    if ((sweeps += 1) < 5) {
      // This tab's, waiting its turn, and another tab's at once.
      setTimeout(() => {
        void enqueuePersistence(sweepMovieStorage);
        void sweepMovieStorage();
      });
    }
    return 1;
  });
  await restoreBackup(file, { store, replacing: new Set() });
  slowWrites('movieBlobs', null);
  assert.ok(sweeps > 5);
  for (const { blobKey } of makeUniverse().files) assert.ok(await getMovieBlob(blobKey), blobKey);

  openWorkspace('old');
  const [{ blobKey }] = makeUniverse().files;
  await db.movieBlobs.delete(['old', blobKey]);
  const { file: partial, warnings } = await createBackup(await getBackupParts());
  assert.deepEqual(warnings, [
    'Movie Maker projects: 1 media file may not restore, being damaged or missing here.',
  ]);
  const result = await restoreBackup(partial, {
    store: openWorkspace('third'),
    replacing: new Set(),
  });
  assert.match(notesOf(result).movies!, /1 media file couldn't be found in the backup/);
  // A whole file puts back what the one here lost.
  assert.equal(await getMovieBlob(blobKey), null);
  await restoreBackup(file, { store: openWorkspace('third'), replacing: new Set() });
  assert.ok(await getMovieBlob(blobKey));
  assert.equal((await getMovieUniverses()).length, 1);
});

test('keys, incognito chats and example chats never reach the file', async () => {
  await fillWorkspace();
  await createVault('old', 'openai', 'SECRET-KEY', { passphrase: 'SECRET-PASSPHRASE' });
  deviceStorage.set('anonymous-workspace-account', 'SECRET-ACCOUNT');
  const store = openWorkspace('old');
  store.set(incognitoThreadsAtom, [chat(77, { incognito: true, name: 'SECRET-CHAT' })]);
  store.set(threadMessagesAtom, { [id(77)]: [message(78, 'SECRET-MESSAGE')] });
  // It should never be there; a backup would still leave it out.
  await setThreads([...(await getThreads())!, chat(79, { incognito: true })]);
  await setMessages({ ...(await getMessages()), [id(79)]: [message(80, 'SECRET-STORED')] });

  const content = (await linesOf(await backUp())).join('\n');
  assert.doesNotMatch(content, /SECRET/);
  assert.doesNotMatch(content, /byok|passkey/i);
  assert.ok(!content.includes('Message 9'));
});

test("a restore never lands in an incognito chat's place", async () => {
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(11)] });
  const file = await backUp();
  const store = openWorkspace('new');
  store.set(incognitoThreadsAtom, [chat(1, { incognito: true })]);
  store.set(threadMessagesAtom, { [id(1)]: [message(12, 'Private')] });
  await restoreBackup(file, { store, replacing: new Set() });
  const threads = (await getThreads())!;
  assert.equal(threads.length, 1);
  assert.notEqual(threads[0].id, id(1));
  assert.equal((await getMessages())![threads[0].id][0].content, 'Message 11');
  assert.equal(store.get(threadMessagesAtom)[id(1)][0].content, 'Private');
});

test('a file that chats share is in the backup once, before the first of them', async () => {
  await keepFile('shared');
  const messages = [message(3, 'Look', { imageAttachments: [pointerTo('shared')] })];
  await setThreads([chat(1), chat(2)]);
  await setMessages({ [id(1)]: messages, [id(2)]: messages });
  const file = await backUp();
  const lines = (await linesOf(file)).map((line) => JSON.parse(line));
  const inChats = lines.flatMap(({ section, media, data }) => {
    if (section === 'chats') return media ? 'file' : 'chat';
    return data ? 'bytes' : [];
  });
  assert.deepEqual(inChats, ['file', 'bytes', 'chat', 'chat']);
  const store = openWorkspace('new');
  assert.equal(
    summaries(await restoreBackup(file, { store, replacing: everything })).chats,
    '2 added'
  );
  assert.equal(await readFile('shared'), 'shared');
});

test('pictures kept apart, generated ones too, are in the backup and come back', async () => {
  const photo = {
    ...pointerTo('photo'),
    name: 'photo.png',
    mediaType: 'image/png',
    width: 40,
    height: 30,
  };
  const { fileId } = pointerTo('drawn');
  await keepFile('photo');
  await keepFile('drawn');
  const size = { width: 1600, height: 900 };
  const image_url = {
    url: '',
    fileId,
    mediaType: 'image/png',
    bytes: 5,
    alt: '',
    size: '1x1',
    ...size,
  };
  const messages = [
    message(3, 'Look', { imageAttachments: [photo] }),
    message(4, 'A cat', { type: 'image_url', image_url }),
  ];
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: messages });
  const file = await backUp();
  await restoreBackup(file, { store: openWorkspace('new'), replacing: everything });
  assert.deepEqual((await getMessages())?.[id(1)], messages);
  assert.equal(await readFile('photo'), 'photo');
  assert.equal(await readFile('drawn'), 'drawn');
});

test('a file missing here is said while backing up, and its chat still comes back', async () => {
  await setThreads([chat(1)]);
  const messages = [message(3, 'Look', { imageAttachments: [pointerTo('lost')] })];
  await setMessages({ [id(1)]: messages });
  const { file, warnings } = await createBackup(await getBackupParts());
  assert.deepEqual(warnings, ['Chats: 1 file may not restore, being damaged or missing here.']);
  const result = await restoreBackup(file, {
    store: openWorkspace('new'),
    replacing: everything,
  });
  assert.equal(result.hasLeftOut, true);
  assert.equal(notesOf(result).chats, "1 file couldn't be read and stayed out.");
  assert.deepEqual((await getMessages())?.[id(1)], messages);
});

test('a chat whose file does not fit stays out, and comes in once it does', async () => {
  await keepFile('large');
  await setThreads([chat(1), chat(2)]);
  await setMessages({
    [id(1)]: [message(3, 'Look', { imageAttachments: [pointerTo('large')] })],
    [id(2)]: [message(5)],
  });
  const file = await backUp();
  const store = openWorkspace('new');
  const { error } = console;
  console.error = () => {};
  failWrites('fileData', () => new DOMException('Full', 'QuotaExceededError'));
  try {
    const result = await restoreBackup(file, { store, replacing: everything });
    assert.equal(summaries(result).chats, '1 added, 1 not added');
    assert.equal(notesOf(result).chats, 'This browser is out of storage space.');
  } finally {
    failWrites('fileData', null);
    console.error = error;
  }
  assert.deepEqual(
    (await getThreads())!.map((thread) => thread.id),
    [id(2)]
  );
  const again = await restoreBackup(file, { store, replacing: everything });
  assert.equal(summaries(again).chats, '1 added, 1 already here');
  assert.equal(await readFile('large'), 'large');
});

test('a file that is not what its name says stays out', async () => {
  const { fileId } = pointerTo('real');
  const file = handmade([
    { section: 'chats', media: { key: fileId, type: 'text/csv', size: 4 } },
    { data: btoa('fake') },
    { section: 'chats', media: { key: '../config', type: 'text/csv', size: 4 } },
    { data: btoa('fake') },
    chatLine(chat(1), [message(3, 'Look', { imageAttachments: [pointerTo('real')] })]),
  ]);
  const result = await restoreBackup(file, {
    store: openWorkspace('new'),
    replacing: everything,
  });
  assert.equal(summaries(result).chats, '1 added, 1 not added');
  assert.match(notesOf(result).chats!, /1 file couldn't be read/);
  assert.deepEqual(await getChatFileIds(), []);
});

test('a restore that ends between a file and its chat leaves no loose file', async () => {
  await keepFile('kept');
  const file = handmade([
    { section: 'chats', media: { key: pointerTo('loose').fileId, type: 'text/csv', size: 5 } },
    { data: btoa('loose') },
  ]);
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(3, 'Look', { imageAttachments: [pointerTo('kept')] })] });
  const store = openWorkspace('old');
  await restoreBackup(file, { store, replacing: everything });
  assert.deepEqual(await getChatFileIds(), [pointerTo('kept').fileId]);
  assert.deepEqual(store.get(restoringFileIdsAtom), []);
});

test('a chat deleted during a restore does not take a file still waiting for its chat', async () => {
  const store = openWorkspace('new');
  const { fileId } = pointerTo('shared');
  // As the cleanup at load does: what it saw then must not be all it sees later.
  store.get(fileHoldersAtom);
  // The deleted chat had it, or it was new here.
  for (const isHere of [true, false]) {
    if (isHere) await keepFile('shared');
    const restorer = backupSections.chats.createRestorer({ store, write: (change) => change() });
    await restorer.add([{ key: fileId, blob: new Blob(['shared']) }]);
    await removeUnusedFiles(() => store.get(fileHoldersAtom), new Set([fileId]));
    assert.equal(await readFile('shared'), 'shared', `${isHere}`);
    await restorer.finish?.();
    assert.deepEqual(await getChatFileIds(), []);
  }
});

test('a chat stays out when saving its file threw, also from a later batch', async () => {
  const store = openWorkspace('new');
  let isBlocked = true;
  const restorer = backupSections.chats.createRestorer({
    store,
    write: async (change) => {
      if (isBlocked) throw new DOMException('Full', 'QuotaExceededError');
      return change();
    },
  });
  const { error } = console;
  console.error = () => {};
  const file = { key: pointerTo('a').fileId, blob: new Blob(['a']) };
  await restorer.add([file]).finally(() => (console.error = error));
  isBlocked = false;
  const item = backupSections.chats.parse(
    { thread: chat(1), messages: [message(3, 'Look', { imageAttachments: [pointerTo('a')] })] },
    1
  );
  const { added, failed, note } = await restorer.add([item]);
  assert.deepEqual([added, failed, note], [0, 1, 'This browser is out of storage space.']);
});

test('a file whose data was lost is said, and the rest of the backup can be read', async () => {
  await keepFile('lost');
  await setThreads([chat(1), chat(2)]);
  await setMessages({
    [id(1)]: [message(3, 'Look', { imageAttachments: [pointerTo('lost')] })],
    [id(2)]: [richChat[3]],
  });
  await saveVideo('job-1', new Blob(['video']));
  const hollow = () => {
    const blob = new Blob(['lost']);
    blob.arrayBuffer = async () => new ArrayBuffer(0);
    blob.slice = () => new Blob([]);
    return blob;
  };
  changeReads('videoData', (row: object) => ({ ...row, blob: hollow() }));
  changeReads('fileData', (row: object) => ({ ...row, blob: hollow() }));
  const { error } = console;
  console.error = () => {};
  try {
    const { file, warnings } = await createBackup(await getBackupParts());
    assert.ok(warnings.includes('Chats: 1 file may not restore, being damaged or missing here.'));
    assert.ok(warnings.some((warning) => /1 item left out/.test(warning)));
    const { isIncomplete, contents } = await inspectBackup(file);
    assert.equal(isIncomplete, false);
    assert.equal(contents.find((part) => part.id === 'chats')?.content, '2 chats');
  } finally {
    console.error = error;
  }
});

const problemOf = async (file: Blob) => {
  try {
    await inspectBackup(file);
  } catch (error) {
    if (error instanceof BackupFileError) return error.problem;
    throw error;
  }
  return 'none';
};

test('files that are not a backup are refused, each for its own reason', async () => {
  assert.equal(await problemOf(new Blob([])), 'foreign');
  assert.equal(await problemOf(new Blob(['%PDF-1.7'])), 'foreign');
  assert.equal(await problemOf(new Blob(['{"thread":{},"messages":[]}'])), 'foreign');
  assert.equal(await problemOf(new Blob([gzipSync('hello\n')])), 'foreign');
  assert.equal(await problemOf(new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])])), 'damaged');
  assert.equal(await problemOf(handmade([], { version: 2 })), 'newer');
  assert.equal(await problemOf(handmade([], { createdAt: 'yesterday' })), 'damaged');
});

test('a plain text copy works, as Safari may unpack a download', async () => {
  await fillWorkspace();
  const text = (await linesOf(await backUp())).join('\n');
  const summary = await inspectBackup(new Blob([`${text}\n`]));
  assert.equal(summary.contents.length, backupSectionIds.length);
});

test('a file cut off still gives what comes before the cut', async () => {
  const noise = (seed: number) =>
    Array.from({ length: 4000 }, (_, index) => Math.sin(seed * 9999 + index).toString(36)).join('');
  await setThreads([chat(3), chat(2), chat(1)]);
  await setMessages(
    Object.fromEntries([1, 2, 3].map((n) => [id(n), [message(n * 10 + 1, noise(n))]]))
  );
  const file = await backUp();
  const cut = file.slice(0, Math.round(file.size * 0.8));
  const summary = await inspectBackup(cut);
  assert.equal(summary.isIncomplete, true);
  assert.equal(summary.contents.find(({ id: section }) => section === 'chats')?.content, '2 chats');

  const result = await restoreBackup(cut, { store: openWorkspace('new'), replacing: new Set() });
  assert.equal(result.reason, 'damaged');
  assert.match(describeRestore(result).text, /^Everything readable was added/);
  assert.equal((await getThreads())?.length, 2);

  // Every line is whole, but the last one is missing.
  const lines = await linesOf(file);
  assert.equal((await inspectBackup(fileOf(lines.slice(0, -1)))).isIncomplete, true);
  // Bytes changed in the middle.
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes.fill(0, Math.round(bytes.length / 2), Math.round(bytes.length / 2) + 50);
  assert.equal((await inspectBackup(new Blob([bytes]))).isIncomplete, true);
});

test('a small file that unpacks to too much is stopped', async () => {
  const { lineChars, unpackedChars } = backupLimits;
  try {
    const line = chatLine(chat(1), [message(11, 'x'.repeat(200_000))]);
    backupLimits.lineChars = 100_000;
    assert.equal(await problemOf(handmade([line])), 'damaged');
    backupLimits.lineChars = lineChars;
    backupLimits.unpackedChars = () => 100_000;
    assert.equal(await problemOf(handmade([line])), 'damaged');
  } finally {
    Object.assign(backupLimits, { lineChars, unpackedChars });
  }
  const media = (size: number, data: string) => [
    { section: 'videos', media: { key: 'job', type: 'video/mp4', size } },
    { data },
  ];
  assert.equal(await problemOf(handmade(media(1, btoa('longer')))), 'damaged');
  assert.equal(await problemOf(handmade(media(2 ** 40, btoa('a')))), 'damaged');
});

test('parts from a newer PolyChat are named and passed over', async () => {
  const file = handmade(
    [
      { section: 'moods', item: { text: 'Calm' } },
      { section: 'movies', item: { next: {} } },
      chatLine(chat(1), [message(11)]),
    ],
    {
      sections: [
        { id: 'moods', label: 'Moods', version: 1 },
        { id: 'movies', label: 'Movie Maker projects', version: 99 },
        { id: 'chats', label: 'Chats', version: 1 },
      ],
    }
  );
  const summary = await inspectBackup(file);
  assert.deepEqual(summary.unknown, ['Moods', 'Movie Maker projects']);
  assert.deepEqual(
    summary.contents.map(({ id: section }) => section),
    ['chats']
  );
  const result = await restoreBackup(file, { store: openWorkspace('new'), replacing: new Set() });
  assert.deepEqual(summaries(result), { chats: '1 added' });
  assert.deepEqual(result.unknown, ['Moods', 'Movie Maker projects']);
  // Named as left out, so nothing claims the whole backup is here.
  const again = await restoreBackup(file, { store: openWorkspace('new'), replacing: new Set() });
  assert.equal(describeRestore(again).title, 'Nothing was added');
});

test('a crafted file gets nothing harmful in', async () => {
  const media = [
    { section: 'videos', media: { key: 'job', type: 'text/html', size: 2 } },
    { data: btoa('<p') },
  ];
  const file = handmade([
    chatLine({ ...chat(1), id: '__proto__' }, [message(11)]),
    chatLine({ ...chat(1), id: 'constructor' }, [message(11)]),
    chatLine({ ...chat(1), id: '../../x' }, [message(11)]),
    chatLine(chat(2, { timestamp: 1e300 }), [message(11)]),
    chatLine({ ...chat(3), extra: 'x' }, [
      message(11, 'Look', { sources: [{ url: 'javascript:alert(1)' }], evil: true }),
      message(12, 'Bad', { imageAttachments: 'nope', type: 'image_url' }),
      { nonsense: true },
    ]),
    ...media,
  ]);
  const { contents } = await inspectBackup(file);
  assert.equal(contents.find(({ id: section }) => section === 'chats')?.unreadable, 4);
  const result = await restoreBackup(file, { store: openWorkspace('new'), replacing: new Set() });
  assert.equal(summaries(result).chats, '1 added, 4 not added');
  assert.equal(
    result.sections.find(({ id: section }) => section === 'chats')?.note,
    "2 messages couldn't be read and stayed out. What wasn't added couldn't be read."
  );
  const [restored] = (await getMessages())![id(3)];
  assert.deepEqual(restored.sources, []);
  assert.ok(!('evil' in restored) && !('extra' in (await getThreads())![0]));
  assert.equal((await getSavedVideo('job'))?.type, 'video/mp4');
});

test('full storage keeps what was here and says so', async () => {
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(11)] });
  await updateAssistants(() => [assistant]);
  const file = await backUp();
  const store = openWorkspace('new');
  await setThreads([chat(5)]);
  await setMessages({ [id(5)]: [message(51)] });
  const before = await snapshot();
  // The messages would fit, and the list of chats does not.
  failWrites('chats', () => new DOMException('No room', 'QuotaExceededError'));
  try {
    const result = await restoreBackup(file, { store, replacing: new Set() });
    assert.equal(result.hasLeftOut, true);
    assert.match(describeRestore(result).toastText!, /Chats: This browser is out of storage/);
    assert.equal(summaries(result).chats, '1 not added');
    assert.equal(summaries(result).assistants, '1 added');
    assert.match(result.sections.find(({ id: section }) => section === 'chats')!.note!, /space/);
  } finally {
    failWrites('chats', null);
  }
  const after = await snapshot();
  assert.deepEqual([after.threads, after.messages], [before.threads, before.messages]);
  // With room again, the same file finishes the job.
  const result = await restoreBackup(file, { store, replacing: new Set() });
  assert.equal(summaries(result).chats, '1 added');
});

test('switching accounts ends a restore before it writes to the other one', async () => {
  await fillWorkspace();
  const file = await backUp();
  const store = openWorkspace('new');
  const result = await restoreBackup(file, {
    store,
    replacing: everything,
    onProgress: () => setActiveWorkspaceAccount('someone-else'),
  });
  assert.equal(result.reason, 'account');
  assert.match(describeRestore(result).text, /switched accounts/);
  assert.deepEqual(
    (await listRows()).filter((key) => key.includes('someone-else')),
    []
  );
  assert.deepEqual(await getThreads(), []);
  assert.deepEqual(await getMessages(), {});
});

test('stopping keeps what was added, and leaves no loose media', async () => {
  await fillWorkspace();
  const file = await backUp();
  const controller = new AbortController();
  controller.abort();
  const result = await restoreBackup(file, {
    store: openWorkspace('new'),
    replacing: everything,
    signal: controller.signal,
  });
  assert.equal(result.reason, 'stopped');
  assert.ok(result.sections.length > 5);
  assert.ok(result.sections.every(({ summary }) => summary === 'Not restored yet'));
  assert.deepEqual(
    (await listRows()).filter((key) => key.includes(',new,')),
    []
  );
  await assert.rejects(createBackup(await getBackupParts(), { signal: controller.signal }));
});

test('saved videos and projects can be left out', async () => {
  await fillWorkspace();
  const parts = await getBackupParts();
  assert.deepEqual(
    parts.filter(({ bytes }) => bytes !== undefined).map(({ id: section }) => section),
    ['videos', 'movies']
  );
  const { contents } = await inspectBackup(await backUp(['videos', 'movies']));
  assert.ok(contents.every(({ id: section }) => section !== 'videos' && section !== 'movies'));
});

test('a restore stopped part way says what is left of each section', async () => {
  await fillWorkspace();
  const file = await backUp();
  const { contents } = await inspectBackup(file);
  const controller = new AbortController();
  const store = openWorkspace('new');
  // Pressed while the first video is written.
  slowWrites('videoData', () => (controller.abort(), 0));
  try {
    const result = await restoreBackup(file, {
      store,
      replacing: new Set(),
      contents: contents.map((content) =>
        content.id === 'videos' ? { ...content, readable: 3 } : content
      ),
      signal: controller.signal,
    });
    assert.deepEqual(summaries(result), {
      settings: 'Kept yours',
      assistants: '1 added',
      memories: '1 added',
      projects: '1 added',
      'saved-reports': '1 added',
      chats: '2 added',
      videos: '1 added, 2 not restored yet',
      'compare-runs': 'Not restored yet',
      'compare-votes': 'Not restored yet',
      'compare-suites': 'Not restored yet',
      movies: 'Not restored yet',
    });
    assert.deepEqual(describeRestore(result), {
      title: 'Part of your backup is restored',
      text: 'What was added stays. Restore the same file again to add the rest.',
    });
  } finally {
    slowWrites('videoData', null);
  }
});

test('a damaged file names the sections its readable part lacks', async () => {
  await fillWorkspace();
  const lines = await linesOf(await backUp());
  const cut = lines.findIndex((line) => line.startsWith('{"section":"videos"'));
  const result = await restoreBackup(fileOf(lines.slice(0, cut)), {
    store: openWorkspace('new'),
    replacing: everything,
  });
  assert.equal(result.reason, 'damaged');
  assert.equal(summaries(result).chats, '2 added');
  assert.equal(summaries(result).videos, 'Not in the readable part');
  assert.equal(summaries(result).movies, 'Not in the readable part');
});

test('copies are explained, and marked only where their name says so', async () => {
  await setThreads([chat(1), chat(2)]);
  await setMessages({ [id(1)]: [message(11)], [id(2)]: [message(21)] });
  await updateAssistants(() => [assistant]);
  const file = await backUp();
  await setMessages({ [id(1)]: [message(12)], [id(2)]: [message(22)] });
  await updateAssistants(() => [{ ...assistant, instructions: 'Changed.' }]);
  const result = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.equal(
    notesOf(result).chats,
    '2 differ from the ones here, so they were added beside them, marked (restored).'
  );
  assert.equal(
    notesOf(result).assistants,
    '1 differs from the one here, so it was added beside it.'
  );
  // A copy is not something left out.
  assert.equal(result.hasLeftOut, false);
});

test('videos that do not fit say which limit was hit', async () => {
  await fillWorkspace();
  const file = await backUp();
  const store = openWorkspace('new');
  const restore = async () =>
    notesOf(await restoreBackup(file, { store, replacing: new Set() })).videos;
  const full = 'There is no room left for more videos in this browser.';
  failWrites('videoData', () => new DOMException('Full', 'QuotaExceededError'));
  assert.equal(await restore(), full);
  failWrites('videoData', null);
  await saveVideo('here', new Blob(['x'], { type: 'video/mp4' }));
  await db.videos.update(['new', 'here'], { size: 500 * 1024 * 1024 });
  assert.equal(await restore(), `${full} It keeps up to 500 MB of them.`);
});

test('code that cannot load is not blamed on the file or the data', async () => {
  const failing = loadBackup(() => Promise.reject(new TypeError('Failed to fetch')));
  await assert.rejects(failing, BackupLoadError);
  const error = await failing.catch((cause: unknown) => cause);
  assert.match(describeRestoreError(error), /couldn't load\. Your data is fine/);
  assert.equal(describeCreateError(error, { isReading: true }), describeRestoreError(error));
  assert.match(describeRestoreError(new BackupFileError('foreign')), /isn't a PolyChat backup/);
  assert.match(describeCreateError(new Error('x'), { isReading: true }), /couldn't be read/);
});

test('an empty browser is told there are no chats to back up', async () => {
  assert.match(describeMissingChats(await getBackupParts())!, /only your settings\.$/);
  await updateAssistants(() => [assistant]);
  assert.match(describeMissingChats(await getBackupParts())!, /only what is listed below\.$/);
  await fillWorkspace();
  assert.equal(describeMissingChats(await getBackupParts()), null);
});

test('the last backup is noted per account and goes with everything else', async () => {
  assert.equal(await getLastBackupTime(), null);
  const file = await backUp();
  assert.ok((await getLastBackupTime())! > Date.now() - 60_000);
  assert.ok(!(await linesOf(file)).join().includes('last-backup'));
  await assert.rejects(createBackup(await getBackupParts(), { signal: AbortSignal.abort() }));
  openWorkspace('new');
  assert.equal(await getLastBackupTime(), null);
  openWorkspace('old');
  await clearLocalData();
  assert.equal(await getLastBackupTime(), null);
});

test('two tabs saving chats during a restore lose nothing', async () => {
  await setThreads([chat(1), chat(2)]);
  await setMessages({ [id(1)]: [message(11)], [id(2)]: [message(21)] });
  const file = await backUp();
  const store = openWorkspace('new');
  await setThreads([chat(5), chat(7), chat(8)]);
  await setMessages({ [id(5)]: [message(51)], [id(7)]: [message(71)], [id(8)]: [message(81)] });
  const otherTab: Promise<unknown>[] = [];
  let hasBegun = false;
  failWrites('messages', () => {
    if (hasBegun) return;
    hasBegun = true;
    // While the restore is writing. Its save queue is its own; only the database is shared.
    setImmediate(() =>
      otherTab.push(
        updateThreads((stored) => [chat(6), ...stored]),
        updateThreads((stored) =>
          stored.map((thread) =>
            thread.id === id(5)
              ? { ...thread, metadata: { ...thread.metadata, pinned: true } }
              : thread
          )
        ),
        removeChats(() => [id(7)])
      )
    );
  });
  assert.equal(
    summaries(await restoreBackup(file, { store, replacing: new Set() })).chats,
    '2 added'
  );
  assert.equal(otherTab.length, 3);
  await Promise.all(otherTab);
  const threads = (await getThreads())!;
  assert.deepEqual(threads.map(({ metadata }) => metadata.name).sort(), [
    'Chat 1',
    'Chat 2',
    'Chat 5',
    'Chat 6',
    'Chat 8',
  ]);
  assert.equal(threads.find((thread) => thread.id === id(5))?.metadata.pinned, true);
  assert.deepEqual(Object.keys((await getMessages())!).sort(), [id(1), id(2), id(5), id(8)]);
});

test('a save that failed before a restore does not undo it when it is tried again', async () => {
  const failing = chat(5);
  await setThreads([chat(1), chat(3)]);
  await setMessages({ [id(1)]: [message(11)], [id(3)]: [message(31)] });
  const file = await backUp();
  const store = openWorkspace('new');
  await setThreads([chat(4)]);
  await setMessages({ [id(4)]: [message(41)] });
  store.set(hydrateThreadMessagesAtom, (await getMessages())!);
  const stops = [threadSaveEffect, messageSaveEffect].map((effect) => store.sub(effect, () => {}));
  const full = () => new DOMException('Full', 'QuotaExceededError');
  failWrites('chats', full);
  failWrites('messages', full);
  try {
    // An old chat list and old messages, both waiting to be written.
    store.set(threadAtom, failing);
    store.set(threadMessagesAtom, (all) => ({
      ...all,
      [id(4)]: [message(41), message(42)],
      [id(5)]: [message(51)],
    }));
    await waitForPersistence().catch(() => undefined);
    assert.deepEqual(getFailedSaves(), { messages: 'full', chats: 'full' });
  } finally {
    failWrites('chats', null);
    failWrites('messages', null);
  }
  // The retry is queued with the old messages, and written while the restore loads its own.
  const retried = retryUnsaved();
  await restoreBackup(file, { store, replacing: new Set() });
  await retried;
  await retryUnsaved();
  await waitForPersistence();
  stops.forEach((stop) => stop());
  assert.deepEqual(getFailedSaves(), {});
  assert.deepEqual((await getThreads())!.map(({ metadata }) => metadata.name).sort(), [
    'Chat 1',
    'Chat 3',
    'Chat 4',
    'Chat 5',
  ]);
  const messages = (await getMessages())!;
  assert.deepEqual(
    [1, 3, 4, 5].map((value) => messages[id(value)].map(({ content }) => content)),
    [['Message 11'], ['Message 31'], ['Message 41', 'Message 42'], ['Message 51']]
  );
});

test("a chat this tab couldn't save keeps its place", async () => {
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(11)] });
  const file = await backUp();
  const store = openWorkspace('new');
  const stops = [threadSaveEffect, messageSaveEffect].map((effect) => store.sub(effect, () => {}));
  failWrites('chats', () => new Error('Full'));
  failWrites('messages', () => new Error('Full'));
  store.set(threadAtom, chat(1));
  store.set(threadMessagesAtom, { [id(1)]: [message(12, 'Only here')] });
  await waitForPersistence().catch(() => undefined);
  store.set(threadAtom, null);
  failWrites('chats', null);
  failWrites('messages', null);
  await restoreBackup(file, { store, replacing: new Set() });
  await retryUnsaved();
  await waitForPersistence();
  stops.forEach((stop) => stop());
  const messages = Object.values((await getMessages())!).flat();
  assert.deepEqual(messages.map(({ content }) => content).sort(), ['Message 11', 'Only here']);
  assert.equal((await getThreads())?.length, 2);
});

test('an assistant or saved report whose name was taken come in once', async () => {
  await updateAssistants(() => [assistant]);
  const file = await backUp();
  const store = openWorkspace('new');
  await updateAssistants(() => [{ ...assistant, id: 'mine', instructions: 'Other.' }]);
  for (const expected of ['1 added', '1 already here', '1 already here']) {
    const result = await restoreBackup(file, { store, replacing: new Set() });
    assert.equal(summaries(result).assistants, expected);
  }
  const names = async () => (await updateAssistants()).map(({ name }) => name).sort();
  assert.deepEqual(await names(), ['Writer', 'Writer (2)']);
  // Numbered by the person, with the name free: theirs is another one.
  const own = openWorkspace('third');
  await updateAssistants(() => [{ ...assistant, name: 'Writer (2)' }]);
  const result = await restoreBackup(file, { store: own, replacing: new Set() });
  assert.equal(summaries(result).assistants, '1 added');
  assert.deepEqual(await names(), ['Writer', 'Writer (2)']);
});

test('Compare pictures that do not fit are counted', async () => {
  const picture = (value: number) => {
    const made = run(value, { outputType: 'image' });
    made.columns[0].image = { url: png, alt: '', size: '' };
    return made;
  };
  await saveCompareRuns([1, 2, 3].map(picture));
  const file = await backUp();
  const store = openWorkspace('new');
  await saveCompareRuns(
    Array.from({ length: MAX_COMPARE_MEDIA_RUNS - 1 }, (_, index) => picture(100 + index))
  );
  const result = await restoreBackup(file, { store, replacing: new Set() });
  assert.equal(result.hasLeftOut, true);
  assert.equal(
    notesOf(result)['compare-runs'],
    '2 runs came in without pictures or videos: Compare keeps those of 20 runs.'
  );
});

test("a Compare run's picture is a file of its own, and comes back from either version", async () => {
  const made = run(1, { outputType: 'image' });
  made.columns[0].image = { url: png, alt: 'Drawn', size: '1x1' };
  await saveCompareRuns([made]);
  const [stored] = await getCompareRuns();
  assert.equal(stored.columns[0].image!.url, '');
  const { fileId } = stored.columns[0].image!;
  // As the app before wrote it, with the picture inside, and as this one does.
  const before = handmade([{ section: 'compare-runs', item: made }]);
  for (const [account, file] of Object.entries({ first: before, second: await backUp() })) {
    const store = openWorkspace(account);
    for (const expected of ['1 added', '1 already here']) {
      const result = await restoreBackup(file, { store, replacing: new Set() });
      assert.equal(summaries(result)['compare-runs'], expected);
      assert.equal(result.hasLeftOut, false);
      assert.equal(notesOf(result)['compare-runs'], undefined);
    }
    assert.deepEqual(await getCompareRuns(), [stored]);
    await removeUnusedFiles(() => []);
    assert.deepEqual(await withRunPictures(await getCompareRuns()), [made]);
    // Deleting all chats leaves Compare as it is.
    await deleteAllChats();
    assert.deepEqual([...(await getChatFileIds())], [fileId]);
  }

  openWorkspace('old');
  await db.fileData.clear();
  await db.files.clear();
  const { file, warnings } = await createBackup(await getBackupParts());
  assert.deepEqual(warnings, [
    'Compare history: 1 picture may not restore, being damaged or missing here.',
  ]);
  const result = await restoreBackup(file, { store: openWorkspace('third'), replacing: new Set() });
  assert.equal(summaries(result)['compare-runs'], '1 added');
});

test("a Compare run whose picture can't be stored stays out, and says why", async () => {
  const made = run(1, { outputType: 'image' });
  made.columns[0].image = { url: png, alt: '', size: '' };
  await saveCompareRuns([made, run(2)]);
  const file = await backUp();
  const store = openWorkspace('new');
  const { error } = console;
  console.error = () => {};
  failWrites('fileData', () => new DOMException('Full', 'QuotaExceededError'));
  const result = await restoreBackup(file, { store, replacing: new Set() });
  console.error = error;
  assert.equal(summaries(result)['compare-runs'], '1 added, 1 not added');
  assert.match(notesOf(result)['compare-runs']!, /out of storage space/);
});

test('parts of a chat that are lost are counted, and the rest of them stays', async () => {
  const file = (name: string, dataUrl: string) => ({
    id: name,
    name,
    mediaType: 'text/plain',
    size: 2,
    dataUrl,
  });
  await setThreads([chat(1)]);
  await setMessages({
    [id(1)]: [
      message(11, 'Look', {
        imageAttachments: [
          file('good', png),
          file('with a charset', 'data:text/plain;charset=utf-8;base64,aGk='),
          file('odd', 'nothing'),
        ],
      }),
      message(12, 'Lost', { metadata: { profile: null, model: 'x' } }),
      message(13),
      { ...message(14), id: 'no id' as IMessage['id'] },
    ],
  });
  const { file: backup, warnings } = await createBackup(await getBackupParts());
  assert.deepEqual(warnings, [
    'Chats: 1 file, 2 messages may not restore, being damaged or missing here.',
  ]);
  const store = openWorkspace('new');
  const result = await restoreBackup(backup, { store, replacing: new Set() });
  assert.equal(result.hasLeftOut, true);
  assert.equal(
    notesOf(result).chats,
    "1 file couldn't be read and stayed out. 2 messages couldn't be read and stayed out."
  );
  const [first, ...others] = (await getMessages())![id(1)];
  assert.deepEqual(
    first.imageAttachments?.map(({ name }) => name),
    ['good', 'with a charset']
  );
  assert.deepEqual(
    others.map(({ content }) => content),
    ['Message 13']
  );
  const again = await restoreBackup(backup, { store, replacing: new Set() });
  assert.equal(summaries(again).chats, '1 already here');
});

test('a reply backed up while it arrived gets no copy, and one that changed does', async () => {
  await setThreads([chat(1), chat(2)]);
  const reply = (content: string) =>
    message(12, content, {
      metadata: { profile: null, timestamp: 1, model: 'x', requestState: 'streaming' },
    });
  await setMessages({ [id(1)]: [reply('Half')], [id(2)]: [message(21, 'Before')] });
  const file = await backUp();
  await setMessages({
    [id(1)]: [message(12, 'Half and the rest')],
    [id(2)]: [message(21, 'After')],
  });
  const result = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.equal(summaries(result).chats, '1 added, 1 already here');
});

test('reports only say what is true', async () => {
  // A damaged file with nothing new in it.
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(11)] });
  const cut = fileOf((await linesOf(await backUp())).slice(0, -1));
  const damaged = await restoreBackup(cut, { store: openWorkspace('old'), replacing: new Set() });
  assert.deepEqual(describeRestore(damaged), {
    title: 'Nothing was added',
    text: 'What can be read of this file is here already. The rest of it is damaged. If you have another copy, restore that one too.',
  });

  // Changed here since.
  await saveCompareSuite({ id: id(3), name: 'Suite', prompts: ['One', 'Two'], createdAt: 3 });
  const file = await backUp();
  await saveCompareSuite({ id: id(3), name: 'Suite', prompts: ['One'], createdAt: 3 });
  const kept = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.equal(notesOf(kept)['compare-suites'], '1 is different here, and stays as it is.');
  assert.equal(notesOf(kept).chats, undefined);
  assert.equal(kept.hasLeftOut, false);
  assert.match(describeRestore(kept).text, /Some of it is different here/);

  // Other settings than the ones in the file.
  await saveCompareSuite({ id: id(3), name: 'Suite', prompts: ['One', 'Two'], createdAt: 3 });
  await setConfig({ ...defaultConfig, language: 'tr' });
  const declined = await restoreBackup(file, { store: openWorkspace('old'), replacing: new Set() });
  assert.equal(summaries(declined).settings, 'Kept yours');
  assert.equal(describeRestore(declined).title, 'Nothing was added');
});

test('settings that are the same already are not called restored', async () => {
  await setConfig({ ...defaultConfig, language: 'hi' });
  const file = await backUp();
  const store = openWorkspace('new');
  for (const [summary, title] of [
    ['Restored', 'Your backup is restored'],
    ['Already the same', 'You already have everything in this backup'],
  ]) {
    const result = await restoreBackup(file, { store, replacing: everything });
    assert.equal(summaries(result).settings, summary);
    assert.equal(describeRestore(result).title, title);
  }
});

test('settings are read one by one', async () => {
  const restoreSettings = async (item: object, account: string) =>
    restoreBackup(handmade([{ section: 'settings', item }]), {
      store: openWorkspace(account),
      replacing: everything,
    });
  const nothing = await restoreSettings({ config: { language: 'xx' }, theme: 7 }, 'new');
  assert.equal(summaries(nothing).settings, "Couldn't be restored");
  assert.equal(describeRestore(nothing).title, 'Nothing was added');
  assert.equal(await getConfig(), null);

  // An older version's image size, and no quality at all.
  const some = await restoreSettings(
    {
      config: {
        language: 'hi',
        imageSize: '512x512',
        style: 'bold',
        voiceInputLanguage: '<b>',
        readAloudLanguage: '<b>',
        readAloudSpeed: 90,
      },
      theme: 'dark',
    },
    'third'
  );
  assert.equal(summaries(some).settings, 'Restored');
  assert.equal(notesOf(some).settings, "4 settings couldn't be read and stayed out.");
  const config = await getConfig();
  assert.equal(config?.language, 'hi');
  assert.equal(config?.quality, defaultConfig.quality);
  assert.equal(config?.style, defaultConfig.style);
  assert.equal(config?.readAloudLanguage, defaultConfig.readAloudLanguage);
  assert.equal(config?.readAloudSpeed, defaultConfig.readAloudSpeed);
});

test('the tab that restored loads it once, and other tabs once too', async () => {
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(11)] });
  const file = await backUp();
  const store = openWorkspace('new');
  const stop = store.sub(restoreSyncEffect, () => {});
  await restoreBackup(file, { store, replacing: new Set() });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(store.get(restoredCountAtom), 1);
  const otherTab = new BroadcastChannel('polychat-restore');
  otherTab.postMessage({ accountId: 'new', tabId: 'another' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(store.get(restoredCountAtom), 2);
  otherTab.close();
  stop();
});

test('deleting everything ends a restore first, so nothing comes back', async () => {
  await fillWorkspace();
  const file = await backUp();
  const store = openWorkspace('new');
  let isUnderWay = () => {};
  const underWay = new Promise<void>((resolve) => (isUnderWay = resolve));
  slowWrites('videoData', () => (isUnderWay(), 20));
  const ends: RestoreEnd[] = [];
  try {
    void startRestore(store, {
      file,
      replacing: new Set(),
      contents: [],
      onEnd: (end) => Boolean(ends.push(end)),
    });
    assert.ok(store.get(runningRestoreAtom));
    await underWay;
    await stopRestore(store);
    assert.equal(store.get(runningRestoreAtom), null);
    assert.equal('result' in ends[0] && ends[0].result.reason, 'stopped');
    await clearLocalData();
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    slowWrites('videoData', null);
  }
  assert.deepEqual(
    (await listRows()).filter((key) => key.includes(',new,')),
    []
  );
});

test('deleting everything removes every row of the account, and no other', async () => {
  for (const table of db.tables) {
    for (const account of ['old', 'older']) {
      const fields = [table.schema.primKey.keyPath ?? []].flat();
      await table.put(
        Object.fromEntries(fields.map((field) => [field, field === 'account' ? account : '1']))
      );
    }
  }
  await clearLocalData();
  for (const table of db.tables) {
    const rows = (await table.toArray()) as { account: string }[];
    assert.deepEqual(
      rows.map(({ account }) => account),
      ['older'],
      table.name
    );
  }
});

test('every section owns a stored key, and every key left out says why', () => {
  const owners = new Set<string>();
  for (const [key, decision] of Object.entries({ ...storedKeys, ...storedTables })) {
    if ('section' in decision) owners.add(decision.section);
    else assert.ok(decision.leftOut.length > 10, `${key} needs a reason`);
  }
  assert.deepEqual([...owners].sort(), [...backupSectionIds].sort());
  assert.deepEqual(Object.keys(backupSections), [...backupSectionIds]);
});

// IndexedDB and localStorage refuse undeclared keys in the typecheck, as long as they are reached
// through the typed stores. This finds code that goes around those.
test('nothing stores data outside the keys in storage-keys.ts', () => {
  const allowed: Record<string, RegExp> = {
    'apps/client/app/utils/storage-keys.ts': /localStorage/,
    'apps/client/app/utils/db.ts': /dexie/,
    'apps/client/app/utils/byok-vault.ts': /dexie/,
    'apps/client/app/utils/hosted-files.ts': /caches\.open/,
    'apps/client/app/components/ui/sidebar.tsx': /document\.cookie/,
    // These only name it: to notice a previewed page trying it, and to tell models it is blocked.
    'apps/client/app/utils/code-preview.ts': /localStorage/,
    'packages/utils/src/models.ts': /localStorage/,
    // Reads Clerk's cookie, and the last account before any code has run.
    'apps/client/app/utils/offline-account.ts': /document\.cookie|localStorage/,
  };
  const direct =
    /\b(?:localStorage|dexie|indexedDB|cookieStore|caches\.open)\b|document\.cookie|storage\.getDirectory/g;
  const offenders: string[] = [];
  for (const root of ['apps/client/app', 'packages/utils/src']) {
    for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      const path = join(root, name);
      if (!/\.tsx?$/.test(name) || /\.test(-stub|-helper)?\.tsx?$/.test(name)) continue;
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
      for (const [match] of code.matchAll(direct)) {
        if (!allowed[path]?.test(match)) offenders.push(`${path}: ${match}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("a project's files come back with it, once, and a chat can share them", async () => {
  await keepFile('rent');
  await keepFile('gone');
  const files = [pointerTo('rent')];
  await updateProjects(() => [{ ...trip, files }], [files[0].fileId]);
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(3, 'Look', { imageAttachments: files })] });
  const file = await backUp();
  for (const expected of ['1 added', '1 already here']) {
    const result = await restoreBackup(file, { store: openWorkspace('new'), replacing: new Set() });
    assert.equal(summaries(result).projects, expected);
    assert.deepEqual(await updateProjects(), [{ ...trip, files }]);
    assert.equal(await readFile('rent'), 'rent');
  }
  assert.deepEqual(await getChatFileIds(), [files[0].fileId]);
});

test('a project from an older backup comes in, and one with a crafted file list is checked', async () => {
  const [good] = [pointerTo('rent')];
  const lines = [
    { section: 'projects', item: { ...trip, id: 'old' } },
    { section: 'projects', media: { key: good.fileId, type: 'text/csv', size: 4 } },
    { data: btoa('rent') },
    {
      section: 'projects',
      item: {
        ...trip,
        id: 'new',
        files: [
          good,
          { ...good, id: 'twice' },
          { ...good, id: 'x', fileId: '../x' },
          { ...good, id: 'y', dataUrl: 'https://example.com' },
          { ...good, id: 'z', mediaType: 'image/png' },
        ],
      },
    },
  ];
  const store = openWorkspace('new');
  await restoreBackup(handmade(lines), { store, replacing: new Set() });
  const projects = await updateProjects();
  assert.deepEqual(
    projects.find(({ id }) => id === 'old'),
    { ...trip, id: 'old' }
  );
  assert.deepEqual(projects.find(({ id }) => id === 'new')?.files, [good]);
});

test('a backup keeps what replies found in their project, and that its search is off', async () => {
  const projectSearch = {
    queries: ['refund'],
    sources: [
      { mark: 'S1', title: 'Policy', fileKey: pointerTo('rent').fileId, page: 3 },
      {
        mark: 'S2',
        title: 'Old chat',
        chatId: id(1),
        messageId: id(3),
        date: 5,
        quote: { before: 'a', match: 'b', after: 'c' },
      },
    ],
    citations: [{ mark: 'S1', at: 1 }],
  };
  await updateProjects(() => [{ ...trip, isSearchOff: true }]);
  await setThreads([chat(1)]);
  await setMessages({ [id(1)]: [message(3, 'Found', { projectSearch })] });
  const file = await backUp();
  await restoreBackup(file, { store: openWorkspace('new'), replacing: new Set() });
  assert.deepEqual((await getMessages())[id(1)][0].projectSearch, projectSearch);
  assert.deepEqual(await updateProjects(), [{ ...trip, isSearchOff: true }]);
});
