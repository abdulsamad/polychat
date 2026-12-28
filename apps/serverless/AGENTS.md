# Serverless API rules

Part of the [agent guide](../../AGENTS.md).

- `apps/serverless/src/index.ts` owns the Hono app and route registration.
- Authentication is applied by `authMiddleware` before `/chat`, `/image`, and the `/video` routes. Preserve bearer-token verification and issuer/algorithm checks.
- `CLERK_AUTHORIZED_PARTIES` is a required, comma-separated allowlist of exact frontend origins checked against the Clerk JWT `azp` claim. Include the protocol and port when applicable, such as `http://localhost:3000` or `https://mydomain.example.com`; do not include URL paths.
- Controllers should return appropriate HTTP status codes and avoid leaking provider credentials or sensitive internals.
- Provider clients are created in `src/models/index.ts`; model selection and caching belong in `src/models/factory.ts`. The server only hosts the catalog models marked enabled, so it creates just the Google (Gemini) and OpenRouter clients; OpenAI, Anthropic, Mistral, DeepSeek and Ollama are BYOK and run in the browser (`apps/client/app/utils/byok-providers.ts`).
- AI SDK v7 uses current APIs such as `LanguageModel`, `generateImage`, `imageModel`, and `maxOutputTokens`. Keep provider-specific settings under `providerOptions`.
- `src/controllers/chat.ts` ends each reply with a `metadata` part (tokens, model, finish reason) that the client's usage figures come from, and sends no `request` parts. Before changing it, read "Count what you add" in [docs/agents/chats.md](../../docs/agents/chats.md).
- Serverless aliases (`@controllers/*`, `@middlewares/*`, `@models/*`, `@/index`, and `@types`) are intentionally retained. Their TypeScript 7-compatible `paths` entries point into `./src/*`; do not replace them with broad relative-import rewrites.
- Serverless uses `moduleResolution: "Bundler"` for TypeScript 7 compatibility. Local `ts-node` development uses `TS_NODE_BASEURL=.` with `tsconfig-paths/register` to resolve the same aliases.
- The deploy uploads `apps/serverless/dist` only (`CodeUri`). Never point it at the whole folder again: that put `.env` into every package on S3.
- Environment variables are declared in `apps/serverless/env.d.ts` and wired through the SAM template. Add new secrets to the template example and declarations without committing real values.
