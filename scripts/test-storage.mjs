// Runs the app's real storage (`utils/db.ts`) in Chromium, Firefox and WebKit: tabs that write at the
// same time, and a newer version in another tab. Playwright is not one of this repo's dependencies, so
// point it at a copy whose browsers are installed:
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
      import * as storage from './lforage';
      Object.assign(window, { Dexie, db, storage });`,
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
          .version(2)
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
};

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
