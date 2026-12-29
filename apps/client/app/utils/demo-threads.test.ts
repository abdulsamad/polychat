// Bundle with esbuild, then run node's test runner from the repository root (it reads public/demo):
//   esbuild apps/client/app/utils/demo-threads.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' '--define:import.meta.env={}' \
//     --outfile=/tmp/demo-threads.test.mjs
//   node --test /tmp/demo-threads.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { getDefaultThread, type IThreads } from '@/store';
import { contractCapture } from './demo-captures/contract';
import { customersCapture } from './demo-captures/customers';
import { diagramCapture } from './demo-captures/diagram';
import { forecastCapture } from './demo-captures/forecast';
import { profitCapture } from './demo-captures/profit';
import { spendingCapture } from './demo-captures/spending';
import { surveyCapture } from './demo-captures/survey';
import { DemoFileError, demoFiles } from './demo-files';
import {
  createDemoWorkspace,
  createUpdatedDemoWorkspace,
  DEMO_SET_VERSION,
  demosWithPrivateFile,
  demoSummaries,
  hasOutdatedDemoThreads,
} from './demo-threads';
import { readStoredFile } from './stored-files';

const publicFolder = 'apps/client/public';
const { threads, messages } = createDemoWorkspace();
const ids = threads.map(({ id }) => id as string);
const attachments = Object.values(messages)
  .flat()
  .flatMap(({ imageAttachments = [], fileAttachments = [] }) => [
    ...imageAttachments,
    ...fileAttachments,
  ]);

const introducedIn14 = [
  'demo-profit',
  'demo-contract',
  'demo-spending',
  'demo-survey',
  'demo-forecast',
];
/** What someone whose set is this old gets, on top of what they still have. */
const newSince13 = [...introducedIn14, 'demo-customers'];
const set13 = [
  'demo-sketch',
  'demo-image',
  'demo-video',
  'demo-spreadsheet',
  'demo-saturn',
  'demo-photo',
  'demo-think',
  'demo-diagram',
  'demo-cup',
  'demo-search',
];
const stored = (list: readonly string[], demoVersion: number | undefined = 13) =>
  list.map((id) => {
    const thread = getDefaultThread();
    return { ...thread, id, metadata: { ...thread.metadata, isDemo: true, demoVersion } };
  }) as unknown as IThreads;
const updated = (list: IThreads) => createUpdatedDemoWorkspace(list).threads.map(({ id }) => id);

for (const [name, capture] of Object.entries({
  profit: profitCapture,
  contract: contractCapture,
  spending: spendingCapture,
  survey: surveyCapture,
  diagram: diagramCapture,
  customers: customersCapture,
  forecast: forecastCapture,
})) {
  test(`the ${name} example is a real capture, not a placeholder`, () => {
    assert.ok(!capture.isPlaceholder, 'capture it before this ships');
    assert.doesNotMatch(JSON.stringify(capture), /placeholder/i);
  });
}

test('the eleven examples come in their order, each with a line', () => {
  assert.deepEqual(
    [...threads]
      .sort((a, b) => b.metadata.timestamp - a.metadata.timestamp)
      .map(({ id, metadata: { name } }) => `${name} | ${demoSummaries[id]}`),
    [
      'Sketch to app | Draw it, then use it',
      'Explain lost profit | Chart + why - API key',
      'Make a poster | Then edit it - API key',
      'Check a contract | Can my rent go up?',
      'Make a video | With sound - API key',
      'See where pay goes | Press Run for a chart',
      'Is my plant safe? | Photo + web - API key',
      'Survey to PDF | One page - API key',
      'Draw how it works | Tapping a card to pay',
      'Clean a messy list | Into Excel - API key',
      'Forecast visitors | In a chart - API key',
    ]
  );
  assert.deepEqual(Object.keys(demoSummaries).sort(), [...ids].sort());
  assert.ok([...demosWithPrivateFile].every((id) => ids.includes(id)));
});

test('a card says "API key" exactly when its chat used one, and never three in a row', () => {
  const used = threads.map(({ metadata }) => Boolean(metadata.demoKeyModel));
  assert.deepEqual(
    used,
    ids.map((id) => demoSummaries[id].endsWith('API key'))
  );
  assert.equal(used.filter(Boolean).length, 7);
  assert.ok(!used.some((_, at) => used[at] && used[at + 1] && used[at + 2]));
});

test('every message has an id of its own, and ends its own chat', () => {
  const messageIds = Object.values(messages).flatMap((list) => list.map(({ id }) => id));
  assert.equal(new Set(messageIds).size, messageIds.length);
  for (const id of ids) {
    assert.deepEqual(
      messages[id].map(({ role }) => role),
      messages[id].map((_, at) => (at % 2 ? 'assistant' : 'user'))
    );
  }
});

test('an older set gives way to this one', () => {
  assert.equal(DEMO_SET_VERSION, 15);
  assert.ok(threads.every(({ metadata }) => metadata.demoVersion === DEMO_SET_VERSION));
  assert.ok(hasOutdatedDemoThreads(stored(set13)));
  assert.ok(!hasOutdatedDemoThreads(threads));
  assert.ok(!hasOutdatedDemoThreads([getDefaultThread()]));
  assert.deepEqual(updated(stored(set13)), ids);
});

test('examples someone deleted stay deleted, and the new ones arrive', () => {
  const left = ['demo-sketch', 'demo-cup'];
  assert.deepEqual([...updated(stored(left))].sort(), ['demo-sketch', ...newSince13].sort());
  // From the set before this one, only the new example is added.
  assert.deepEqual([...updated(stored(['demo-sketch', 'demo-profit'], 14))].sort(), [
    'demo-customers',
    'demo-profit',
    'demo-sketch',
  ]);
  // Nothing to update once this set is here, whatever was deleted from it.
  assert.ok(!hasOutdatedDemoThreads(threads.slice(3)));
});

test("people's own chats are never part of an update", () => {
  const own = getDefaultThread();
  const { threads: next, messages: nextMessages } = createUpdatedDemoWorkspace([
    own,
    ...stored(set13),
  ]);
  assert.ok(next.every(({ metadata }) => metadata.isDemo));
  assert.ok(!(own.id in nextMessages));
});

test('every file an example names is on the site, whole', () => {
  for (const [fileId, path] of Object.entries(demoFiles)) {
    const bytes = readFileSync(join(publicFolder, path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fileId, path);
  }
  for (const { name, dataUrl, fileId, size } of attachments) {
    const path = fileId ? demoFiles[fileId] : dataUrl;
    assert.match(path, /^\/demo\/[a-z0-9.-]+$/, name);
    assert.equal(statSync(join(publicFolder, path)).size, size, name);
  }
  const named = JSON.stringify(messages).match(/\/demo\/[\w.-]+/g) ?? [];
  for (const path of named) assert.ok(existsSync(join(publicFolder, path)), path);
});

test('files are under 2 MB, and those of older sets are still there', () => {
  const files = readdirSync(join(publicFolder, 'demo'));
  for (const file of files) {
    assert.ok(statSync(join(publicFolder, 'demo', file)).size < 2 * 1024 * 1024, file);
  }
  // Forks and imported examples may still show these.
  for (const file of [
    'rental-agreement.pdf',
    'saturn-day-earth-smiled.jpg',
    'saturn-hexagon.jpg',
    'saturn-north-pole.jpg',
    'saturn-rings.jpg',
  ]) {
    assert.ok(files.includes(file), file);
  }
});

test("an example's settings show the thinking level it was recorded with", () => {
  const levels = threads
    .filter(({ id }) => ['profit', 'survey', 'customers', 'forecast'].includes(id.slice(5)))
    .map(({ id, settings }) => [id, settings.modelConfig?.reasoning]);
  assert.deepEqual(levels, [
    ['demo-profit', 'medium'],
    ['demo-survey', 'medium'],
    ['demo-customers', 'high'],
    ['demo-forecast', 'medium'],
  ]);
});

test('no example names a hidden feature', () => {
  const text = JSON.stringify([threads, messages, demoSummaries]);
  assert.doesNotMatch(text, /saved? (?:as )?reports?|movie ?maker/i);
});

test("an example's file is fetched when it is needed, and only taken if it is the right one", async (t) => {
  const file = attachments.find(({ name }) => name === 'my-spending.csv')!;
  let isPage = false;
  let isOffline = false;
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (isOffline) throw new TypeError('Failed to fetch');
    return new Response(isPage ? '<!doctype html>' : readFileSync(join(publicFolder, path)));
  });

  const blob = await readStoredFile(file);
  assert.equal(blob?.size, file.size);
  assert.equal(blob?.type, 'text/csv');

  // Pages answers a missing file with the app's own page.
  isPage = true;
  await assert.rejects(readStoredFile(file), DemoFileError);
  // Not an example's: that one is gone.
  assert.equal(await readStoredFile({ ...file, fileId: 'a'.repeat(64) }), null);

  isPage = false;
  isOffline = true;
  await assert.rejects(readStoredFile(file), /Check your connection and try again/);
  isOffline = false;
  assert.equal((await readStoredFile(file))?.size, file.size);
});
