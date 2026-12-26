// Runs the app's real storage (`utils/db.ts`) in Chromium, Firefox and WebKit: tabs that write at the
// same time, a newer version in another tab, and (TEMPORARY, with `utils/move-old-records.ts`) moving
// what localForage kept. Playwright and localForage are not among this repo's dependencies, so point it
// at a copy of each, Playwright's with its browsers installed. Without localForage nothing is moved:
//   PLAYWRIGHT=/path/to/node_modules/playwright-core \
//   LOCALFORAGE=/path/to/node_modules/localforage/dist/localforage.js \
//     node scripts/test-storage.mjs [browser...]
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
      import * as move from './move-old-records';
      import * as vault from './byok-vault';
      import { toast } from 'sonner';
      import { withRunPictures } from './stored-files';
      Object.assign(window, { Dexie, db, storage, move, vault, toast, withRunPictures });`,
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
    await check({ open, context });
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
};

// TEMPORARY, with `utils/move-old-records.ts`: until the end of `moveChecks`.

/** What the pages of the move have: old data as localForage keeps it, and how to look at it moved. */
const moveHelpers = () => {
  const { storage, move, vault, localforage } = window;
  const old = localforage.createInstance({ name: 'polychat', storeName: 'keyvaluepairs' });
  const hash = (blob) => storage.hashFile(blob);
  const clip = (megabytes, start) =>
    new Blob(
      [
        start,
        ...Array.from({ length: megabytes * 16 }, () =>
          crypto.getRandomValues(new Uint8Array(65536))
        ),
      ],
      { type: 'video/mp4' }
    );
  const paint = async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 20 });
    canvas.getContext('2d').fillRect(0, 0, 40, 20);
    return canvas.toDataURL('image/png');
  };
  const run = (id, timestamp, url) => ({
    id,
    timestamp,
    prompt: id,
    winner: null,
    ...(url && { outputType: 'image' }),
    columns: [
      {
        id: 'c',
        model: 'm',
        status: 'done',
        content: 'Hi',
        ...(url && { image: { url, alt: 'A', size: '' } }),
      },
    ],
  });
  /** Gives the videos' hashes. */
  const seed = async (account, { megabytes = 0, extra = {} } = {}) => {
    const videos = { 'job:1': clip(megabytes, 'one'), 'job-2': clip(megabytes, 'two') };
    const records = {
      [`config:${account}`]: { language: account, customInstructions: 'Old text' },
      [`user-settings:${account}`]: { model: 'gemini', profile: 'normal' },
      [`assistants:${account}`]: ['b', 'a'].map((id) => ({
        id,
        name: id,
        instructions: id,
        createdAt: 1,
      })),
      [`saved-reports:${account}`]: [],
      [`compare-votes:${account}`]: [
        { id: 'v', timestamp: 5, prompt: 'P', results: [], winner: 'm' },
      ],
      [`compare-runs:${account}`]: [run('r2', 2, await paint()), run('r1', 1)],
      [`movie-universes:${account}`]: { v: 1, universes: [{ id: 'u', name: 'U', createdAt: 1 }] },
      [`movie-world:${account}:u`]: { v: 1, characters: [], locations: [], props: [] },
      [`movie-blob:${account}:m`]: clip(0, 'take'),
      ...Object.fromEntries(
        Object.entries(videos).map(([id, blob]) => [`chat-video:${account}:${id}`, blob])
      ),
      ...extra,
    };
    for (const [key, value] of Object.entries(records)) await old.setItem(key, value);
  };
  const hashOf = async (reading) => {
    const blob = await reading;
    return blob && [blob.type, blob.size, await hash(blob)].join();
  };
  /** Everything there is, wherever it is. */
  const look = async () => ({
    config: await storage.getConfig(),
    model: (await storage.getUserSettings())?.model,
    assistants: (await storage.updateAssistants()).map(({ id }) => id),
    votes: (await storage.getCompareVotes()).map(({ id }) => id),
    runs: await window.withRunPictures(await storage.getCompareRuns()),
    sizes: [...(await storage.getSavedVideoSizes())].sort(),
    videos: [
      await hashOf(storage.getSavedVideo('job:1')),
      await hashOf(storage.getSavedVideo('job-2')),
    ],
    universes: (await storage.getMovieUniverses()).map(({ id }) => id),
    take: await hashOf(storage.getMovieBlob('m')),
  });
  const oldKeys = async () => {
    const databases = await indexedDB.databases();
    return databases.some(({ name }) => name === 'polychat') ? (await old.keys()).sort() : null;
  };
  /** Every write from the `last` on fails, as `getError` says. Gives how many there were. */
  const failWrites = (last, getError = () => new Error('Cut off')) => {
    const store = IDBObjectStore.prototype;
    const count = { writes: 0 };
    for (const name of ['put', 'add', 'delete']) {
      const original = store[name];
      store[name] = function (...args) {
        const error = (count.writes += 1) > last && getError(this, name, args);
        if (error) throw error;
        return original.apply(this, args);
      };
    }
    return count;
  };
  const versionOf = async (name) =>
    (await indexedDB.databases()).find((database) => database.name === name)?.version;
  Object.assign(window, {
    old,
    seed,
    look,
    run,
    clip,
    paint,
    oldKeys,
    failWrites,
    versionOf,
    vault,
    move,
  });
};

/** Runs in the page with that account open. */
const evaluateAs = (page, account, work, given) =>
  page.evaluate(
    async ({ own, code, value }) => {
      window.storage.setActiveWorkspaceAccount(own);
      return (0, eval)(`(${code})`)(value, own);
    },
    { own: account, code: work.toString(), value: given }
  );

const openers = (open) => async () => {
  const page = await open();
  await page.addScriptTag({ path: process.env.LOCALFORAGE });
  await page.evaluate(moveHelpers);
  return page;
};

/** Only Chromium lets a test say how large its disk is. */
const inChromium = 'a real full disk loses nothing either';
const moveChecks = {
  'all of it moves, for one account at a time, and is there after a reload': async ({ open }) => {
    let page = await open();
    const before = await evaluateAs(page, 'user_1', async () => {
      await window.seed('user_1', { megabytes: 6 });
      await window.seed('user_12');
      await window.old.setItem('openrouter-model-pricing', { prices: {} });
      return window.look();
    });
    assert.deepEqual(before.assistants, ['b', 'a']);
    assert.equal(before.videos.filter(Boolean).length, 2);
    await evaluateAs(page, 'user_1', () => window.move.moveOldRest('user_1'));
    assert.deepEqual(await evaluateAs(page, 'user_1', () => window.look()), before);
    const left = await page.evaluate(() => window.oldKeys());
    assert.ok(left.length > 5 && left.every((key) => !/:user_1(:|$)/.test(key)), left.join());
    await page.close();

    page = await open();
    const other = await evaluateAs(page, 'user_12', async () => {
      const seen = await window.look();
      await window.move.moveOldRest('user_12');
      return { seen, after: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual(other.after, other.seen);
    assert.equal(other.left, null);
    await page.close();
    // The old database is gone, which is when WebKit loses what a Blob from it holds.
    page = await open();
    assert.deepEqual(await evaluateAs(page, 'user_1', () => window.look()), before);
  },

  'cut off at every write, it all shows, and the next opening finishes it': async ({ open }) => {
    let isDone = false;
    let cut = 0;
    for (; !isDone; cut += 1) {
      const account = `cut-${cut}`;
      const page = await open();
      const { seen, isLast } = await evaluateAs(
        page,
        account,
        async (last, own) => {
          await window.seed(own);
          const count = window.failWrites(last);
          await window.move.moveOldRest(own);
          return { seen: await window.look(), isLast: count.writes <= last };
        },
        cut
      );
      isDone = isLast;
      await page.close();
      const next = await open();
      const { after, left } = await evaluateAs(next, account, async (_given, own) => {
        await window.move.moveOldRest(own);
        return { after: await window.look(), left: await window.oldKeys() };
      });
      await next.close();
      assert.deepEqual(seen, after, `cut ${cut}`);
      assert.equal(left, null, `cut ${cut}`);
      assert.deepEqual(after.assistants, ['b', 'a']);
      assert.ok(after.videos.every(Boolean) && after.runs[0].columns[0].image.url.length > 50);
    }
    assert.ok(cut > 25, `${cut} cuts`);
  },

  'two tabs at once move it once': async ({ open }) => {
    const pages = [await open(), await open()];
    const before = await evaluateAs(pages[0], 'me', async () => {
      await window.seed('me', { megabytes: 2 });
    });
    assert.equal(before, undefined);
    const seen = await Promise.all(
      pages.map((page) =>
        evaluateAs(page, 'me', async () => {
          const first = await window.look();
          await window.move.moveOldRest('me');
          return [first, await window.look()];
        })
      )
    );
    for (const each of seen.flat()) assert.deepEqual(each, seen[0][0]);
    // The empty database goes once one tab is alone.
    assert.deepEqual(await pages[0].evaluate(() => window.oldKeys()), []);
    await Promise.all(pages.map((page) => page.close()));
    const page = await open();
    await evaluateAs(page, 'me', () => window.move.moveOldRest('me'));
    assert.equal(await page.evaluate(() => window.oldKeys()), null);
  },

  'what does not read back as it was stays, and moves the next time': async ({ open }) => {
    let page = await open();
    const before = await evaluateAs(page, 'me', async () => {
      await window.seed('me');
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (row, ...key) {
        const wrong = {
          assistants: { ...row, value: { id: row?.id } },
          videoData: { ...row, blob: new Blob(['wrong']) },
        }[this.name];
        return put.apply(this, [wrong || row, ...key]);
      };
      await window.move.moveOldRest('me');
      return { seen: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual(before.seen.assistants, ['b', 'a']);
    assert.ok(before.left.includes('assistants:me') && before.left.includes('chat-video:me:job-2'));
    await page.close();
    page = await open();
    const after = await evaluateAs(page, 'me', async () => {
      await window.move.moveOldRest('me');
      return { seen: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual(after, { seen: before.seen, left: null });
  },

  'a full disk leaves it where it is, and it moves once there is room': async ({ open }) => {
    let page = await open();
    const { before, seen, left, saved } = await evaluateAs(page, 'me', async () => {
      await window.seed('me');
      const expected = await window.look();
      window.move.moves.clear();
      window.failWrites(0, (store, name) =>
        name !== 'delete' &&
        store.name !== 'settings' &&
        store.transaction.db.name === 'polychat-db'
          ? new DOMException('Full', 'QuotaExceededError')
          : undefined
      );
      await window.move.moveOldRest('me');
      return {
        before: expected,
        seen: await window.look(),
        left: await window.oldKeys(),
        saved: await window.storage.saveVideo('job-2', new Blob(['other'])),
      };
    });
    assert.deepEqual(seen, before);
    assert.equal(saved, 'saved');
    assert.ok(left.includes('chat-video:me:job:1') && left.includes('compare-runs:me'));
    await page.close();
    page = await open();
    const after = await evaluateAs(page, 'me', async () => {
      await window.move.moveOldRest('me');
      return [await window.look(), await window.oldKeys()];
    });
    assert.deepEqual(after, [before, null]);
  },

  [inChromium]: async ({ open, context }) => {
    const page = await open();
    const session = await context.newCDPSession(page);
    const setQuota = (megabytes) =>
      session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: megabytes * 2 ** 20 });
    await setQuota(45);
    const before = await evaluateAs(page, 'me', async () => {
      await window.seed('me', { megabytes: 20 });
      const seen = await window.look();
      window.move.moves.clear();
      return seen;
    });
    const { seen, left } = await evaluateAs(page, 'me', async () => {
      await window.move.moveOldRest('me');
      return { seen: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual(seen, before);
    assert.ok(
      left.some((key) => key.startsWith('chat-video:')),
      left.join()
    );
    await setQuota(500);
    const after = await evaluateAs(page, 'me', async () => {
      window.move.moves.clear();
      await window.move.moveOldRest('me');
      return [await window.look(), await window.oldKeys()];
    });
    assert.deepEqual(after, [before, null]);
  },

  'what can not be used stays, without holding up the rest': async ({ open }) => {
    const page = await open();
    const { seen, left } = await evaluateAs(page, 'me', async () => {
      await window.seed('me', {
        extra: {
          'assistants:me': [null, { id: 'a' }, 'text'],
          'compare-votes:me': 'nothing',
          'user-settings:me': 7,
          'compare-runs:me': [{ id: 'x' }, window.run('r1', 1)],
          'chat-video:me:job-2': { not: 'a blob' },
        },
      });
      await window.move.moveOldRest('me');
      return { seen: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual([seen.assistants, seen.votes, seen.runs.length], [['a'], [], 1]);
    assert.ok(seen.videos[0] && !seen.videos[1] && seen.config);
    assert.deepEqual(left, [
      'assistants:me',
      'chat-video:me:job-2',
      'compare-runs:me',
      'compare-votes:me',
      'user-settings:me',
    ]);
  },

  'deleting everything clears what waits, of this account alone': async ({ open }) => {
    const page = await open();
    const { seen, left, rows } = await evaluateAs(page, 'user_1', async () => {
      await window.seed('user_1');
      await window.seed('user_12');
      await window.storage.clearLocalData();
      await window.move.moveOldRest('user_1');
      const counts = await Promise.all(window.db.db.tables.map((table) => table.count()));
      return { seen: await window.look(), left: await window.oldKeys(), rows: counts };
    });
    assert.ok(rows.every((count) => count === 0));
    assert.deepEqual([seen.config, seen.assistants, seen.sizes, seen.runs], [null, [], [], []]);
    assert.ok(left.length > 5 && left.every((key) => /:user_12(:|$)/.test(key)));
  },

  'what a tab of the version before saves later comes over the next time': async ({ open }) => {
    const [older, newer] = [await open(), await open()];
    await older.evaluate(async () => {
      await window.seed('me');
      void navigator.locks.request(
        'polychat-tab:me',
        { mode: 'shared' },
        () => new Promise(() => {})
      );
    });
    const first = await evaluateAs(newer, 'me', async () => {
      await window.move.moveOldRest('me');
      await window.storage.updateAssistants((list) => list.slice(1));
      await window.storage.setConfig({ language: 'mine' });
      return window.oldKeys();
    });
    // Kept for as long as that tab may save something in it.
    assert.deepEqual(first, []);
    await older.evaluate(async () => {
      await window.old.setItem('chat-video:me:job-3', window.clip(0, 'three'));
      await window.old.setItem('config:me', { language: 'old' });
    });
    await older.close();
    await newer.close();
    const page = await open();
    const { seen, left } = await evaluateAs(page, 'me', async () => {
      await window.move.moveOldRest('me');
      return { seen: await window.look(), left: await window.oldKeys() };
    });
    assert.deepEqual([seen.config.language, seen.assistants], ['mine', ['a']]);
    assert.equal(seen.sizes.length, 3);
    assert.equal(left, null);
  },

  'a tab of the version before is told of once, and only while there is one': async ({
    open,
    context,
  }) => {
    const notices = (page) =>
      page.evaluate(async () => {
        await new Promise((resolve) => setTimeout(resolve, 3600));
        return window.toast.getToasts().map(({ title }) => title);
      });
    const openAs = async (account) => {
      const page = await open();
      await evaluateAs(page, account, () => window.storage.getCompareVotes());
      return page;
    };
    // A new visitor has nothing old, and a second tab of this version is no old one.
    assert.deepEqual(await notices(await openAs('me')), []);
    await (await openAs('me')).evaluate(() => window.seed('other'));
    const [first, second] = [await openAs('other'), await openAs('other')];
    assert.deepEqual(await Promise.all([first, second].map(notices)), [[], []]);

    // As that version holds it. No account is opened here, which would mark it as this one.
    const older = await context.newPage();
    await older.goto(origin);
    await older.evaluate(() => {
      const wait = () => new Promise(() => {});
      void navigator.locks.request('polychat-tab:other', { mode: 'shared' }, wait);
    });
    await first.evaluate(() => window.seed('third'));
    const told = await openAs('third');
    const [text, ...more] = await notices(told);
    assert.match(text, /^PolyChat was updated\. Reload your other PolyChat tabs/);
    assert.deepEqual(more, []);
    await told.evaluate(() => window.toast.dismiss());
    await evaluateAs(told, 'me', () => window.storage.getCompareVotes());
    assert.deepEqual(await notices(told), []);

    const next = await openAs('third');
    assert.equal((await notices(next)).length, 1);
    await older.close();
    // WebKit takes a moment to let go of a closed tab's locks.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await next.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(await notices(next), []);
  },

  'the key vault is read and written where it is': async ({ open }) => {
    const [older, page] = [await open(), await open()];
    const made = await evaluateAs(older, 'me', async () => {
      const store = window.localforage.createInstance({
        name: 'polychat-secrets',
        storeName: 'byok_vault',
      });
      await store.setItem('other', { kept: true });
      const version = await window.versionOf('polychat-secrets');
      await window.vault.createVault('me', 'openai', 'sk-fake', { passphrase: 'a phrase' });
      return {
        kept: await store.getItem('other'),
        hasVault: Boolean((await store.getItem('byok-vault:me'))?.version),
        isSameVersion: (await window.versionOf('polychat-secrets')) === version,
      };
    });
    assert.deepEqual(made, { kept: { kept: true }, hasVault: true, isSameVersion: true });
    const openVault = async () => {
      const { vault } = window;
      vault.setActiveAccount('me');
      await vault.unlockWithPassphrase('me', 'a phrase');
      const key = vault.getProviderKey('me', 'openai');
      await vault.saveProviderKey('me', 'openai', `${key}!`);
      return key;
    };
    assert.equal(await evaluateAs(page, 'me', openVault), 'sk-fake');
    assert.equal(await evaluateAs(await open(), 'me', openVault), 'sk-fake!');
  },
};
if (process.env.LOCALFORAGE) {
  for (const [name, check] of Object.entries(moveChecks)) {
    checks[name] = ({ open, ...rest }) => check({ open: openers(open), ...rest });
  }
} else console.log('Moving old data is left out: LOCALFORAGE is not set');

let failures = 0;
const runBrowser = async (browser) => {
  for (const [name, check] of Object.entries(checks)) {
    try {
      if (name === inChromium && browser !== 'chromium') continue;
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
