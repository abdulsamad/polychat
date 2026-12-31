import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Plugin, ResolvedConfig } from 'vite';
import type { VitePWAOptions } from 'vite-plugin-pwa';

import { isOfflineAppOn } from './app/utils/offline-app.ts';

// Builds the service worker. Its rules are in docs/agents/offline.md.

/** The address the page is kept under. The app never opens it, so no visit is answered from it. */
const SAVED_PAGE = '/?saved-page';

interface KeptFile {
  url: string;
  revision: string | null;
}

/** Loaded on demand, but kept from the start too: offline, a slash and Ollama must work at once. */
const KEPT_EARLY = ['/components/Input/SlashMenu.tsx', '/utils/byok-providers.ts'];

const pageFiles = new Set<string>();
/** What the worker keeps from the start, the page last. */
const kept: { files: KeptFile[] } = { files: [] };

/**
 * Finds the code that every page loads at once. All pages, as React Router reloads when a page's code
 * is missing, which would go on without end while offline. The rest is kept once it has been used,
 * except `KEPT_EARLY`.
 */
export const findPageFiles = (): Plugin => ({
  name: 'polychat:find-page-files',
  // For `writeServiceWorker`, which runs in another copy of this file.
  api: kept,
  apply: 'build',
  generateBundle(_options, bundle) {
    if (this.environment.name !== 'client') return;

    const visit = (fileName: string) => {
      const chunk = bundle[fileName];
      if (chunk?.type !== 'chunk' || pageFiles.has(fileName)) return;
      pageFiles.add(fileName);
      chunk.imports.forEach(visit);
      chunk.viteMetadata?.importedCss.forEach((css) => pageFiles.add(css));
    };
    const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
    for (const { isEntry, fileName } of chunks) if (isEntry) visit(fileName);
    for (const module of KEPT_EARLY) {
      const chunk = chunks.find(({ moduleIds }) => moduleIds.some((id) => id.endsWith(module)));
      if (!chunk) this.error(`${module} is in no file, so it would not open offline`);
      visit(chunk.fileName);
    }
  },
});

// The functions below are copied into the worker as text, so they can use nothing from this file.
export const offlineOptions: Partial<VitePWAOptions> = {
  outDir: 'build/client',
  // The app registers it (utils/offline-app.ts). The plugin's own script reloads open tabs for an
  // update, which would cut replies off and end incognito chats.
  injectRegister: false,
  registerType: 'prompt',
  // The manifest is a prerendered route (app/routes/manifest.ts) built from the shared site constants.
  manifest: false,
  workbox: {
    inlineWorkboxRuntime: true,
    // The first visit's later files are kept too. A new version still waits for old tabs to close.
    clientsClaim: true,
    skipWaiting: false,
    // By default a visit to / is answered with the kept page, so a new version would show late.
    directoryIndex: null,
    navigateFallback: null,
    globPatterns: [
      'index.html',
      '144x144.png',
      'polychat-navbar.png',
      'feeling_blue.svg',
      'user.svg',
      'favicon.ico',
      'fonts/inter-v20/latin.woff2',
      'assets/*.{js,css}',
    ],
    manifestTransforms: [
      async (entries) => {
        const page = entries.find(({ url }) => url === 'index.html');
        const files = entries.filter(
          ({ url }) =>
            url !== 'index.html' &&
            (!url.startsWith('assets/') || pageFiles.has(url) || /^assets\/manifest-/.test(url))
        );
        // Last: they are stored in this order, so a download cut short has no page.
        const manifest = page ? [...files, { ...page, url: SAVED_PAGE }] : files;
        kept.files = manifest.map(({ url, revision }) => ({ url, revision }));
        return { manifest, warnings: [] };
      },
    ],
    runtimeCaching: [
      {
        // The network decides which version opens. The kept page is for when it can't be reached.
        urlPattern: ({ request, url, sameOrigin }) =>
          sameOrigin && request.mode === 'navigate' && !/\.[^/]+$/.test(url.pathname),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'polychat-pages',
          networkTimeoutSeconds: 3,
          plugins: [
            {
              // Keeps only which version is live, as nothing would keep this page's files with it.
              cacheWillUpdate: async ({ response }) => {
                const version = (await response.text()).match(/\/assets\/manifest-\w+\.js/)?.[0];
                if (version) {
                  const cache = await caches.open('polychat-pages');
                  await cache.put('/?live-version', new Response(version));
                }
                return null;
              },
              // The version last seen live, which a rollback makes an older one, or else the newest.
              // Also one whose worker still waits for old tabs to close. Never one that lacks files.
              cachedResponseWillBeUsed: async () => {
                const live = await (await caches.match('/?live-version'))?.text();
                const name = (await caches.keys()).find((key) => key.includes('-precache-'));
                if (!name) return undefined;
                const cache = await caches.open(name);
                let newest: Response | undefined;
                for (const key of [...(await cache.keys())].reverse()) {
                  if (!new URL(key.url).searchParams.has('saved-page')) continue;
                  const page = await cache.match(key);
                  const html = (await page?.clone().text()) ?? '';
                  // The page names what it starts with, and its route manifest every page's code. One
                  // missing there would have React Router reload without end.
                  const manifest = html.match(/\/assets\/manifest-\w+\.js/)?.[0];
                  const routes = manifest && (await caches.match(manifest, { ignoreVary: true }));
                  const named = html + ((routes && (await routes.text())) || '');
                  const files: string[] = named.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? [];
                  const found = await Promise.all(
                    files.map((file) => caches.match(file, { ignoreVary: true }))
                  );
                  if (!routes || found.includes(undefined)) continue;
                  if (live && files.includes(live)) return page;
                  newest ??= page;
                }
                return newest;
              },
            },
          ],
        },
      },
      {
        // Their names change with their content, so a kept one is never out of date.
        urlPattern: ({ url, sameOrigin }) =>
          sameOrigin && /^\/(?:assets|fonts)\//.test(url.pathname),
        handler: 'CacheFirst',
        options: {
          cacheName: 'polychat-files',
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 30 * 24 * 60 * 60,
            purgeOnQuotaError: true,
          },
          plugins: [
            {
              // A page in place of a missing file must not be kept as that file.
              cacheWillUpdate: async ({ response }) =>
                response.status === 200 &&
                !response.headers.get('Content-Type')?.startsWith('text/html')
                  ? response
                  : null,
              // Also those of a version whose worker still waits.
              cachedResponseWillBeUsed: async ({ cachedResponse, request }) =>
                cachedResponse ?? caches.match(request.url, { ignoreVary: true }),
            },
          ],
        },
      },
    ],
  },
};

/**
 * Runs in the worker, copied there as text. Gets what is missing of its version at each visit: Workbox
 * deletes the files of a version still downloading when another takes over meanwhile, and never looks
 * again.
 */
const keepWhole = (files: KeptFile[]) => {
  const names = new Set(files.map(({ url }) => `/${url}`));
  /** A deploy at the wrong moment can answer with the page of another version. */
  const isOwnPage = async (page: Response) =>
    ((await page.text()).match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? []).every((file) =>
      names.has(file)
    );
  const mend = async () => {
    const name = (await caches.keys()).find((key) => key.includes('-precache-'));
    if (!name) return;
    const cache = await caches.open(name);
    const stored = new Set((await cache.keys()).map(({ url }) => url));
    for (const { url, revision } of files) {
      // As Workbox names them.
      const key = new URL(url, location.href);
      if (revision) key.searchParams.set('__WB_REVISION__', revision);
      const isPage = url.startsWith('/?');
      if (stored.has(key.href)) {
        const page = isPage && (await cache.match(key.href));
        if (!page || (await isOwnPage(page))) continue;
      }
      const response = await fetch(url, { cache: revision ? 'reload' : 'default' });
      const isHtml = Boolean(response.headers.get('Content-Type')?.startsWith('text/html'));
      // Gone from the server, so this version stays as it is until the next one is here.
      if (!response.ok || isHtml !== isPage) return;
      if (isPage && !(await isOwnPage(response.clone()))) return;
      await cache.put(key.href, response);
    }
  };
  self.addEventListener('fetch', (event) => {
    const { request, waitUntil } = event as Event & {
      request: Request;
      waitUntil: (work: Promise<unknown>) => void;
    };
    // Offline, or no space left: the next visit tries again.
    if (request.mode === 'navigate')
      waitUntil.call(
        event,
        mend().catch(() => {})
      );
  });
};

/**
 * Takes the worker and what it kept out of a browser. Open tabs aren't reloaded, but from then on get
 * code they hadn't used from the server, which may no longer have it.
 */
const removal = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.registration.unregister();
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('workbox-') || name.startsWith('polychat-'))
          .map((name) => caches.delete(name))
      );
    })()
  );
});
`;

/** Writes /sw.js. React Router writes index.html after the client's build, so the plugin is too early. */
export const writeServiceWorker = async (viteConfig: ResolvedConfig) => {
  const file = join(viteConfig.root, 'build/client/sw.js');
  if (!isOfflineAppOn) {
    await writeFile(file, removal);
    return;
  }
  const getApi = (plugin: string) => viteConfig.plugins.find(({ name }) => name === plugin)?.api;
  await getApi('vite-plugin-pwa').generateSW();
  const { files }: typeof kept = getApi('polychat:find-page-files');
  const worker = await readFile(file, 'utf8');
  if (files.at(-1)?.url !== SAVED_PAGE || !worker.includes(SAVED_PAGE)) {
    throw new Error('The service worker lacks the page, so the app would not open offline');
  }
  // First, as a browser asks no other listener once Workbox has answered a visit.
  await writeFile(file, `(${keepWhole})(${JSON.stringify(files)});\n${worker}`);
};
