# Opening without a connection

Part of the [agent guide](../../AGENTS.md). Paths are relative to `apps/client` or the repository root unless the rule says otherwise.

A service worker keeps the app's own files, so the app opens offline and later visits download little. `offline-build.ts` builds `/sw.js` with `vite-plugin-pwa` (Workbox), and `app/utils/offline-app.ts` registers it, in production only. It never touches chats, sign-in or `/api`. The chats open too (see the end). Where they can't, `components/WorkspaceLoading.tsx` and the chat list say so (`hooks/useConnectionProblem.ts`). The list can't tell whether there are any chats, as it doesn't know the account yet, so its words must suit both. Clerk never tries again by itself, so that screen reloads the page once the connection is back, which is safe only because no chat is open yet.

- Nobody may ever need to clear site data to get a new version. The network decides which version opens: the kept page is only for when it fails, or takes over 3 seconds. Never answer a visit from the kept page first. Workbox does that by default for `/` (`directoryIndex`), so the page is kept as `/?saved-page`.
- An update never reloads a tab, which would cut replies off and end incognito chats, and never takes the files of an open tab. So no `skipWaiting`, and none of the plugin's own registration. The new worker takes over once all tabs have closed. Until then the old one gives the newest page and files kept, by looking in every cache.
- A kept page opens only with all the files that it and its route manifest name, which is the code of every page, and the version last seen live comes first, or a rollback would leave the withdrawn one to open offline. The page is stored after its files: keep it last in `manifestTransforms`. Versions share one cache, and one that takes over deletes what isn't its own, also of a version still downloading, so `keepWhole` gets what is missing at each visit.
- A picture from `public` that the app's own screens show goes in `globPatterns`, or it is broken offline.
- The code of every page is kept from the start, not only that of the chats: when a page's code is missing React Router reloads, without end while offline. Code loaded on demand (Mermaid, pdf.js, Python's runner) is kept once it has been used, except what `KEPT_EARLY` in `offline-build.ts` names, such as the commands menu and the providers' libraries (Ollama works offline). Every visitor downloads those, so add only what must work offline though it was never used. Python itself is kept by the app, below.
- Only files whose name changes with their content may be answered from the cache (`/assets`, `/fonts`). A new font version gets a new folder.
- `/sw.js` must stay `no-cache` in `public/_headers`.
- The off switch is `isOfflineAppOn` in `app/utils/offline-app.ts`. With `false`, the next deploy's `/sw.js` takes the worker and its files out of every browser on its next visit. That reloads nothing, but an open tab then gets code it hadn't used from the server, as without a worker, and React Router reloads when it is gone. Never just delete `/sw.js`: the page served in its place is refused, and the old worker stays.
- The functions in `offlineOptions` are copied into the worker as text, so they can't use anything from their file.
- React Router writes `index.html` after the plugin has run, so `buildEnd` in `react-router.config.ts` builds the worker again, and fails the build when the page isn't in it.

## Installing the app

- The browser's install dialog is built from `routes/manifest.ts`: `POLYCHAT_INSTALL_DESCRIPTION` (Chrome cuts it after 300 characters) and the pictures of `utils/install-screenshots.ts` in `public/install`. They are the example chats in the real app, at 390x844 (3x) and 1280x800 (2x). Take them again when those screens change much. All pictures of one form have the same size, or Chrome leaves some out. Keep them out of `globPatterns`. Chrome on Android downloads the phone's on an ordinary visit, before it offers to install, so keep those files small.
- The app's own button (Settings > General and the command palette, `hooks/useInstallApp.ts`) shows only while the browser offers to install, which Safari and Firefox never do. `watchInstallOffer` has to run before the first render, or the offer is missed. An offer opens one dialog, so the button goes once it was used, until the browser makes another. On Android a second open tab isn't told of an install, so its button stays until a reload.
- Run `pnpm test install` after changing any of it.

## The first download

- `early-files.ts` names the chat page's code in `index.html` at the end of a build, so it downloads at once, not one import after another. It must stay after the stylesheet: earlier, those files hold up the first paint. It reads React Router's own manifest file, and fails the build when that has changed.
- The providers' libraries (`utils/byok-providers.ts`, a fifth of the code) load once the page is idle, through `utils/provider-code.ts`. Anything the first screen needs goes in a file of its own, as `model-provider.ts`, `search-refusals.ts`, `firecrawl-account.ts` and `byok-video.ts` do: one plain import of `byok-providers.ts` or of `ai` brings them all back. Import only types from it.
- A request waits for that code (`waitForProviderCode`) before its time starts and before it reads the memories. It tries twice there, as the first load may be one that was already failing. If the code still can't load, nothing is sent and `ProviderCodeError` says so. Run `pnpm test provider-code useHandleChatResponse useCompareRun` after changing it.
- To measure, serve a build over HTTP/2 with a slow connection. Over HTTP/1.1 the number of files hides everything else.

## Large files the site hosts

`utils/hosted-files.ts` downloads large files once something needs them, checks each against its size and SHA-256, and keeps it in Cache Storage. Python's (`utils/python/runner.ts`) and the voice models (`utils/speech-to-text/tinyasr/packs.ts`) use it. For another kind, name its cache in `storedCaches` (`utils/storage-keys.ts`) and call `createHostedFiles` with its address, its list of files and, if the defaults don't fit, its share of the space, how long unused files stay, and when a download counts as stalled.

- Files may come from another site, as the voice models do. Pin the version, and name a second place with `getMirrorUrl`: it is asked once the first fails or stalls. When its copy has the same content but other bytes, list its own size and hash as `mirror`.
- A file a person has to agree to first is read with `onlyKept`, which never downloads.
- Files are kept under their hash, not their address, so a new version downloads only those that changed. A kept file is checked each time, like a download.
- Chats come first. A write in `utils/db.ts` that finds no room deletes all these files and runs once more (`withRoom`). Delete their entries, not only the cache: Chromium keeps a deleted cache's space for up to half a minute while a page has it open. Nothing is kept past half of the browser's space either, but don't rely on that, as Chromium's `estimate` names more space than there is. So put every new write that adds data in it, and let its callbacks run twice. The second run may come after a newer write, so one that replaces a whole value also goes through the save queue (`enqueuePersistence`).
- Nothing may wait for Cache Storage without end: Python waits in line behind it.
- Progress is only that of a real download, and of what is missing: with everything kept, nothing may say "Downloading".
- Files that the app no longer lists go when that kind is next used, but only a day after they were kept, as a tab still open with another version would delete the new one's.

Run `utils/hosted-files.test.ts` after changing it.

## The chats, before sign-in has loaded and while it can't

Clerk's code comes from its own server, so it takes a while to say who is here, and offline it can't. `useAccountKeeper` (`hooks/useAccount.ts`) notes the account each time Clerk does. That one stands in from the first render until Clerk answers (`startEarlyAccount` in `utils/offline-account.ts`), and stays when Clerk can't load.

- At the start an account opens only when Clerk's own cookie doesn't say otherwise, or someone back from signing in would first see the app signed out. On a development instance (`pk_test`, as in the previews) they still do: there Clerk's code writes the cookie, only once it has loaded. That cookie may belong to another site under the same domain, so it may only delay an account, never name one.
- `MARK_SIGNED_OUT` makes the same decision in `index.html`, before any code has run, so the page shows signed out from the start. Change both together: `offline-account.test.ts` holds one against the other.
- While Clerk is still loading (`isSignInPending`), what needs it waits: a free model's request for its token, a press on Sign in. A wait must end at Stop, say that it is one, and stay out of a reply's time. The press is dropped once the person moves on (`useSignInPressEnd`), or it would take them off the page they are on. Once it has answered, a token goes out only if it names the account that asked. What must never land in the wrong account, such as a key from OpenRouter's sign-in, waits for Clerk itself (`useIsSignInPending`).

- Ask `useUser` and `useAuth` from `hooks/useAccount`, never from Clerk: a place that asks Clerk itself would treat the person as signed out while offline, and open or write to the wrong account. A stand-in has only an id: no name, email or picture.
- After signing out in this browser, that account's chats must never open offline, nor stay open in another tab where it stands in. Signed out on another device, the browser learns it only once Clerk loads here. Log out forgets the account before it leaves the page, and Clerk saying that nobody is signed in does too. With no account known, the app opens signed out at once when online, as a browser that kept no account kept no chats. Offline none stands in: a page of examples would look like lost chats.
- The stand-in only opens what this browser keeps. It has no token, so free models are refused, and offline every provider but Ollama is too. The browser's own word for being offline can be wrong, so `utils/connection.ts` checks it for as long as the browser says so: ask `isOffline` there, not `navigator.onLine`. `getRequestProblem` is asked before anything changes, so a refused prompt stays in the composer and a refused regeneration keeps its answer. A new way of sending must ask it too.
- Send people to sign-in through `useSignIn`. Clerk keeps a call made before it has loaded, and would leave the page once it has.
- When the connection is back Clerk is asked to load again, without reloading the page: replies, incognito chats and typed text stay. It uses `getEntryChunks`, which isn't part of Clerk's documented API, so check it when updating `@clerk/react-router`. If it is gone, the notice's button does nothing and a reload is needed. An attempt that never ends turns the button into Reload.

Run `pnpm test useAccount offline-account` and `scripts/test-offline.mjs` (see its header) after changing any of this. It needs three builds.
