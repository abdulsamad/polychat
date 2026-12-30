# Local development

PolyChat uses Node.js 22.12+, pnpm 11+, a Clerk development instance, and at least one supported AI provider key for server-backed chat. Native local development uses Hono directly so responses stream exactly as they do in the client. Docker and AWS SAM are not required for this workflow.

### 1. Install prerequisites

- Node.js 22.12 or newer
- pnpm 11 or newer
- A Clerk development application
- A Gemini or OpenRouter key if you are using the server-backed API. Other providers, and Ollama, are configured in the browser-local BYOK settings instead.

Install workspace dependencies from the repository root:

```bash
pnpm install
```

### 2. Create local test environment files

Test credentials are deliberately separate from any deployed or personal local configuration. Copy the templates, then edit the ignored files:

```bash
cp apps/client/.env.test.example apps/client/.env.test
cp apps/serverless/.env.test.example apps/serverless/.env.test
```

Configure `apps/client/.env.test`:

```dotenv
VITE_API_ENDPOINT=/api
VITE_CLERK_PUBLISHABLE_KEY=pk_test_your_clerk_publishable_key
```

Configure `apps/serverless/.env.test`:

```dotenv
PORT=3001
CLERK_ISSUER_BASE_URL=https://your-clerk-instance.clerk.accounts.dev
CLERK_AUTHORIZED_PARTIES=http://localhost:3000

# Supply only the providers you intend to use locally.
GEMINI_API_KEY=your_key
OPENROUTER_API_KEY=
```

`CLERK_AUTHORIZED_PARTIES` must be an exact comma-separated list of frontend origins, including protocol and port. For the default local client, use `http://localhost:3000`.

### Production API proxy security

Production requests should use the Pages `/api` proxy, with `VITE_API_ENDPOINT=/api`. Use [`apps/client/.dev.vars.example`](../apps/client/.dev.vars.example) as the reference for the Pages Function runtime bindings: set `API_ORIGIN` to the Lambda Function URL and create an encrypted Pages secret named `LAMBDA_PROXY_SECRET`. Set the same random value in `apps/serverless/.env` before running the serverless deploy script. The Lambda rejects requests that do not carry the secret injected by the Pages Function.

### 3. Start the app

Run the client and streaming local API together:

```bash
pnpm dev:local
```

Open <http://localhost:3000>, sign in through Clerk, and send a message using a model backed by one of the configured provider keys. The client runs on port 3000 and calls the native streaming Hono API on port 3001.

To run each process separately:

```bash
pnpm client:dev:test
pnpm serverless:dev:test
```

### Streaming behavior

`pnpm serverless:dev:test` starts the Hono application through Node's HTTP server. It preserves the `/chat` newline-delimited JSON response stream, so token updates appear in the client as they arrive.

### Mock models: try features without a provider key

In development the app has scripted models that need no real key and ask no provider, so replies are free and the same each time.

1. Start the client (`pnpm client:dev:test` is enough, the API isn't needed).
2. Open **Settings > Providers & keys**, pick any provider except Ollama, and enter `mock` as its key. Signed in, Settings is in the account menu at the bottom left (the button at the top right has the chat's own settings). Signed out, press **Use your own key**.
3. Press **Use without saving**. A reload drops an unsaved key: enter it again, or save it, which also lets you test locked keys.
4. In the model picker, choose a scenario under that provider:

| Model              | What it does                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------- |
| Mock: Plain text   | A short reply                                                                               |
| Mock: Long text    | Headings, lists, tables, a long link, code and a formula, long enough to scroll             |
| Mock: Thinking     | Thinks for several seconds, then answers                                                    |
| Mock: Python call  | Runs real Python in the browser, then answers                                               |
| Mock: Web search   | Searches twice, then answers from eleven sources. Only under OpenRouter, with web search on |
| Mock: Quiet search | The same without telling of the search, as OpenRouter does                                  |
| Mock: Slow stream  | Waits several seconds, then writes a word a second                                          |
| Mock: Reply limit  | Ends early, as a reply that reached its length limit                                        |
| Mock: Goes silent  | Writes a few words, then nothing more. Press Stop, or wait 5 minutes for the app to end it  |
| Mock: Rate limit   | Refused as too many requests, after the usual retries                                       |
| Mock: Rejected key | Refused as a wrong key                                                                      |
| Mock: Cut off      | Loses the connection in the middle of the reply                                             |

You still need the Clerk key from above, but not to sign in. Free models still go to the real API. The mock shows how the app behaves, not what a provider really sends, so try a change to a provider's request with a real key too.

Production builds don't contain any of this, which CI checks with `scripts/check-no-mock.mjs`. To add a scenario or use one in a test, see "Mock models" in [agents/providers.md](agents/providers.md).
