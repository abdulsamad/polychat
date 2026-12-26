// Runs the app's real storage (`utils/db.ts`) in Chromium, Firefox and WebKit: tabs that write at the
// same time, a newer version in another tab, and (TEMPORARY, with `utils/move-old-chats.ts`) moving
// chats out of the storage before, cut off at every write and with a full disk. Playwright is not one
// of this repo's dependencies, so point it at a copy whose browsers are installed:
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
      import localforage from 'localforage';
      import * as db from './db';
      import { demoFiles } from './demo-files';
      import * as storage from './lforage';
      import { createStore } from 'jotai';
      import { workspaceReadyAtom } from '@/store';
      import * as move from './move-old-chats';
      import { withFiles } from './stored-files';
      const store = createStore();
      store.set(workspaceReadyAtom, true);
      const moveOld = () => move.moveOldChats(store);
      Object.assign(window, { Dexie, localforage, db, demoFiles, storage, move, moveOld, withFiles });`,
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

/** What every page has: a workspace as the version before left it, and how to look at it moved. */
const helpers = () => {
  const account = 'me';
  window.storage.setActiveWorkspaceAccount(account);
  const { lforage } = window.storage;
  const hash = (blob) => window.storage.hashFile(blob);
  const read = (blob) =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  const paint = async (width, height) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d').fillRect(0, 0, width / 2, height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  };
  const vault = () =>
    window.localforage.createInstance({ name: 'polychat-secrets', storeName: 'byok_vault' });
  const say = (id, extra = {}) => ({
    id,
    role: 'user',
    type: 'text',
    content: `Text ${id}`,
    metadata: { timestamp: 5 },
    ...extra,
  });
  const chat = (id, timestamp, metadata = {}) => ({
    id,
    settings: { model: 'x', modelConfig: {} },
    metadata: { name: id, timestamp, version: 5, ...metadata },
  });

  const seed = async ({ chats = 30, megabytes = 0 } = {}) => {
    // Random, as some browsers count a file that repeats itself for less.
    const random = Array.from({ length: megabytes * 16 }, () =>
      crypto.getRandomValues(new Uint8Array(2 ** 16))
    );
    const table = new Blob(['a,b\n1,2\n', ...random], { type: 'text/csv' });
    const file = (extra) => ({ id: 'f', name: 'f', mediaType: 'text/csv', size: 8, ...extra });
    const image = file({ mediaType: 'image/png', dataUrl: await read(await paint(40, 30)) });
    const note = file({
      mediaType: 'text/plain',
      dataUrl: await read(new Blob(['Note'], { type: 'text/plain' })),
    });
    const drawn = { alt: 'Drawn', size: '1x1', url: await read(await paint(80, 20)) };
    const messages = {
      0: [
        say('0-a', {
          imageAttachments: [file({ dataUrl: '', fileId: await hash(table) }), image, note],
        }),
        say('0-b', { type: 'image_url', image_url: drawn }),
      ],
      // Its file is lost, and the next one is an example's: neither is in the database after.
      1: [
        say('1-a', { imageAttachments: [file({ dataUrl: '', fileId: 'f'.repeat(64) })] }),
        say('1-b', {
          imageAttachments: [file({ dataUrl: '', fileId: Object.keys(window.demoFiles)[0] })],
        }),
      ],
      demo: [say('example')],
    };
    for (let at = 2; at < chats; at += 1) {
      messages[at] = Array.from({ length: 10 }, (_, index) => say(`${at}-${index}`));
    }
    await lforage.setItem(`chat-file:${account}:${await hash(table)}`, table);
    await lforage.setItem(`threads:${account}`, [
      chat('demo', 2000, { isDemo: true }),
      ...Array.from({ length: chats }, (_, id) => chat(`${id}`, 1000 - id)),
    ]);
    await lforage.setItem(`messages:${account}`, messages);
    await lforage.setItem(`config:${account}`, { language: 'hi-IN' });
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = new Uint8Array(12);
    const secret = new TextEncoder().encode('a key');
    await vault().setItem('test', {
      key,
      iv,
      data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, secret),
    });
    delete messages.demo;
    // What it has to look like once it is moved, with the files in the messages.
    const [table1, ...others] = messages[0][0].imageAttachments;
    const { fileId: _fileId, ...rest } = table1;
    messages[0][0].imageAttachments = [{ ...rest, dataUrl: await read(table) }, ...others];
    return { list: Array.from({ length: chats }, (_, id) => `${id}`), messages };
  };

  /** Everything there is, as it would be shown. */
  const look = async () => {
    const threads = await window.storage.getThreads();
    const messages = {};
    // The example's file would come from the site.
    const isHere = ({ fileId }) => !(fileId in window.demoFiles);
    for (const [id, own] of Object.entries(await window.storage.getMessages())) {
      messages[id] = await window.withFiles(own, isHere);
    }
    return { list: threads.map(({ id }) => id), messages };
  };
  const readVault = async () => {
    const { key, iv, data } = await vault().getItem('test');
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(opened);
  };
  const lookAround = async () => ({
    old: (await lforage.keys()).filter((key) => /^(threads|messages|chat-file):/.test(key)),
    language: (await window.storage.getConfig())?.language,
    secret: await readVault(),
    files: await window.db.db.files.count(),
    data: await window.db.db.fileData.count(),
  });
  /** The tab dies at the given write: nothing after it reaches a database. */
  const dieAt = (at) => {
    let count = 0;
    for (const [{ prototype }, names] of [
      [IDBObjectStore, ['put', 'add', 'delete', 'clear']],
      [IDBCursor, ['delete']],
    ]) {
      for (const name of names) {
        const real = prototype[name];
        prototype[name] = function (...given) {
          count += 1;
          if (count >= at) {
            window.isDead = true;
            throw new Error('The tab is closed');
          }
          return real.apply(this, given);
        };
      }
    }
  };
  const attempt = () =>
    window.moveOld().then(
      ({ lostFiles }) => lostFiles,
      ({ message }) => message
    );
  Object.assign(window, { seed, look, lookAround, dieAt, attempt, say, chat });
};

const run = async (browser, check, needsQuota) => {
  // A profile on disk: private windows of WebKit refuse Blobs.
  const folder = await mkdtemp(join(tmpdir(), 'polychat-storage-'));
  // Only Chromium's private windows take another size for the disk.
  let context = needsQuota
    ? await (await playwright[browser].launch()).newContext()
    : await playwright[browser].launchPersistentContext(folder);
  const open = async () => {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(helpers);
    return page;
  };
  /** Closes the browser and opens it again, so everything is read from the disk. */
  const reopen = async () => {
    await context.close();
    context = await playwright[browser].launchPersistentContext(folder);
    return open();
  };
  try {
    await check({ context, open, reopen });
  } finally {
    await context.close();
    await context.browser()?.close();
    await rm(folder, { recursive: true, force: true });
  }
};
const wipe = (page) =>
  page.evaluate(async () => {
    await window.storage.lforage.clear();
    await Promise.all(window.db.db.tables.map((table) => table.clear()));
  });
const checkMoved = async (page, expected) => {
  assert.deepEqual(await page.evaluate(() => window.look()), expected);
  assert.deepEqual(await page.evaluate(() => window.lookAround()), {
    old: [],
    language: 'hi-IN',
    secret: 'a key',
    files: 4,
    data: 4,
  });
};
/** Holds a lock as a tab of the version before does. */
const hold = (page, name) =>
  page.evaluate(
    (lock) =>
      new Promise((resolve) => {
        navigator.locks.request(lock, { mode: 'shared' }, () => {
          resolve();
          return new Promise(() => {});
        });
      }),
    name
  );

/** TEMPORARY, with `utils/move-old-chats.ts`. */
const oldChatChecks = {
  'old chats come over once, and the vault and settings stay': async ({ open, reopen }) => {
    const page = await open();
    const expected = await page.evaluate(() => window.seed({ chats: 300, megabytes: 8 }));
    const took = await page.evaluate(async () => {
      const from = performance.now();
      const lost = await window.attempt();
      if (lost !== 1) throw new Error(`Not moved: ${lost}`);
      return Math.round(performance.now() - from);
    });
    await checkMoved(page, expected);
    const sizes = await page.evaluate(async () => {
      const [prompt, drawn] = (await window.storage.getMessages(['0']))[0];
      const withSize = [prompt.imageAttachments[1], drawn.image_url];
      return withSize.map(({ width, height }) => [width, height]);
    });
    assert.deepEqual(sizes, [
      [40, 30],
      [80, 20],
    ]);
    assert.equal(await page.evaluate(() => window.attempt()), 0);
    await checkMoved(page, expected);
    await checkMoved(await reopen(), expected);
    return `300 chats in ${took} ms`;
  },

  'cut off at any write, the old chats are whole and the next try moves them': async ({ open }) => {
    let cuts = 0;
    for (let at = 1; ; at += 1) {
      const page = await open();
      await wipe(page);
      const expected = await page.evaluate(() => window.seed({ chats: 4 }));
      await page.evaluate((given) => {
        window.dieAt(given);
        window.isDone = false;
        window.moveOld().then(
          () => (window.isDone = true),
          () => {}
        );
      }, at);
      await page.waitForFunction(() => window.isDead || window.isDone);
      const isWhole = await page.evaluate(() => !window.isDead);
      // While it still tries to clean up, as when the tab is closed.
      await page.close();
      const next = await open();
      if (!isWhole) {
        const { old } = await next.evaluate(() => window.lookAround());
        assert.ok(old.length === 3 || !old.length, `cut at ${at}: ${old}`);
        assert.equal(await next.evaluate(() => window.attempt()), old.length ? 1 : 0);
      }
      await checkMoved(next, expected);
      await next.close();
      if (isWhole) break;
      cuts += 1;
    }
    assert.ok(cuts > 25, `${cuts}`);
    return `${cuts} cuts`;
  },

  'an old tab has to be closed first, and what it wrote comes too': async ({ open }) => {
    const old = await open();
    await old.evaluate(() => window.seed({ chats: 4 }));
    await hold(old, 'polychat-files:me');
    const page = await open();
    assert.match(await page.evaluate(() => window.attempt()), /old version/);
    assert.deepEqual((await page.evaluate(() => window.look())).list, []);
    await old.evaluate(async () => {
      const { lforage } = window.storage;
      const messages = await lforage.getItem('messages:me');
      messages[2].push(window.say('late'));
      await lforage.setItem('messages:me', messages);
    });
    await old.close();
    // A browser may take a moment to see that it is gone.
    await page.waitForFunction(async () => (await window.attempt()) === 1);
    assert.equal((await page.evaluate(() => window.look())).messages[2].length, 11);
  },

  'two tabs that move at once do it once': async ({ open }) => {
    const [one, two] = [await open(), await open()];
    const expected = await one.evaluate(() => window.seed({ chats: 200 }));
    const said = await Promise.all([one, two].map((page) => page.evaluate(() => window.attempt())));
    assert.ok(said.includes(1), `${said}`);
    assert.ok(
      said.every((each) => [0, 1].includes(each) || /moving them right now/.test(each)),
      `${said}`
    );
    await checkMoved(two, expected);
  },

  'old chats are deleted with all chats, and hold up the video clean-up': async ({ open }) => {
    const page = await open();
    await page.evaluate(() => window.seed({ chats: 4 }));
    const kept = await page.evaluate(async () => {
      const { saveVideo, sweepSavedVideos, getSavedVideo, updateThreads } = window.storage;
      await updateThreads(() => [window.chat('new', 1)]);
      const sweep = async () => {
        await saveVideo('job', new Blob(['video']));
        await sweepSavedVideos([]);
        await sweepSavedVideos([], Date.now() + 9 * 24 * 60 * 60 * 1000);
        return Boolean(await getSavedVideo('job'));
      };
      const before = await sweep();
      await window.move.deleteOldChats('me');
      return [before, await sweep(), (await window.look()).list];
    });
    assert.deepEqual(kept, [true, false, ['new']]);
    await page.evaluate(() => window.seed({ chats: 4 }));
    await page.evaluate(() => window.storage.deleteAllChats());
    assert.deepEqual((await page.evaluate(() => window.lookAround())).old, []);
    assert.deepEqual((await page.evaluate(() => window.look())).list, []);
    await page.evaluate(() => window.seed({ chats: 4 }));
    await page.evaluate(() => window.storage.clearLocalData());
    assert.deepEqual((await page.evaluate(() => window.lookAround())).old, []);
  },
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

/** Only Chromium lets a test say how large its disk is. */
const inChromium = {
  'a full disk leaves the old chats, which are moved once there is room': async ({
    context,
    open,
  }) => {
    const page = await open();
    const session = await context.newCDPSession(page);
    const setQuota = (megabytes) =>
      session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: megabytes * 2 ** 20 });
    await setQuota(30);
    const expected = await page.evaluate(() => window.seed({ chats: 4, megabytes: 20 }));
    assert.match(await page.evaluate(() => window.attempt()), /no space left/);
    assert.equal((await page.evaluate(() => window.lookAround())).old.length, 3);
    await setQuota(200);
    assert.equal(await page.evaluate(() => window.attempt()), 1);
    await checkMoved(page, expected);
  },
};

let failures = 0;
const runBrowser = async (browser) => {
  for (const [name, check] of Object.entries({
    ...checks,
    ...oldChatChecks,
    ...(browser === 'chromium' && inChromium),
  })) {
    try {
      let note;
      const takeNote = async (given) => {
        note = await check(given);
      };
      await run(browser, takeNote, name in inChromium);
      console.log(`ok    ${browser}: ${name}${note ? ` (${note})` : ''}`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL  ${browser}: ${name}\n${error.stack}`);
    }
  }
};
await Promise.all(browsers.map(runBrowser));
server.close();
process.exitCode = failures ? 1 : 0;
