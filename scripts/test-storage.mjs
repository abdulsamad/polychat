// Runs the app's real storage (`utils/db.ts`) in Chromium, Firefox and WebKit: tabs that write at the
// same time, a newer version in another tab, media after a reload and an old key vault. Playwright is not among this repo's dependencies, so
// point it at a copy with its browsers installed:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core node scripts/test-storage.mjs [browser...]
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/serverless/package.json'));
const esbuild = require('esbuild');
const playwright = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const all = ['chromium', 'firefox', 'webkit'];
const named = all.filter((name) => process.argv.includes(name));
const browsers = named.length ? named : all;

const { outputFiles } = await esbuild.build({
  stdin: {
    contents: `import Dexie from 'dexie';
      import * as db from './db';
      import * as storage from './storage';
      import * as vault from './byok-vault';
      import { withRunPictures } from './stored-files';
      Object.assign(window, { Dexie, db, storage, vault, withRunPictures });`,
    resolveDir: join(root, 'apps/client/app/utils'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  tsconfig: join(root, 'apps/client/tsconfig.json'),
  define: { 'import.meta.env': '{}' },
});

const server = createServer(({ url }, response) => {
  const isCode = url === '/app.js';
  response.setHeader('Content-Type', isCode ? 'text/javascript' : 'text/html');
  response.end(isCode ? outputFiles[0].contents : '<!doctype html><script src="/app.js"></script>');
});
await new Promise((resolve) => server.listen(0, 'localhost', resolve));
const origin = `http://localhost:${server.address().port}`;

/** What every page has. */
const helpers = () => {
  window.storage.setActiveWorkspaceAccount('me');
  const say = (id) => ({
    id,
    role: 'user',
    type: 'text',
    content: `Text ${id}`,
    metadata: { timestamp: 5 },
  });
  const chat = (id, timestamp) => ({
    id,
    settings: { model: 'x', modelConfig: {} },
    metadata: { name: id, timestamp, version: 5 },
  });
  Object.assign(window, { say, chat });
};

const run = async (browser, check) => {
  // A profile on disk: private windows of WebKit refuse Blobs.
  const folder = await mkdtemp(join(tmpdir(), 'polychat-storage-'));
  const context = await playwright[browser].launchPersistentContext(folder);
  const open = async () => {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(helpers);
    return page;
  };
  try {
    await check({ open });
  } finally {
    await context.close();
    await rm(folder, { recursive: true, force: true });
  }
};

const checks = {
  'a newer version gets the database, and the older tab saves first': async ({ open }) => {
    const [older, newer] = [await open(), await open()];
    await older.evaluate(async () => {
      await window.storage.updateThreads(() => [window.chat('a', 1)]);
      window.db.onStorageOutdated(() =>
        window.storage.updateThreads((chats) => [window.chat('saved last', 2), ...chats])
      );
    });
    const upgrade = () =>
      newer.evaluate(async () => {
        const { db, DATABASE_NAME } = window.db;
        const next = new window.Dexie(DATABASE_NAME);
        next
          .version(db.verno + 1)
          .stores(
            Object.fromEntries(db.tables.map(({ name, schema }) => [name, schema.primKey.src]))
          );
        await next.open();
        const count = await next.table('chats').count();
        next.close();
        return count;
      });
    assert.equal(await upgrade(), 2);
    const error = await older.evaluate(() =>
      window.storage
        .updateThreads(() => [])
        .then(
          () => 'none',
          ({ name }) => name
        )
    );
    assert.equal(error, 'DatabaseClosedError');
    // Also after a while, as Dexie would open it again by itself.
    assert.equal(await upgrade(), 2);
  },

  'a tab that holds up the database is named, and then not': async ({ open }) => {
    const older = await open();
    await older.evaluate(async () => {
      const name = window.db.DATABASE_NAME;
      window.db.db.close();
      await window.Dexie.delete(name);
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 5);
        request.onsuccess = () => resolve((window.held = request.result));
        request.onerror = reject;
      });
    });
    const page = await open();
    await page.evaluate(() => {
      window.isDone = false;
      window.storage.getThreads().then(() => (window.isDone = true));
    });
    await page.waitForFunction(() => window.db.isDatabaseBlocked());
    await older.close();
    await page.waitForFunction(() => window.isDone && !window.db.isDatabaseBlocked());
  },

  'two tabs writing in one chat at once keep all of it': async ({ open }) => {
    const pages = [await open(), await open()];
    await Promise.all(
      pages.map((page, tab) =>
        page.evaluate(async (own) => {
          const ids = [];
          for (let at = 0; at < 40; at += 1) {
            const message = window.say(`${own}-${at}`);
            ids.push(message.id);
            const change = { changed: [message], removedIds: [], ids: [...ids], isInPlace: false };
            // Alone it is one of many, and unknown messages say the chat is gone here.
            const gone = await window.storage.saveMessages(
              () => ({ chats: { shared: change }, removed: [] }),
              []
            );
            if (gone.length) throw new Error('The chat was said to be gone');
            await window.storage.updateThreads((chats) => [
              window.chat(`${own}-${at}`, at),
              ...chats,
            ]);
          }
        }, tab)
      )
    );
    const { orders, shown, chats } = await pages[0].evaluate(async () => ({
      orders: (await window.db.db.messages.toArray()).map(({ order }) => order),
      shown: (await window.storage.getMessages(['shared'])).shared.map(({ id }) => id),
      chats: (await window.storage.getThreads()).length,
    }));
    assert.equal(chats, 80);
    assert.equal(shown.length, 80);
    assert.equal(new Set(orders).size, 80);
    for (const tab of [0, 1]) {
      assert.deepEqual(
        shown.filter((id) => id.startsWith(`${tab}-`)),
        Array.from({ length: 40 }, (_, at) => `${tab}-${at}`)
      );
    }
  },

  'a video saved in several places at once is kept, though the disk fills up': async ({ open }) => {
    const pages = [await open(), await open()];
    const results = await Promise.all(
      pages.map((page) =>
        page.evaluate(async () => {
          const { storage } = window;
          const { put } = IDBObjectStore.prototype;
          let writes = 0;
          IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'videoData' && (writes += 1) > 1) {
              throw new DOMException('Full', 'QuotaExceededError');
            }
            return put.apply(this, args);
          };
          const save = () => storage.saveVideo('job', new Blob(['paid'], { type: 'video/mp4' }), 6);
          return Promise.all([save(), save()]);
        })
      )
    );
    assert.deepEqual(results.flat(), ['saved', 'saved', 'saved', 'saved']);
    for (const page of pages) {
      const text = await page.evaluate(async () =>
        (await window.storage.getSavedVideo('job'))?.text()
      );
      assert.equal(text, 'paid');
    }
  },

  "Compare's pictures and Movie Maker's media are whole after a reload": async ({ open }) => {
    const page = await open();
    const url = await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 20 });
      canvas.getContext('2d').fillRect(0, 0, 40, 20);
      const image = { url: canvas.toDataURL('image/png'), alt: 'A', size: '' };
      const columns = [{ id: 'c', model: 'm', status: 'done', content: '', image }];
      const run = {
        id: 'r',
        timestamp: 1,
        prompt: 'P',
        winner: null,
        outputType: 'image',
        columns,
      };
      await window.storage.saveCompareRun(run);
      await window.storage.saveMovieBlob('m', new Blob(['take'], { type: 'video/mp4' }));
      return image.url;
    });
    await page.close();
    const seen = await (
      await open()
    ).evaluate(async () => {
      const [run] = await window.storage.getCompareRuns();
      const [whole] = await window.withRunPictures([run]);
      const take = await window.storage.getMovieBlob('m');
      return {
        stored: run.columns[0].image.url,
        shown: whole.columns[0].image.url,
        take: [take.type, await take.text()],
      };
    });
    assert.deepEqual(seen, { stored: '', shown: url, take: ['video/mp4', 'take'] });
  },
};

// localForage made the key vaults from before Dexie, at one of these versions.
for (const version of [1, 2]) {
  checks[`a key vault at version ${version} is used as it is`] = async ({ open }) => {
    const [older, page] = [await open(), await open()];
    // Its connection stays open, as another tab's would: an upgrade would wait for it.
    await older.evaluate(
      (own) =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open('polychat-secrets', own);
          request.onupgradeneeded = () => request.result.createObjectStore('byok_vault');
          request.onsuccess = () => resolve(void (window.held = request.result));
          request.onerror = reject;
        }),
      version
    );
    await page.evaluate(() =>
      window.vault.createVault('me', 'openai', 'sk-fake', { passphrase: 'a phrase' })
    );
    const seen = await (
      await open()
    ).evaluate(async () => {
      const { vault } = window;
      vault.setActiveAccount('me');
      await vault.unlockWithPassphrase('me', 'a phrase');
      const databases = await indexedDB.databases();
      const { version } = databases.find(({ name }) => name === 'polychat-secrets');
      return { key: vault.getProviderKey('me', 'openai'), version };
    });
    assert.deepEqual(seen, { key: 'sk-fake', version });
  };
}

let failures = 0;
const runBrowser = async (browser) => {
  for (const [name, check] of Object.entries(checks)) {
    try {
      await run(browser, check);
      console.log(`ok    ${browser}: ${name}`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL  ${browser}: ${name}\n${error.stack}`);
    }
  }
};
await Promise.all(browsers.map(runBrowser));
server.close();
process.exitCode = failures ? 1 : 0;
