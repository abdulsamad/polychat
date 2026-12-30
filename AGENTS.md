# PolyChat contributor and agent guide

## Project overview

PolyChat is a pnpm/Turborepo monorepo for a local-first AI chat app.

- `apps/client` is a React 19 + React Router 8 SPA. It uses Jotai for state, TipTap for input, shadcn/Radix UI components, Clerk for auth, and IndexedDB, through Dexie, for what it keeps.
- `apps/serverless` is a Hono API bundled for AWS Lambda with esbuild. It authenticates Clerk JWTs and exposes `/chat`, `/image`, and `/video` endpoints.
- `packages/utils` is the shared package for model metadata, AI SDK-derived model types, languages, variations, and assistant configuration.
- `packages/utils` is marked `"sideEffects": false` so bundlers drop the modules a page does not use (chat would otherwise load all of Movie Maker's code). Keep its modules free of work that must run on import.
- Movie Maker (`/movie`, routes `movie*.tsx`, `components/Movie`, `packages/utils/src/movie`) is hidden (`features.movieMaker`): `layouts/movie.tsx` sends its addresses to the chats. Renders run in the browser on the person's own OpenRouter key; the sample media in `apps/client/public/movie-samples` is made with `scripts/movie-sample.sh`, and `scripts/test-movie.sh` runs its tests.
- Features that are built but not shown are switched in `apps/client/app/utils/features.ts`, by hand and for everyone. Hide what opens a feature, and any text that names it, by its flag. Its data stays in backups and in "Delete everything" either way, since people may have some. Keep a hidden feature out of `README.md`.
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

`pnpm test` bundles and runs every `*.test.ts` (`scripts/test-unit.mjs`); add part of a path to run only matching files, such as `pnpm test chat-queue`. For code changes, run the relevant typecheck, tests and build command, then run `git diff --check`. CI (`.github/workflows/ci.yml`) runs the typechecks, `pnpm test` and `pnpm build` on every pull request and on `main`. The browser scripts in `scripts/` are not part of it. A test must not wait a fixed time or number of ticks for a result: wait for the result itself, as CI machines are slower.

## Read before changing

Detailed rules live in the files below. Read every one that covers what you are changing, before changing it. A task often crosses two or more.

| Before changing | Read |
| --- | --- |
| Threads, messages, forks, incognito, the chat queue, saving, regenerate, example chats | [docs/agents/chats.md](docs/agents/chats.md) |
| Tools, providers, model types or anything else that makes a request, costs money or credits, or takes time in a reply (tokens, prices, timing) | "Count what you add" in [docs/agents/chats.md](docs/agents/chats.md) |
| Any new feature, setting or action a person can start (it may need a command palette row too), layout, composer, sidebar, scrolling, code blocks, images, file cards, drag and drop, back button, URL panels, theming | [docs/agents/ui.md](docs/agents/ui.md) |
| Attachments, size limits, stored files, Word, PowerPoint and PDF reading, the data check | [docs/agents/files.md](docs/agents/files.md) |
| `utils/python`, documents and fonts Python writes, the Run button, saved reports | [docs/agents/python.md](docs/agents/python.md) |
| Charts | [docs/agents/charts.md](docs/agents/charts.md) |
| `packages/utils` models, provider and tool keys, the vault, web search, caching, assistants, anything a feature tells the models (instructions, a tool and its results) | [docs/agents/providers.md](docs/agents/providers.md) |
| Backup, restore, HTML export, chat import, browser storage keys | [docs/agents/backup-export.md](docs/agents/backup-export.md) |
| Compare mode | [docs/agents/compare.md](docs/agents/compare.md) |
| Video jobs, saved videos, Movie Maker writes | [docs/agents/media.md](docs/agents/media.md) |
| The service worker, what browsers keep of the app, `public/_headers` | [docs/agents/offline.md](docs/agents/offline.md) |
| `apps/serverless` | [apps/serverless/AGENTS.md](apps/serverless/AGENTS.md) |

Add a new rule to the file for its area, not here. This file is only for rules that every task needs.

## Hard rules

These hold everywhere. The full detail is in the files above.

- A person's own provider and tool keys never reach the server and are never in a backup or export.
- Nothing may replace a paid video, and nothing is billed twice.
- What the browser keeps is read and written only through `apps/client/app/utils/db.ts` (its wrappers in `storage.ts`), and only what changed is written, never a list or a whole chat from memory. A chat that isn't loaded yet is not an empty one. Only the key vault (`utils/byok-vault.ts`) has a database of its own.
- Every key and table kept in the browser is declared in `apps/client/app/utils/storage-keys.ts`.
- The Python sandbox never gets `allow-same-origin`, a network source or anything secret.
- Files, imports, backups and sandbox output are outside input: validate them.

## Client basics

- Use `@/*` imports for client application code and `utils` for shared package exports. Keep generated React Router types under `.react-router/types`. Client aliases are defined with relative `paths` entries because TypeScript 7 no longer supports `baseUrl`.
- `/privacy` and `/terms` (`routes/privacy.tsx`, `routes/terms.tsx`, shared parts in `components/LegalPage.tsx`) are plain reading pages, without the sidebar or top bar. The app links to them in a new tab. `layouts/chats.tsx` sits above both them and the app's own layout and runs the replies (`ChatQueueProvider`), so going from a chat to one of them never cuts a reply off: keep it there. The pages state what the app really does. When a change stores, sends or logs something new, or adds a service, update their text and `LAST_UPDATED` with it. Cloudflare adds its visit statistics to the live site, so they are not in this code.
- Who is signed in comes from `hooks/useAccount`, never from Clerk directly, or chats don't open offline ([docs/agents/offline.md](docs/agents/offline.md)).
- Client API calls use `VITE_API_ENDPOINT` and Clerk bearer tokens. Do not expose server-side provider keys in client code.
- Cloudflare Pages serves the client. `public/assets/404.html` makes a missing code file a real 404; without it Pages serves `index.html` with a 200, which can be cached under a script URL and send React Router's unguarded module reload into a loop. Keep it, never add a top-level `404.html` (it turns off the fallback that serves every app route), and do not add `/* /index.html` redirect rules (Pages ignores them).

## Style and implementation expectations

- Use strict TypeScript. Prefer type-only imports where appropriate and preserve existing alias conventions.
- Comment only the non-obvious why, never what the code already says.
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
5. Try a change to chats in the running app with the mock models (key `mock`, no real key needed: "Mock models" in [docs/development.md](docs/development.md)), its slow, failed and stopped replies too.
6. Summarize changed files, validation results, and any remaining known issue.

### Don't

- do not use `div`s if we have a component already
- do not add new heavy dependencies without approval

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
