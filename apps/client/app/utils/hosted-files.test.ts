// Run: pnpm test hosted-files
import { failWrites, resetStorage } from './storage.test-helper';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, test } from 'node:test';

import { readFile, writeFile } from './db';
import { createHostedFiles, dropKeptFiles, type HostedFile } from './hosted-files';
import { fakeCaches, getCacheSize, resetCaches, stores } from './caches.test-helper';

const DAY_MS = 24 * 60 * 60 * 1000;
let space: { usage: number; quota: number } | undefined;
/** What the host has, by address, and what it was asked for. */
let hosted: Record<string, string> = {};
let asked: string[] = [];

Object.defineProperty(navigator, 'storage', {
  value: { estimate: async () => space ?? {} },
  configurable: true,
});
globalThis.fetch = async (input) => {
  const url = String(input);
  asked.push(url);
  return url in hosted ? new Response(hosted[url]) : new Response('Not here', { status: 404 });
};

const toFile = (name: string, content: string): HostedFile => ({
  name,
  size: content.length,
  sha256: createHash('sha256').update(content).digest('hex'),
});
const numpy = toFile('numpy', 'one');
const font = toFile('font', 'letters');
/** As a new page has it, with the files of a version of the app. */
const openPage = (
  files: HostedFile[],
  options: Partial<Parameters<typeof createHostedFiles>[0]> = {}
) =>
  createHostedFiles({
    cacheName: 'polychat-python',
    getUrl: ({ name }) => `/v1/${name}`,
    files,
    ...options,
  });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const read = async (page: ReturnType<typeof openPage>, file: HostedFile) => {
  const files = await page.get([file]);
  await settle();
  return new TextDecoder().decode(files[file.name]);
};
const takeAsked = () => asked.splice(0);

beforeEach(async () => {
  await resetStorage();
  resetCaches();
  space = undefined;
  hosted = { '/v1/numpy': 'one', '/v1/font': 'letters' };
  asked = [];
});

test('a file is downloaded once, and then comes from this browser', async () => {
  assert.equal(await read(openPage([numpy]), numpy), 'one');
  assert.deepEqual(takeAsked(), ['/v1/numpy']);
  hosted = {};
  assert.equal(await read(openPage([numpy]), numpy), 'one');
  assert.deepEqual(takeAsked(), []);
});

test('progress is only that of a real download, and of what is missing', async () => {
  const page = openPage([numpy, font]);
  const progress: number[][] = [];
  const onProgress = (...said: number[]) => progress.push(said);
  await page.get([numpy], { onProgress });
  assert.deepEqual(progress.splice(0), [[0, numpy.size]]);
  await page.get([numpy], { onProgress });
  assert.deepEqual(progress, []);
  await page.get([numpy, font], { onProgress });
  assert.deepEqual(progress.splice(0), [[0, font.size]]);
});

test('a quick answer is not called a download, and a slow one is, before anything arrives', async () => {
  const progress: number[][] = [];
  const onProgress = (...said: number[]) => progress.push(said);
  await openPage([numpy]).get([numpy], { onProgress, quietMs: 200 });
  assert.deepEqual(progress, []);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...given) => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return realFetch(...given);
  };
  await openPage([font]).get([font], { onProgress, quietMs: 20 });
  globalThis.fetch = realFetch;
  assert.deepEqual(progress[0], [0, font.size]);
});

test('one still being written is waited for, though its bytes were handed on', async () => {
  const page = openPage([numpy]);
  const first = await page.get([numpy]);
  // As the sandbox takes them.
  structuredClone(first.numpy, { transfer: [first.numpy] });
  assert.equal(await read(page, numpy), 'one');
  assert.equal(takeAsked().length, 1);
});

test('a new version downloads only what changed, whatever the addresses', async () => {
  await openPage([numpy, font]).get([numpy, font]);
  await settle();
  takeAsked();
  const changed = toFile('numpy', 'two');
  hosted = { '/v2/numpy': 'two', '/v2/font': 'letters' };
  const next = openPage([changed, font], { getUrl: ({ name }) => `/v2/${name}` });
  const files = await next.get([changed, font]);
  assert.equal(new TextDecoder().decode(files.numpy), 'two');
  assert.deepEqual(takeAsked(), ['/v2/numpy']);
});

test('a damaged file is downloaded again, and a wrong answer is never kept', async () => {
  await read(openPage([numpy]), numpy);
  const [store] = stores.values();
  for (const key of store.keys()) store.set(key, new Response('0ne'));
  takeAsked();
  assert.equal(await read(openPage([numpy]), numpy), 'one');
  assert.deepEqual(takeAsked(), ['/v1/numpy']);

  hosted['/v1/font'] = 'my page';
  await assert.rejects(openPage([font]).get([font]), /does not match its hash/);
  // Once more past the browser's own cache, and then no more.
  assert.equal(takeAsked().length, 2);
  await settle();
  assert.equal(store.size, 1);
});

test('files of another version go once they are old enough, and never those in use', async () => {
  await openPage([numpy, font]).get([numpy, font]);
  await settle();
  const [store] = stores.values();
  await read(openPage([numpy]), numpy);
  assert.equal(store.size, 2);
  const realNow = Date.now;
  Date.now = () => realNow() + DAY_MS + 1;
  await read(openPage([numpy]), numpy);
  Date.now = realNow;
  assert.deepEqual(
    [...store.keys()].map((url) => url.split('/').pop()),
    [numpy.sha256]
  );
});

test('each kind has its own share of the space', async () => {
  space = { usage: 48, quota: 100 };
  await read(openPage([numpy]), numpy);
  await read(openPage([numpy]), numpy);
  assert.equal(takeAsked().length, 2);
  await read(openPage([numpy], { maxSpaceShare: 0.6 }), numpy);
  await read(openPage([numpy]), numpy);
  assert.equal(takeAsked().length, 1);
});

test('a second place is asked once the first fails, and its own copy is kept', async () => {
  const packed = toFile('font', 'letters, packed otherwise');
  const model = { ...font, mirror: { size: packed.size, sha256: packed.sha256 } };
  const options = {
    getUrl: ({ name }: HostedFile) => `/main/${name}`,
    getMirrorUrl: ({ name }: HostedFile) => `/mirror/${name}`,
  };
  hosted = { '/mirror/font': 'letters, packed otherwise' };
  assert.equal(await read(openPage([model], options), model), 'letters, packed otherwise');
  assert.deepEqual(takeAsked(), ['/main/font', '/mirror/font']);

  hosted = {};
  const next = openPage([model], options);
  assert.deepEqual([...(await next.getKeptNames([model, numpy]))], ['font']);
  assert.equal(await read(next, model), 'letters, packed otherwise');
  assert.deepEqual(takeAsked(), []);

  await next.remove(model);
  assert.equal((await next.getKeptNames([model])).size, 0);
});

test('the second place is not asked after a stop, nor trusted with a wrong file', async () => {
  const options = { getMirrorUrl: ({ name }: HostedFile) => `/mirror/${name}` };
  hosted = { '/mirror/font': 'my page' };
  await assert.rejects(openPage([font], options).get([font]), /does not match its hash/);
  takeAsked();
  const stopped = new AbortController();
  stopped.abort();
  const page = openPage([font], options);
  await assert.rejects(page.get([font], { signals: [stopped.signal] }));
  assert.deepEqual(takeAsked(), []);
});

test('files that must be kept already are never downloaded', async () => {
  const page = openPage([numpy]);
  await assert.rejects(page.get([numpy], { onlyKept: true }), /Not kept/);
  assert.deepEqual(takeAsked(), []);
  await read(page, numpy);
  assert.ok((await page.get([numpy], { onlyKept: true })).numpy);
});

test('a stop and a stall end a download', async () => {
  const stopped = new AbortController();
  stopped.abort();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      const end = () => reject(new DOMException('Ended', 'AbortError'));
      if (init?.signal?.aborted) end();
      init?.signal?.addEventListener('abort', end);
    });
  const page = openPage([numpy], { stallMs: 20 });
  const results = await Promise.allSettled([
    page.get([numpy], { signals: [undefined, stopped.signal] }),
    page.get([numpy]),
  ]);
  globalThis.fetch = realFetch;
  for (const result of results) {
    assert.equal(result.status === 'rejected' && result.reason.name, 'AbortError');
  }
});

test('a browser without this storage only downloads', async () => {
  Object.assign(globalThis, { caches: undefined });
  const page = openPage([numpy]);
  assert.equal(await read(page, numpy), 'one');
  assert.equal(await read(page, numpy), 'one');
  assert.equal(takeAsked().length, 2);
  assert.equal(await dropKeptFiles(), false);
});

test('with no space left they make room, and what a person has is saved', async () => {
  await read(openPage([numpy]), numpy);
  const full = () => new DOMException('Full', 'QuotaExceededError');
  failWrites('fileData', () => (getCacheSize() ? full() : undefined));
  const saved = await Promise.all(
    ['one', 'two', 'three'].map((id) => writeFile('me', id, new Blob([id])))
  );
  assert.deepEqual(saved, [true, true, true]);
  assert.equal(await (await readFile('me', 'three'))?.text(), 'three');
  assert.equal(stores.size, 0);
});

test('a write goes in when something else made the room', async () => {
  let writes = 0;
  failWrites('fileData', () => {
    writes += 1;
    return writes === 1 ? new DOMException('Full', 'QuotaExceededError') : undefined;
  });
  assert.equal(await writeFile('me', 'one', new Blob(['one'])), true);
  assert.equal(await (await readFile('me', 'one'))?.text(), 'one');
});

test('files that are to go are not put back by a download that still runs', async () => {
  const realFetch = globalThis.fetch;
  let answer = () => {};
  globalThis.fetch = async (...given) => {
    await new Promise<void>((resolve) => (answer = resolve));
    return realFetch(...given);
  };
  const files = openPage([numpy]).get([numpy]);
  await settle();
  await dropKeptFiles();
  answer();
  assert.equal(new TextDecoder().decode((await files).numpy), 'one');
  await settle();
  globalThis.fetch = realFetch;
  assert.equal(getCacheSize(), 0);
});

test('storage that never answers holds nothing up', async () => {
  const never = () => new Promise<never>(() => {});
  Object.assign(globalThis, { caches: { ...fakeCaches, open: never } });
  const stopped = new AbortController();
  const stoppedAt = performance.now();
  const ended = openPage([numpy], { stallMs: 2_000 }).get([numpy], { signals: [stopped.signal] });
  stopped.abort();
  await assert.rejects(ended, { name: 'AbortError' });
  assert.ok(performance.now() - stoppedAt < 1_000);
  const page = openPage([numpy], { stallMs: 30 });
  assert.equal(await read(page, numpy), 'one');
  // Given up for this page, so the next one doesn't wait again.
  const startedAt = performance.now();
  await page.get([numpy]);
  assert.ok(performance.now() - startedAt < 25);
});

test('storage that answers late is used again', async () => {
  await read(openPage([numpy]), numpy);
  takeAsked();
  const open = async (name: string) => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return fakeCaches.open(name);
  };
  Object.assign(globalThis, { caches: { ...fakeCaches, open } });
  const page = openPage([numpy], { stallMs: 20 });
  assert.equal(await read(page, numpy), 'one');
  assert.equal(takeAsked().length, 1);
  Object.assign(globalThis, { caches: fakeCaches });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await read(page, numpy), 'one');
  assert.deepEqual(takeAsked(), []);
});

test('a save in a full browser ends, though the storage never answers', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const never = () => new Promise<never>(() => {});
  Object.assign(globalThis, { caches: { ...fakeCaches, open: never } });
  const dropped = dropKeptFiles();
  context.mock.timers.tick(5_000);
  assert.equal(await dropped, false);
});

test('with nothing left to give, a full browser is still said to be full', async () => {
  failWrites('fileData', () => new DOMException('Full', 'QuotaExceededError'));
  await assert.rejects(writeFile('me', 'file', new Blob(['mine'])), /Full/);
});
