# Opening without a connection

Part of the [agent guide](../../AGENTS.md). Paths are relative to `apps/client` or the repository root unless the rule says otherwise.

A service worker keeps the app's own files, so the app opens offline and later visits download little. `offline-build.ts` builds `/sw.js` with `vite-plugin-pwa` (Workbox), and `app/utils/offline-app.ts` registers it, in production only. It never touches chats, sign-in or `/api`. Without a connection the chats themselves still wait for Clerk, and `components/WorkspaceLoading.tsx` and the chat list say so (`hooks/useConnectionProblem.ts`). The list can't tell whether there are any chats, as it doesn't know the account yet, so its words must suit both. Clerk never tries again by itself, so that screen reloads the page once the connection is back, which is safe only because no chat is open yet.

- Nobody may ever need to clear site data to get a new version. The network decides which version opens: the kept page is only for when it fails, or takes over 3 seconds. Never answer a visit from the kept page first. Workbox does that by default for `/` (`directoryIndex`), so the page is kept as `/?saved-page`.
- An update never reloads a tab, which would cut replies off and end incognito chats, and never takes the files of an open tab. So no `skipWaiting`, and none of the plugin's own registration. The new worker takes over once all tabs have closed. Until then the old one gives the newest page and files kept, by looking in every cache.
- A kept page opens only with all the files that it and its route manifest name, which is the code of every page, and the version last seen live comes first, or a rollback would leave the withdrawn one to open offline. The page is stored after its files: keep it last in `manifestTransforms`. Versions share one cache, and one that takes over deletes what isn't its own, also of a version still downloading, so `keepWhole` gets what is missing at each visit.
- A picture from `public` that the app's own screens show goes in `globPatterns`, or it is broken offline.
- The code of every page is kept from the start, not only that of the chats: when a page's code is missing React Router reloads, without end while offline. Code loaded on demand (Mermaid, pdf.js, Python's runner) is kept once it has been used. Python itself isn't: it is 21 MB.
- Only files whose name changes with their content may be answered from the cache (`/assets`, `/fonts`). A new font version gets a new folder.
- `/sw.js` must stay `no-cache` in `public/_headers`.
- The off switch is `isOfflineAppOn` in `app/utils/offline-app.ts`. With `false`, the next deploy's `/sw.js` takes the worker and its files out of every browser on its next visit. That reloads nothing, but an open tab then gets code it hadn't used from the server, as without a worker, and React Router reloads when it is gone. Never just delete `/sw.js`: the page served in its place is refused, and the old worker stays.
- The functions in `offlineOptions` are copied into the worker as text, so they can't use anything from their file.
- React Router writes `index.html` after the plugin has run, so `buildEnd` in `react-router.config.ts` builds the worker again, and fails the build when the page isn't in it.

Run `scripts/test-offline.mjs` (see its header) after changing any of this. It needs three builds.
