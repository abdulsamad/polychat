# PolyChat contributor and agent guide

## Project overview

PolyChat is a pnpm/Turborepo monorepo for a local-first AI chat app.

- `apps/client` is a React 19 + React Router 8 SPA. It uses Jotai for state, TipTap for input, shadcn/Radix UI components, Clerk for auth, and localForage/IndexedDB for thread persistence.
- `apps/serverless` is a Hono API bundled for AWS Lambda with esbuild. It authenticates Clerk JWTs and exposes `/chat`, `/image`, and `/video` endpoints.
- `packages/utils` is the shared package for model metadata, AI SDK-derived model types, languages, variations, and assistant configuration.
- `packages/utils` is marked `"sideEffects": false` so bundlers drop the modules a page does not use (chat would otherwise load all of Movie Maker's code). Keep its modules free of work that must run on import.
- Movie Maker (`/movie`, routes `movie*.tsx`, `components/Movie`, `packages/utils/src/movie`) is a Labs page with no sidebar link. Renders run in the browser on the person's own OpenRouter key; the sample media in `apps/client/public/movie-samples` is made with `scripts/movie-sample.sh`, and `scripts/test-movie.sh` runs its tests.
- `pnpm-lock.yaml` is the workspace lockfile. Use the globally installed pnpm 11 store and Node.js 22.12+; do not create or configure a workspace-local pnpm store.

## Before changing code

- Read the relevant route, component/hook, store atom, and shared utility together. Client behavior often crosses those boundaries.
- Check `git status --short` first. Preserve existing staged, unstaged, and unrelated changes.
- Do not edit generated folders such as `apps/client/.react-router`, `build`, `dist`, `.turbo`, or `node_modules`.
- Treat `graphify-out/` as generated local context. It is ignored by Git and must not be staged or committed.
- Do not commit secrets, `.env` files, AWS templates generated from `template.example.yaml`, or local credentials.

## Graphify

- When `graphify-out/graph.json` exists, use `graphify query`, `graphify path`, or `graphify explain` before broad source searches for codebase questions.
- Use `graphify-out/wiki/index.md` for broad navigation when it exists. Read `GRAPH_REPORT.md` only for architecture-wide review or when a scoped command does not provide enough context.
- Run `graphify update .` after modifying code. Keep the generated `graphify-out/` directory local and out of commits.

## Common commands

Run from the repository root:

```bash
pnpm install
pnpm dev                    # client and serverless development tasks
pnpm client:dev             # client only, port 3000
pnpm serverless:dev         # local API
pnpm client:build
pnpm serverless:build
pnpm build
pnpm format
```

TypeScript is pinned to the current v7 line in the client, serverless app, and shared utils package. Keep those compiler versions aligned.

Typecheck each project explicitly:

```bash
pnpm --filter client run typecheck
apps/serverless/node_modules/.bin/tsc -p apps/serverless/tsconfig.json --noEmit
packages/utils/node_modules/.bin/tsc -p packages/utils/tsconfig.json --noEmit
```

The client `typecheck` script runs React Router type generation before TypeScript. TypeScript 7 removed `baseUrl`, so keep path substitutions explicitly relative (`./app/*`, `./.react-router/*`) and do not reintroduce `baseUrl`.

There is no reliable test suite configured in the individual packages currently. For code changes, run the relevant typecheck and build command, then run `git diff --check`.

## Client architecture and rules

- Routes are defined in `apps/client/app/routes.ts`; the main route is `routes/home.tsx` under `layouts/home.tsx`. The static `/compare` route (`routes/compare.tsx`) must stay registered before `/:threadId?`.
- Compare mode runs its streams in `hooks/useCompareRun.ts`, independent of the chat queue (`ChatQueueProvider`, `activeChatJobAtom`) and of threads. Do not route compare requests through the chat queue or write them to `threadMessagesAtom`; only votes, run history, and prompt suites are persisted, through `lforage.ts` (`compare-votes`, `compare-runs`, `compare-suites`). Compare text requests send `maxRetries: 0` so a failed column fails fast and offers Retry instead of hiding an SDK retry. Keep the Stop and Send buttons in the compare and chat composers keyed apart so a Stop click cannot submit the form.
- Compare pickers list the same models as the chat picker (text, image, and video). A run has one output type, taken from its first slot; slots of another type are flagged and block Send.
- Each compare pane is one column: its model can be swapped inside the pane (`components/Compare/ComparePane` with a custom `ModelCombobox` trigger), it streams there, and it is voted on there. The composer's models button (`components/Compare/CompareModelsPicker`, built on `ModelMultiPicker`) is the one place to pick the lineup: ticking a model adds its pane, unticking removes every pane of that model, and `getModelToggleBlocker` refuses toggles that break the column limits. The button stays pressable while disabled so it can say why, and it names no models while an unvoted blind run is shown. `utils/compare-slots.ts` owns the slot rules (limits, per-slot problems, the next model, toggle blockers) and `buildPanes`, which places a shown run's columns on the panes they ran from through the column's stored `slotId` (older saved runs fall back to their configuration). Result panes are keyed by column id so a blind shuffle never moves a node. A run allows up to `MAX_COMPARE_MODELS` (8) columns, at most `MAX_SHARED_COMPARE_MODELS` (4) of them on the shared keys; `useCompareRun.start` enforces both, because the API has no per-run limit. Image and video columns reuse `getGeneratedImage`/`getGeneratedVideo` and the `Message/Image` and `Message/Video` components; `Video` persists its status changes through its `onChange` prop, never through thread atoms directly. Only the newest `MAX_COMPARE_MEDIA_RUNS` media runs keep their media in `compare-runs`; older runs keep their record with `isMediaPruned`.
- `components/Compare/CompareMediaViewer` is the full screen review and vote surface for image and video runs. It is one set of slides under two CSS layouts, so switching never remounts media. Videos play the blob URL created by the column's inline `Video` (reported through `onPlaybackUrlChange`) so nothing downloads twice; retry, resume and BYOK actions stay on the column card. While a blind run is unvoted it must show only the display label: no provider, served model, revised prompt or metrics.
- Suite results are derived, never stored: `utils/compare-suite-report.ts` builds them from the saved `compare-runs` of one `suiteRunId`. The route opens `components/Compare/SuiteReport` in `SuiteReportPanel`, a sheet covering the compare page below the navbar (the page underneath is `inert`), when a suite finishes or History's "View results" is used, and History groups each suite execution into one card. Per-model numbers stay hidden while any blind run in the suite is unvoted. Recharts (via the shadcn `ui/chart.tsx`) is lazy-loaded inside the report only.
- Use `@/*` imports for client application code and `utils` for shared package exports. Keep generated React Router types under `.react-router/types`. Client aliases are defined with relative `paths` entries because TypeScript 7 no longer supports `baseUrl`.
- Jotai atoms live in `apps/client/app/store/index.tsx`. `threadAtom` and `messagesAtom` represent the active conversation.
- Threads and messages are persisted through `apps/client/app/utils/lforage.ts`. Keep thread IDs stable and keep the route `/:threadId` synchronized with the active thread.
- When changing sidebar navigation, avoid nesting interactive elements. `SidebarMenuButton asChild` should wrap a `NavLink` rather than placing an anchor inside a button.
- Chat search in `components/AppSidebar/ThreadsList.tsx` is built but hidden (`SHOW_SEARCH`). The list subscribes to `threadMessagesAtom` only while a query is set, because that atom changes on every streamed token.
- New/default threads must use a valid `enabledModelsType` model from `utils`; never use an empty string as a model value.
- Keep message unions (`ITextMessage`/`IImageMessage`) and metadata consistent when adding or updating messages.
- Client API calls use `VITE_API_ENDPOINT` and Clerk bearer tokens. Do not expose server-side provider keys in client code.
- Respect the existing responsive/mobile sidebar behavior and close the mobile sidebar after navigation.
- Keep the application shell based on `h-dvh` with `min-h-0` and `min-w-0` through nested flex layouts. Avoid `100vw` and hard-coded viewport height calculations that can cause mobile overflow.
- Keep one visible TipTap editor instance. Synchronize external content only when it differs from the editor, and route non-editor prompt submissions through `useSubmitMessage` instead of clearing and reinserting editor content.
- Forks (`utils/thread-forks.ts`, `hooks/useThreadForks.ts`) copy a chat up to a finished text reply into a new chat, keeping message ids so a reply can find the other chats that branch at it. `metadata.fork` records `rootId`, `parentId`, `sourceId` (the chat it was copied from), `messageId` and `depth`; lineage stops at `MAX_FORK_DEPTH` (3), and forking a chat at that depth makes a sibling (`parentId` is the source's parent), while the breadcrumb and links follow `sourceId`. Every chat, a fork included, takes its name from its first prompt (`getNameFromPrompt`, in `useSubmitMessage`; a fork's first prompt is the one after its copies, and until then it is "Fork N of <root>"). `nameSource` is `'prompt'` once named so and `'custom'` once renamed by hand, and neither is ever replaced; cancelling the queued prompt that named a chat gives the old name back. The sidebar groups every fork under its root, and the example chats sit in a collapsed "Examples" group below the person's chats until they delete them. A fork left without anything sent in it is removed when another chat opens (in the route loader), unless it was renamed or pinned, the chat it was copied from is gone, or it has a fork of its own that stays. Incognito chats live only in `incognitoThreadsAtom`: `threadSaveEffect` and `messageSaveEffect` keep them out of storage, so never write them through another path, and remove an incognito chat's messages before its record (once the record is gone its id is no longer filtered). A fork of an incognito chat is incognito, "Save chat" clears the flag to save one, the header switch (`components/Nav/IncognitoToggle`, `setIncognito`) turns a chat incognito and back until something is sent in it (`isUntouchedChat`: empty, or a fork holding only its copies), and leaving the page while an incognito chat has messages asks first (`useIncognitoLeaveWarning`, which also keeps those chat ids in sessionStorage so the reload notice can name them).
- A chat is kept from its first message: `threadSaveEffect` writes a chat to storage, or an incognito chat to `incognitoThreadsAtom`, only once it has messages (a saved chat stays saved), and the message save leaves out empty lists. Until then the open chat is its only copy: the route resolves it from `threadAtom`, `newChatSessionEffect` keeps its record (settings only) in sessionStorage so a reload in the tab restores it (`utils/new-chat-session.ts`), and the loader reuses the open empty chat instead of making another. An empty chat being left goes to `leftEmptyChatsAtom` (memory only), so Back finds it as it was, incognito included. Cancelling a queued first prompt removes the chat it saved, unless the chat was named or pinned, is a fork or has forks. The loader also removes stored chats with a default name and no messages, left over from before this rule.
- Edit and regenerate resend through `useSubmitMessage.resendFrom`, which removes the edited message and everything after it only once the new request is accepted. Regenerate is offered only when the last message is a reply, and the hook refuses otherwise, so a prompt sent after the latest reply is never dropped.
- The chat queue (`queuedChatJobsAtom`, run by `ChatQueueProvider`) holds any number of prompts per chat: a prompt sent while the chat's reply streams waits behind it, and the composer shows Send beside Stop. A job's history is taken from the chat when it starts (`dequeueNextChatJobAtom`), so a follow-up is sent with the reply it waited for. A stopped or failed reply pauses the chat's queue (`pausedChatQueuesAtom`) while other chats go on; Send now on the next waiting prompt, or sending another prompt, resumes it. Retrying the failed prompt of a paused chat sends it in place, ahead of the waiting ones (`enqueueChatJobAtom` with `ahead`). A job leaving the queue clears its chat's earlier error. Waiting prompts are cancelled by job id from their own message (or by deleting it), which puts the text back in the composer; cancelling a chat's first prompt passes naming and the empty-chat removal on to the next one waiting. Waiting prompts are kept in the tab's sessionStorage (`utils/queued-prompts-session.ts`, `queuedPromptsSessionEffect`, never for incognito chats, without their history) and the route loader brings them back on hold (`restoreChatQueueAtom`, pause reason `'reloaded'`): nothing restored is sent unasked. The loader runs on every chat switch, so it restores once per page (`chatQueueRestoredAtom`), and the queue is not saved until then, or the saved copy would be wiped. The save effect is mounted in `ChatQueueProvider`, since the queue runs on every page. A duplicated tab copies sessionStorage, so each tab holds a Web Lock named for it (`claimSavedQueue`) and a copy restores nothing. A page that closes ends what it left pending: a streaming request becomes `interrupted` and a waiting prompt `unsent` ("Not sent"), in `interruptPendingRequests` and `resetChatQueueAtom`. Send on the first of them sends it and the ones after it again in place and in order (`utils/retry-run.ts`, `enqueueChatJobAtom` with `afterPrompt`), so none is lost. A new prompt sends the not-sent ones first, and waits in the composer if one of them can't go. Not-sent prompts never reach a model as history (`dequeueNextChatJobAtom`) and are left out of exports. Chats saved before `unsent` existed have their runs of `interrupted` prompts converted on load (all but the first become `unsent`). Every chat's messages share one stored record, so the message save writes only the chats changed in this tab since it last loaded or saved them (per account), and every read-modify-write of that record goes through `updateMessages` (a cross-tab Web Lock); never write the whole map from memory. The message save is mounted in `ChatQueueProvider` too, so replies that end on another page are kept. A tab sending in a chat (prompts active or waiting there) takes a Web Lock for it only if no other tab holds it (`utils/chat-tab-locks.ts`, `chatTabLocksEffect`), releases it only after its messages are saved, and announces it on a BroadcastChannel. A tab that finds the chat in use, or has it taken over ("Use it here", `takeOverChat`), stops its reply there and turns its waiting prompts there into Not sent (`giveUpChatAtom`), so nothing is sent twice; a reload from storage keeps, last, any Not sent prompt this tab has that the stored copy lacks, so their text is never lost. Other tabs mark the chat in `chatsBusyElsewhereAtom`: they refuse to send, resend, edit, delete, rename or pin in it, the queue skips it, the thread save skips it (settings changed meanwhile are kept), and they load it again from storage once the lock is free (`reloadChatFromStorageAtom`). Cancelling a waiting prompt puts its files back in the composer (`composerAttachmentsAtom`, cleared with the workspace). A Stop press only stops the reply it began on. Run `utils/chat-queue.test.ts`, `utils/queued-prompts-session.test.ts`, `utils/retry-run.test.ts` and `utils/chat-tab-locks.test.ts` (see their headers) after queue changes.
- `useHandleChatResponse` reads reply streams only through `readReplyPart` (`utils/reply-stream.ts`), which races each read against the request's abort signal and an idle limit (`REPLY_IDLE_TIMEOUT_MS`). Never await `reader.read()` or `reader.cancel()` on a reply stream directly: a stream that stops answering would hold the reply open with Stop doing nothing. Run `utils/reply-stream.test.ts` (see its header) after changing it.
- Replies record `metadata.timing` (`ttftMs`, `totalMs`) in `useHandleChatResponse`. Chat totals, average speed, and the median first-token wait are derived in `utils/thread-stats.ts`, never stored.
- Cloudflare Pages serves the client. `public/assets/404.html` makes a missing code file a real 404; without it Pages serves `index.html` with a 200, which can be cached under a script URL and send React Router's unguarded module reload into a loop. Keep it, never add a top-level `404.html` (it turns off the fallback that serves every app route), and do not add `/* /index.html` redirect rules (Pages ignores them).
- Preserve the composer keyboard contract: `Enter` submits, `Shift+Enter` inserts a line break, and IME composition must not submit. On devices with a fine pointer and hover (desktop), the composer takes focus when the page loads and when a chat opens, unless focus is in a dialog or another field or text is selected; touch devices never get it, so the keyboard doesn't open on its own. The editor grows to 4 lines on mobile and 6 lines on larger screens, then scrolls internally while keeping the active caret visible.
- Keep message overflow contained at the component that owns it. Long text and URLs must wrap, while tables and fenced code blocks may scroll horizontally within their own boundaries.
- Preserve the distinction between inline code and fenced code. `CodeBlock` owns syntax highlighting, filename metadata, copy, and download behavior. Download controls must remain keyboard accessible and visible on touch devices.
- `components/Message/ZoomableImage.tsx` owns pan and zoom for the full screen image viewer and the diagram viewer; its math is in `utils/zoom-view.ts`. Photos use `bounds="edges"`: they never show the stage past their edges, rubber-band while dragged (but follow the finger toward another image) and settle on release, never zoom below fitted, refit when the stage resizes, and show square pixels from 400%. Diagrams use `canvas`. Each viewer draws its own controls through the render prop, and the image turns around its center so a quarter turn never jumps. The viewer (`ImageEditorDialog`: a shell plus an `ImageEditor` keyed by image, so edits reset per image) takes a list of images: `components/Thread/ChatImageViewer.tsx` gives it every picture in the open chat (`utils/chat-images.ts`: generated images, uploads and image-tool pictures, in chat order) through a stable opener in context, so messages are not re-rendered when it opens; the composers open one attachment (`Message/AttachmentViewer.tsx`) in `viewOnly` mode, zoom and pan only; closing returns focus to the picture last shown (`VIEWER_IMAGE_ATTRIBUTE` on its button), else to what opened the viewer; Compare passes one image and clears its revised prompt while the run is blind. Edits, crop included, apply only to download, copy and share; the stored image never changes. A crop is kept on the source image (`utils/crop-rect.ts`), so it survives turns and flips. Run `utils/zoom-view.test.ts`, `utils/crop-rect.test.ts` and `utils/chat-images.test.ts` (see their headers) after changing them.
- The sidebar chat menu's Export > HTML (`exportThreadHtml` in `utils/thread-export.ts`) lazy-loads `components/ThreadExport`, which renders each message once with `renderToStaticMarkup` inside `StaticExportContext` (`components/Message/static-export.ts`). Components that read it (`CodeBlock`, `MathFormula`, `Sources`, `Text`, `ImageAttachment`) drop their buttons and render in their final state: token classes instead of the current theme's inline colors, MathML instead of KaTeX HTML, every source and query listed. Keep hooks unconditional there, so the live chat renders exactly as before. The file runs no script (a CSP meta forbids it): thinking and sources fold with `<details>`, pictures are embedded, videos are not, failed and not-sent prompts are left out, and print never clips or folds. Its CSS is the app's own, cut to the classes the page uses by `utils/export-css.ts`, with dark rules moved under `screen and (prefers-color-scheme: dark)`; run `utils/export-css.test.ts` (see its header) after changing it.
- Keep thread scrolling scoped to the Radix scroll viewport associated with the active thread. Do not query a global scroll viewport when multiple Radix scroll areas may be mounted. The thread finds its viewport by `data-slot="scroll-area-viewport"` in `components/ui/scroll-area.tsx`; keep that attribute if the component is regenerated, or following a streaming reply silently stops working. Following is decided by position: reader input only interrupts a programmatic scroll, and starting a request or tapping the jump button follows again.
- Use the semantic color tokens in `app.css` for the main chat surface. Preserve readable contrast across light, dark, and system themes instead of adding isolated hard-coded colors.
- Treat every client UI surface as theme-aware: prefer `background`, `foreground`, `muted`, `accent`, `border`, `ring`, and `destructive` tokens over fixed color utilities or inline colors. When a fixed color is intentional, provide an explicit light and dark treatment and verify normal, hover, focus, disabled, overlay, and destructive states in both themes.

## Shared model typing

- `packages/utils/src/types.ts` derives provider-compatible model IDs from the AI SDK provider types.
- `packages/utils/src/models.ts` validates the supported model catalog with `satisfies` while preserving literal model names. Do not replace this with a broad `SupportedModel[]` annotation; that widens the client model union to `string`.
- When adding a model, update the catalog and provider/model routing together. Confirm the name is accepted by the corresponding AI SDK provider type.
- Keep AI SDK core and provider package major versions aligned across `apps/serverless` and `packages/utils`. `@ai-sdk/openai-compatible` (Ollama) is pinned exactly in the catalog so it shares `@ai-sdk/provider-utils` with the other providers; move it together with them.
- BYOK credentials live in the browser vault (`byok-vault.ts`), one string per provider. For Ollama that string is the server URL (`utils/ollama.ts` normalizes it), not a secret. Anthropic browser calls need the `anthropic-dangerous-direct-browser-access` header, in both chat and model discovery.
- OpenRouter can also be connected by signing in (`utils/openrouter-auth.ts`, OAuth PKCE): the browser trades OpenRouter's code for the person's key at `/connect/openrouter` (`routes/connect-openrouter.tsx`), saves it to an unlocked vault or keeps it for the session, and reopens Settings on the page it left, where a card offers to save or disconnect it. Unlocking the vault keeps session keys, so a key connected while locked can still be saved. No server is involved.
- Session keys ("Use without saving") live only in memory until the tab reloads. Settings lists them as "Not saved" next to the saved keys (OpenRouter's shows as its card instead), and removing one or disconnecting leaves an inline Undo (not a toast action: the open dialog makes toasts inert). Creating the vault, unlocking, `lockSavedKeys` (the Lock button) and removing saved keys keep them; `lockVault` (another account, Delete everything) forgets them. An OpenRouter sign-in records the account that started it and finishes only for that account. A pasted key is checked once with the provider (`isProviderKeyRejected` in `hooks/useByokModelAvailability.ts`; OpenRouter via `/api/v1/key`, since its model list needs no key) and a rejection only warns. `byokProviderRequestAtom` takes a provider, or 'any' to focus the key field.
- Saved keys unlock with a passkey (WebAuthn PRF, `utils/byok-passkey.ts`) or an optional backup passphrase. Never prompt on page load and never chain two passkey prompts without a press between them. Code that needs a locked key calls `useVaultUnlock` (`requestUnlock` / `unlockProviders`), which opens the passkey prompt and falls back to `components/Vault/VaultUnlockDialog`. Only call `forgetPasskey` (`signalUnknownCredential`) for a passkey that answered without PRF or was removed; managers delete passkeys on that signal. Every change that writes the vault runs through `inOrder` and takes its key from `requireUnlocked`, so locking mid-change cannot corrupt it. Passkeys migrated from v4 (`kdf: 'raw'`) may have been replaced in their manager, so they never count as the last sure way to unlock. Run `utils/byok-vault.test.ts` (see its header) after vault changes.

## Serverless API rules

- `apps/serverless/src/index.ts` owns the Hono app and route registration.
- Authentication is applied by `authMiddleware` before `/chat`, `/image`, and the `/video` routes. Preserve bearer-token verification and issuer/algorithm checks.
- `CLERK_AUTHORIZED_PARTIES` is a required, comma-separated allowlist of exact frontend origins checked against the Clerk JWT `azp` claim. Include the protocol and port when applicable, such as `http://localhost:3000` or `https://mydomain.example.com`; do not include URL paths.
- Controllers should return appropriate HTTP status codes and avoid leaking provider credentials or sensitive internals.
- Provider clients are created in `src/models/index.ts`; model selection and caching belong in `src/models/factory.ts`. The server only hosts the catalog models marked enabled, so it creates just the Google (Gemini) and OpenRouter clients; OpenAI, Anthropic, Mistral, DeepSeek and Ollama are BYOK and run in the browser (`apps/client/app/utils/byok-providers.ts`).
- AI SDK v7 uses current APIs such as `LanguageModel`, `generateImage`, `imageModel`, and `maxOutputTokens`. Keep provider-specific settings under `providerOptions`.
- Serverless aliases (`@controllers/*`, `@middlewares/*`, `@models/*`, `@/index`, and `@types`) are intentionally retained. Their TypeScript 7-compatible `paths` entries point into `./src/*`; do not replace them with broad relative-import rewrites.
- Serverless uses `moduleResolution: "Bundler"` for TypeScript 7 compatibility. Local `ts-node` development uses `TS_NODE_BASEURL=.` with `tsconfig-paths/register` to resolve the same aliases.
- Environment variables are declared in `apps/serverless/env.d.ts` and wired through the SAM template. Add new secrets to the template example and declarations without committing real values.

## Style and implementation expectations

- Use strict TypeScript. Prefer type-only imports where appropriate and preserve existing alias conventions.
- Keep changes focused. Avoid broad dependency upgrades or formatting unrelated files.
- Prefer existing UI primitives and utilities over introducing duplicate components.
- Handle loading, empty, error, mobile, and invalid-route states when changing navigation or data loading.
- Do not silently change model behavior, persistence semantics, authentication, or deployment configuration as part of a UI fix.
- Preserve visible keyboard focus, reduced-motion behavior, and touch-friendly controls when changing interactive chat UI.

## Handoff checklist

Before handing off a change:

1. Run the smallest relevant typechecks and builds.
2. Run `git diff --check`.
3. Review `git status --short` for generated or accidental files.
4. For chat UI changes, check a narrow mobile viewport, long unbroken content, composer scrolling, and code copy/download behavior.
5. Summarize changed files, validation results, and any remaining known issue.

### Don't

- do not use `div`s if we have a component already
- do not add new heavy dependencies without approval

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
