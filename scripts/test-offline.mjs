// Opens real builds in Chromium, Firefox and WebKit as a deploy would serve them: offline, on a slow
// connection, after a new version with an old tab open, and with the off switch. Playwright is not
// among this repo's dependencies, so point it at a copy with its browsers installed. Give it copies of
// apps/client/build/client: an older version, a newer one with other code, and one with
// `isOfflineAppOn` false:
//   PLAYWRIGHT=/path/to/playwright-core node scripts/test-offline.mjs <older> <newer> <off> [browser...]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT ?? 'playwright-core');
const [older, newer, off, ...named] = process.argv.slice(2);
const versions = { older: resolve(older), newer: resolve(newer), off: resolve(off) };
const browsers = named.length ? named : ['chromium', 'firefox', 'webkit'];

const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

/** The site: which version is deployed, and how the connection is. */
const site = {};
const resetSite = () =>
  Object.assign(site, {
    version: 'older',
    /** Deployed the moment a worker asks for the page to keep. */
    versionAtSavedPage: '',
    isDown: false,
    missing: '',
    pageDelay: 0,
    requests: [],
  });
resetSite();

const server = createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  if (site.isDown) return request.socket.destroy();
  site.requests.push(pathname);
  if (pathname === site.missing) return request.socket.destroy();
  if (searchParams.has('saved-page') && site.versionAtSavedPage) {
    site.version = site.versionAtSavedPage;
  }
  const root = versions[site.version];
  // Nothing may come from the browser's own cache, which would hide what the worker lacks.
  response.setHeader('Cache-Control', 'no-store');
  const isFile = extname(pathname) !== '';
  const file = isFile && (await readFile(join(root, pathname)).catch(() => null));
  if (file) {
    response.setHeader('Content-Type', types[extname(pathname)] ?? 'application/octet-stream');
    return response.end(file);
  }
  response.setHeader('Content-Type', 'text/html');
  if (pathname.startsWith('/assets/')) {
    response.statusCode = 404;
    return response.end('Not found');
  }
  const page = await readFile(join(root, 'index.html'));
  setTimeout(() => response.end(page), site.pageDelay);
});
await new Promise((done) => server.listen(0, 'localhost', done));
const origin = `http://localhost:${server.address().port}`;

/** What React Router calls the version. */
const getVersionName = async (version) =>
  (await readFile(join(versions[version], 'index.html'), 'utf8')).match(/manifest-(\w+)\.js/)[1];
const names = {
  older: await getVersionName('older'),
  newer: await getVersionName('newer'),
  off: await getVersionName('off'),
};
assert.notEqual(names.older, names.newer, 'The two versions are the same');
const getKeptFiles = async (version) =>
  [
    ...(await readFile(join(versions[version], 'sw.js'), 'utf8')).matchAll(
      /"?url"?:"(assets\/[^"]+)"/g
    ),
  ].map(([, url]) => `/${url}`);

/** Unlike Playwright's `waitForFunction`, waits for what an async function gives. */
const until = async (page, check, limit = 20_000) => {
  for (const end = Date.now() + limit; Date.now() < end;) {
    const result = await page.evaluate(check);
    if (result) return result;
    await page.waitForTimeout(100);
  }
  throw new Error(`Never came true: ${check}`);
};
const openedVersion = async (page) => {
  const opened = await until(page, () => window.__reactRouterManifest?.version);
  return Object.keys(names).find((version) => names[version] === opened);
};
const open = async (context, path = '/') => {
  const page = await context.newPage();
  page.loads = 0;
  page.on('domcontentloaded', () => (page.loads += 1));
  await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
  return page;
};
/** The page's own picture of the app (AppShell) has some of the same words, so that must be gone first. */
const showsApp = async (page, text = 'New chat') => {
  await page.locator('aside[inert]').waitFor({ state: 'detached', timeout: 15_000 });
  await page.getByText(text).first().waitFor({ state: 'attached', timeout: 15_000 });
};
const hasWorker = (page) =>
  until(page, async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return (
      registration?.active?.state === 'activated' && Boolean(navigator.serviceWorker.controller)
    );
  });
const hasWaitingWorker = (page) =>
  until(page, async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));

const getStored = (page) =>
  page.evaluate(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      if (!name.includes('-precache-')) continue;
      for (const { url } of await (await caches.open(name)).keys()) urls.push(url);
    }
    return urls;
  });

/** Leaves a chat of this account here, as if Clerk had last named it. Sign-in never loads in these builds. */
const useAccount = async (context, account) => {
  const page = await open(context);
  await hasWorker(page);
  await page.evaluate((id) => localStorage.setItem('last-account', id), account);
  await page.reload();
  // The app makes the database, and gives the account its examples.
  await showsApp(page, 'Examples');
  await page.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('polychat-db');
        request.onerror = reject;
        request.onsuccess = () => {
          const change = request.result.transaction(['chats', 'messages'], 'readwrite');
          const at = Date.now();
          const dated = { account: id, createdAt: at, updatedAt: at };
          const example = change.objectStore('chats').getAll();
          example.onsuccess = () => {
            const { settings } = example.result.find((row) => row.account === id).chat;
            change.objectStore('chats').put({
              ...dated,
              id: 'secret',
              listedAt: at,
              chat: {
                id: 'secret',
                settings,
                metadata: { name: 'Secret plan', nameSource: 'custom', timestamp: at, version: 5 },
              },
            });
          };
          change.objectStore('messages').put({
            ...dated,
            chatId: 'secret',
            id: 'one',
            order: 1,
            message: {
              id: 'one',
              role: 'user',
              type: 'text',
              content: 'The words of the plan',
              metadata: { timestamp: at },
            },
          });
          change.oncomplete = () => {
            request.result.close();
            resolve();
          };
          change.onerror = reject;
        };
      }),
    account
  );
  await page.close();
};

/** `window.startClerk(id)` puts a Clerk on the page that answers with this account once asked to load. */
const fakeClerk = () => {
  window.startClerk = (id) => {
    const listeners = new Set();
    const getResources = (userId) => {
      const user = userId && {
        id: userId,
        fullName: `Name ${userId}`,
        firstName: 'Name',
        imageUrl: '',
        emailAddresses: [{ emailAddress: `${userId}@example.com` }],
      };
      const session = userId && {
        id: `session_${userId}`,
        status: 'active',
        user,
        lastActiveToken: { jwt: { claims: { sub: userId } } },
        factorVerificationAge: null,
        getToken: async () => 'token',
      };
      return { client: {}, user, session, organization: null };
    };
    const clerk = {
      loaded: false,
      status: 'loading',
      async load() {
        clerk.set(id);
        clerk.loaded = true;
        clerk.status = 'ready';
      },
      set(userId) {
        const resources = getResources(userId);
        Object.assign(clerk, resources, {
          isSignedIn: Boolean(userId),
          __internal_lastEmittedResources: resources,
        });
        listeners.forEach((listener) => listener(resources));
      },
      addListener(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      on(_event, callback, options) {
        if (options?.notify) callback(clerk.status);
      },
      off() {},
      __internal_updateProps() {},
      async signOut() {
        clerk.set(null);
      },
    };
    window.__internal_ClerkUICtor = class {};
    window.Clerk = clerk;
  };
};

const checks = {
  'every page opens offline, once': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    site.isDown = true;
    for (const [path, text] of [
      ['/', 'New chat'],
      ['/a-chat-id?m=1', 'New chat'],
      ['/compare', 'New chat'],
      ['/privacy', 'What stays in your browser'],
      ['/terms', 'Terms'],
    ]) {
      const page = await open(context, path);
      await showsApp(page, text);
      await page.waitForTimeout(1500);
      assert.equal(page.loads, 1, `${path} loaded ${page.loads} times`);
      await page.close();
    }
  },

  'offline it says so, and reloads once when the connection is back': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    await showsApp(page, "You're offline.");
    await showsApp(page, "Chats show here once you're back online.");
    const broken = await page.evaluate(() =>
      [...document.images].filter(({ naturalWidth }) => !naturalWidth).map(({ src }) => src)
    );
    assert.deepEqual(broken, []);
    // A page change just as the connection comes back is not undone.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.goto(`${origin}/privacy`);
    await page.waitForTimeout(2000);
    assert.equal(new URL(page.url()).pathname, '/privacy');
    await page.goto(origin);
    await showsApp(page, "You're offline.");
    page.loads = 1;
    site.isDown = false;
    await context.setOffline(false);
    await page.waitForTimeout(3000);
    assert.equal(page.loads, 2);
    assert.equal(await page.getByText("You're offline.").count(), 0);
  },

  'back online, nothing else flashes, and a change of page keeps the reload': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    // Until Clerk has given up.
    await page.waitForTimeout(18_000);
    await page.evaluate(() => {
      window.hasFlashed = false;
      new MutationObserver(() => {
        window.hasFlashed ||= document.body.innerText.includes("can't connect");
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    site.isDown = false;
    await context.setOffline(false);
    await page.waitForTimeout(300);
    await page.getByRole('link', { name: 'Compare models' }).click();
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.hasFlashed), false);
    assert.equal(page.loads, 1);
    await page.waitForTimeout(2500);
    assert.equal(page.loads, 2);
    assert.equal(new URL(page.url()).pathname, '/compare');
  },

  'after a rollback, offline opens the older version': async (context) => {
    const old = await open(context);
    await hasWorker(old);
    site.version = 'newer';
    const page = await open(context);
    await hasWaitingWorker(page);
    await page.close();
    site.version = 'older';
    const back = await open(context);
    await back.waitForTimeout(2000);
    await back.close();
    site.isDown = true;
    const offline = await open(context);
    assert.equal(await openedVersion(offline), 'older');
  },

  'files that went missing come back at the next visit': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    const count = (await getStored(first)).length;
    await first.evaluate(async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const key of (await cache.keys()).filter((_, at) => at % 3 === 0)) {
          await cache.delete(key);
        }
      }
    });
    assert((await getStored(first)).length < count);
    await first.close();
    const visit = await open(context);
    await visit.waitForTimeout(3000);
    assert.equal((await getStored(visit)).length, count);
    await visit.close();
    site.isDown = true;
    const offline = await open(context, '/compare');
    await showsApp(offline);
    await offline.waitForTimeout(1500);
    assert.equal(offline.loads, 1);
  },

  "a version that lacks a page's code is not opened": async (context) => {
    const first = await open(context);
    await hasWorker(first);
    // Named only in the route manifest. React Router would reload for it without end.
    await first.evaluate(async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const key of await cache.keys()) {
          if (/\/messages-/.test(key.url)) await cache.delete(key);
        }
      }
    });
    await first.close();
    site.isDown = true;
    const page = await context.newPage();
    await assert.rejects(page.goto(origin));
  },

  'a page kept from another version is replaced at the next visit': async (context) => {
    site.versionAtSavedPage = 'newer';
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    // That deploy is taken back.
    site.versionAtSavedPage = '';
    site.version = 'older';
    const visit = await open(context);
    await visit.waitForTimeout(3000);
    await visit.close();
    site.isDown = true;
    const offline = await open(context);
    assert.equal(await openedVersion(offline), 'older');
  },

  'a page of another version than its files is not opened': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    // The newer version downloads, and another deploy lands just before its page.
    site.version = 'newer';
    site.versionAtSavedPage = 'off';
    const page = await open(context);
    await hasWaitingWorker(page);
    site.isDown = true;
    const offline = await open(context);
    await showsApp(offline);
    assert.equal(await openedVersion(offline), 'older');
  },

  "the last account's chats open offline, and what can't be sent stays": async (context) => {
    await useAccount(context, 'user_1');
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    await showsApp(page, 'Secret plan');
    await showsApp(page, "You're offline");
    assert.equal(await page.getByText('Sign in', { exact: true }).count(), 0);
    await page.getByText('Secret plan').first().click();
    await showsApp(page, 'The words of the plan');

    await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await page.locator('.composer-editor').click();
    await page.keyboard.type('Do not lose me');
    await page.keyboard.press('Enter');
    await showsApp(page, "Not sent. You're offline.");
    assert.equal(await page.locator('.composer-editor').innerText(), 'Do not lose me');
    assert.equal(page.loads, 1);
  },

  'the commands menu opens offline, though it was never used': async (context) => {
    await useAccount(context, 'user_1');
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    await showsApp(page, 'Secret plan');
    await page.locator('.composer-editor').click();
    await page.keyboard.type('/');
    await page.getByRole('option', { name: /model/i }).first().waitFor();
    assert.equal(await page.getByText("Commands couldn't be shown").count(), 0);
    await page.keyboard.type('new');
    await page.keyboard.press('Enter');
    await until(page, () => !document.querySelector('.composer-editor').innerText.trim());
    assert.equal(page.loads, 1);
  },

  "after signing out, that account's chats never open offline": async (context) => {
    await useAccount(context, 'user_1');
    const page = await open(context);
    await page.evaluate(() => localStorage.setItem('last-account', 'signed-out'));
    await page.close();
    site.isDown = true;
    await context.setOffline(true);
    const offline = await open(context);
    // The examples, as for anyone signed out.
    await showsApp(offline, 'Examples');
    assert.equal(await offline.getByText('Secret plan').count(), 0);
  },

  'once sign-in is back, the open chat and typed text stay': async (context) => {
    await context.addInitScript(fakeClerk);
    await useAccount(context, 'user_1');
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    await page.getByText('Secret plan').first().click();
    await showsApp(page, 'The words of the plan');
    await page.locator('.composer-editor').click();
    await page.keyboard.type('Do not lose me');
    // Until the real Clerk has given up.
    await page.waitForTimeout(16_500);
    await page.evaluate(() => window.startClerk('user_1'));
    const address = page.url();
    site.isDown = false;
    await context.setOffline(false);
    await showsApp(page, 'Name user_1');
    await page.waitForTimeout(2000);
    assert.equal(page.loads, 1);
    assert.equal(page.url(), address);
    assert.equal(await page.locator('.composer-editor').innerText(), 'Do not lose me');
    assert.equal(await page.getByText('The words of the plan').count(), 1);
    assert.equal(await page.getByText("can't be reached").count(), 0);
  },

  'an account that is left and comes back keeps its messages, in a chat and in Compare': async (
    context
  ) => {
    await context.addInitScript(fakeClerk);
    await useAccount(context, 'user_1');
    const countMessages = (page) =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const request = indexedDB.open('polychat-db');
            request.onerror = reject;
            request.onsuccess = () => {
              const rows = request.result.transaction('messages').objectStore('messages').getAll();
              rows.onerror = reject;
              rows.onsuccess = () => {
                request.result.close();
                resolve(rows.result.filter(({ account }) => account === 'user_1').length);
              };
            };
          })
      );
    for (const path of ['/secret', '/compare']) {
      const page = await context.newPage();
      await page.addInitScript(() => window.startClerk('user_1'));
      await page.goto(`${origin}${path}`);
      await showsApp(page, 'Secret plan');
      await page.waitForTimeout(1500);
      const before = await countMessages(page);
      assert(before > 1, `${path} has no messages to lose`);
      // A tab being hidden saves at once, here also before the chats are loaded.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          document.dispatchEvent(new Event('visibilitychange'));
          port2.postMessage(null);
        };
        port2.postMessage(null);
      });
      for (const account of ['user_2', 'user_1', null, 'user_1']) {
        await page.evaluate((id) => window.Clerk.set(id), account);
        await page.waitForTimeout(1500);
        assert.equal(await countMessages(page), before, `${path}, with ${account} open`);
      }
      await page.close();
    }
    const page = await context.newPage();
    await page.addInitScript(() => window.startClerk('user_1'));
    await page.goto(`${origin}/secret`);
    await showsApp(page, 'The words of the plan');
  },

  'Log out closes the chats, also in a tab that has no sign-in, and offline': async (context) => {
    await context.addInitScript(fakeClerk);
    await useAccount(context, 'user_1');
    // Clerk never loads in this one.
    const standIn = await open(context);
    await showsApp(standIn, 'Secret plan');
    const page = await context.newPage();
    await page.addInitScript(() => window.startClerk('user_1'));
    await page.goto(origin);
    await page.getByText('Name user_1').first().click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Log out' }).click();
    await until(page, () => localStorage.getItem('last-account') === 'signed-out');
    await until(standIn, () => !document.body.innerText.includes('Secret plan'));
    site.isDown = true;
    await context.setOffline(true);
    const offline = await open(context);
    await showsApp(offline, 'Examples');
    assert.equal(await offline.getByText('Secret plan').count(), 0);
  },

  'offline, Retry in Compare keeps the answer that is there': async (context) => {
    await context.addInitScript(fakeClerk);
    await useAccount(context, 'user_1');
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.startClerk('user_1');
      window.calls = 0;
      const realFetch = window.fetch;
      window.fetch = async (input, init) => {
        if (!String(input?.url ?? input).endsWith('/chat')) return realFetch(input, init);
        window.calls += 1;
        const parts =
          window.calls % 2
            ? [
                { type: 'text', text: 'A whole answer' },
                { type: 'metadata', metadata: { finishReason: 'stop', usage: {} } },
              ]
            : [
                { type: 'text', text: 'Half an answer worth keeping' },
                { type: 'error', error: 'The provider stopped.' },
              ];
        return new Response(parts.map((part) => `${JSON.stringify(part)}\n`).join(''));
      };
    });
    await page.goto(`${origin}/compare`);
    const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
    await prompt.fill('Compare this');
    await prompt.press('Enter');
    await showsApp(page, 'Half an answer worth keeping');
    await page.waitForTimeout(1500);
    const calls = await page.evaluate(() => window.calls);
    site.isDown = true;
    await context.setOffline(true);
    await page
      .getByRole('button', { name: /^Retry/ })
      .first()
      .click();
    await showsApp(page, "Not sent. You're offline.");
    assert.equal(await page.getByText('Half an answer worth keeping').count(), 1);
    assert.equal(await page.evaluate(() => window.calls), calls);
  },

  "an example's picture says it is only away, and comes back": async (context) => {
    await useAccount(context, 'user_1');
    site.isDown = true;
    await context.setOffline(true);
    const page = await open(context);
    await page.getByText('Examples', { exact: true }).first().click();
    await page.getByText('Make a poster').first().click();
    await showsApp(page, "This picture will show when you're back online.");
    site.isDown = false;
    await context.setOffline(false);
    await until(page, () =>
      [...document.images].some(
        ({ src, naturalWidth }) => src.includes('/demo/') && naturalWidth > 0
      )
    );
    assert.equal(await page.getByText('This picture will show').count(), 0);
  },

  'online, the newest version opens at once': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    site.version = 'newer';
    await first.reload();
    assert.equal(await openedVersion(first), 'newer');
    await showsApp(first);
  },

  'a later visit downloads the page and no code': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    // What the app loads after its page, such as its sounds, is kept from here on.
    const second = await open(context);
    await showsApp(second);
    await second.waitForTimeout(3000);
    await second.close();
    site.requests = [];
    const page = await open(context);
    await showsApp(page);
    await page.waitForTimeout(1500);
    assert.deepEqual(
      site.requests.filter((path) => path.startsWith('/assets/')),
      []
    );
    assert(site.requests.includes('/'));
  },

  'an old tab stays as it is after a deploy, and offline opens the new version': async (
    context
  ) => {
    const old = await open(context);
    await hasWorker(old);
    await showsApp(old);
    await old.evaluate(() => (window.isUntouched = true));
    site.version = 'newer';
    const page = await open(context);
    await hasWaitingWorker(page);
    await page.waitForTimeout(1000);
    assert.equal(await old.evaluate(() => window.isUntouched), true);
    assert.equal(await openedVersion(old), 'older');
    // It opens a page it hadn't used, whose code the server no longer has.
    await old.getByRole('link', { name: 'Compare models' }).click();
    await old.waitForURL('**/compare');
    assert.equal(await old.evaluate(() => window.isUntouched), true);

    site.isDown = true;
    const offline = await open(context);
    await showsApp(offline);
    assert.equal(await openedVersion(offline), 'newer');
  },

  'once old tabs close, their files go': async (context) => {
    const old = await open(context);
    await hasWorker(old);
    site.version = 'newer';
    await old.reload();
    await hasWaitingWorker(old);
    await old.goto('about:blank');
    await old.waitForTimeout(1500);
    const page = await open(context);
    await until(page, async () => !(await navigator.serviceWorker.getRegistration())?.waiting);
    const kept = await page.evaluate(async () => {
      const urls = [];
      for (const name of await caches.keys()) {
        for (const { url } of await (await caches.open(name)).keys()) urls.push(url);
      }
      return urls;
    });
    assert(kept.some((url) => url.includes(names.newer)));
    assert(!kept.some((url) => url.includes(names.older)));
    assert.equal(kept.filter((url) => url.includes('saved-page')).length, 1);
  },

  'a page that takes too long gives the kept one': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    site.pageDelay = 20_000;
    const start = Date.now();
    const page = await open(context);
    await showsApp(page);
    assert(Date.now() - start < 12_000);
  },

  'half a download is never opened': async (context) => {
    const first = await open(context);
    await hasWorker(first);
    await first.close();
    site.version = 'newer';
    site.missing = `/assets/manifest-${names.newer}.js`;
    const page = await open(context);
    await page.waitForTimeout(4000);
    // The download did begin, and ended without the page.
    const older = new Set(await getKeptFiles('older'));
    const added = (await getKeptFiles('newer')).filter((file) => !older.has(file));
    const stored = await getStored(page);
    assert(added.some((file) => stored.includes(`${origin}${file}`)));
    assert.equal(stored.filter((url) => url.includes('saved-page')).length, 1);
    await page.close();
    site.isDown = true;
    const offline = await open(context);
    await showsApp(offline);
    assert.equal(await openedVersion(offline), 'older');
  },

  'the off switch takes it out, and reloads nothing': async (context) => {
    const page = await open(context);
    await hasWorker(page);
    site.version = 'off';
    await page.evaluate(() => (window.isUntouched = true));
    const other = await open(context);
    await until(
      other,
      async () =>
        !(await navigator.serviceWorker.getRegistration()) && !(await caches.keys()).length
    );
    assert.equal(await page.evaluate(() => window.isUntouched), true);
    await page.close();
    await other.reload();
    await showsApp(other);
    await other.waitForTimeout(1000);
    assert.equal(
      await other.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
      0
    );
  },
};

let failures = 0;
for (const name of browsers) {
  const browser = await playwright[name].launch();
  for (const [title, check] of Object.entries(checks)) {
    resetSite();
    const context = await browser.newContext();
    context.setDefaultTimeout(20_000);
    // No `context.route` here: with it, Playwright's requests go past the worker.
    try {
      await check(context);
      console.log(`ok   ${name}: ${title}`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL ${name}: ${title}\n     ${error.message}`);
    }
    await context.close();
  }
  await browser.close();
}
server.closeAllConnections();
server.close();
process.exitCode = failures ? 1 : 0;
