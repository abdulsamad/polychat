# PolyChat

PolyChat is a model evaluation app for focused conversations and creative work.

![PolyChat in 30 seconds: chat with any model, generate images and video, then compare models in a blind vote](docs/media/polychat-launch.gif)

## Features

- **Compare models side by side** - Send one prompt to two to eight models at once (up to four on the shared models, the rest on your own keys) and watch the answers stream in parallel, one pane per model. Each answer shows time to first token, total time, input/output tokens, and cost. Vote for the best answer (or call a tie) to build a local leaderboard of wins, runs, and win rate per model.
- **Run compare experiments** - Override temperature, max output tokens, and profile per slot, take 1-3 samples per slot, attach images, data, Word, and PowerPoint files, and continue with follow-up turns. Judge blind, rate answers with a correctness, clarity, and conciseness rubric, and retry a failed column without rerunning the others.
- **Save prompt suites** - Store up to 20 prompts as a suite and run them in sequence against the selected models. Browse run history, filter by suite run, view a per-model summary, and export runs as JSON or CSV.
- **Choose the right model** - Switch between supported language, image, and video models from a single conversation workspace.
- **Tune each thread** - Choose a supported model, assistant profile, response language, and whether to send previous messages as multi-turn context, and how many: 10, 20, 50, 100, or all on your own keys (20 by default), while free models remember the last 10.
- **Use focused profiles** - Switch between Normal, Developer, Snarky Bot, Grammar Corrector, Doctor, Teacher, Historian, Chef, Data Scientist, and Legal Advisor profiles.
- **Create your own assistants** - Save up to 20 assistants, each with a name, instructions, and an optional preferred model, and pick one for any chat.
- **Inspect usage** - Turn on detailed usage to see each reply's model and its input, output, thinking, and cached tokens. Replies that used Firecrawl also show the credits it reported. From the second reply on, a chat summary adds up the tokens and credits and shows the average speed and the typical wait for the first token.
- **Keep your work close** - Store threads, messages, generated images and videos, preferences, and assistants locally in your browser.
- **Back up everything** - Save chats, settings, assistants, Compare history, and saved videos to one file from Settings, and restore it here or in another browser. Restoring adds what is missing and keeps what you have. API keys and incognito chats are never included, and the file is not encrypted, so keep it private.
- **Manage local data** - Rename or delete individual threads, delete all chats, or reset all local data from Settings.
- **Bring your own keys** - Use Google Gemini, OpenAI, Anthropic, Mistral, DeepSeek, or OpenRouter keys through a browser-local session key or encrypted vault, with no account needed. Adding a key discovers the models available to it from that provider. Your key is kept only in your browser and requests go straight to the provider: it never reaches PolyChat's servers, whether you are signed in or not.
- **Search the web** - Chats on your own key search the web when a question needs it, using the model's own search, and list the pages they drew on where the provider reports them. One tap in the message box turns it off. Models without their own search can search and read links with your [Firecrawl](https://www.firecrawl.dev) key, added under **Settings > Tools**. See [Web search and tools](#web-search-and-tools).
- **Run local models** - Point PolyChat at an Ollama server (default `http://localhost:11434`) to chat fully offline with the models you have pulled, including thinking models. When PolyChat is served from anywhere other than localhost, start Ollama with `OLLAMA_ORIGINS=<PolyChat origin> ollama serve`; Settings shows the exact command.
- **Keep chatting while answers stream** - Send messages in several threads; requests queue and keep streaming in the background while you switch between threads.
- **Write and read naturally** - Use a responsive TipTap composer with the thread's model one tap away, voice input, and speech playback where your browser supports them.
- **Work with rich answers** - Stream Markdown responses with tables, links, lists, syntax-highlighted code, copy actions, and downloadable files. Preview HTML pages in a sandbox, and SVG and Mermaid diagrams as images; open a diagram full screen to pan and zoom. Copy, share, or regenerate the latest reply from the buttons beneath it, edit a message you sent to ask again (replacing what followed it), or open a message context menu to copy, share, edit, copy images, or delete a message (with Undo). On a phone, press and hold a message for the same actions.
- **Export a chat as a page** - Save any chat as one HTML file that opens in any browser, with its charts, diagrams and pictures included. Choose whether to include attached files and thinking, and see the file size before you save.
- **Create visuals** - Generate images from prompts, choose supported image options, and download the results. Generate short videos through an OpenRouter key, with duration, resolution, aspect ratio, and audio options where the model supports them. The price shows before you send where the model lists one, and finished videos are kept in your browser (up to 500 MB) so they still play after the provider's link expires. Incognito chats and Compare don't keep theirs.
- **Add image and document context** - Attach images or PDF, TXT, Markdown, CSV, Excel (.xlsx), and JSON files to models that advertise file support. Every text model reads the text of Word (.docx) and PowerPoint (.pptx) files, with their tables, comments, tracked changes, and speaker notes, one that reads images also sees their pictures on your own key, and one that runs Python can edit the file and give it back. On your own key, follow-up questions send your latest document again until you leave it out, which uses tokens each time. Unsupported models show a clear validation message instead of sending.
- **Analyze data and make documents** - On your own key, models that support tools can run Python in your browser, in a sandbox with no internet access: they work through CSV, Excel, JSON, Word, PowerPoint, and PDF files (a scan has no text for them to read), draw interactive charts you can save as PNG or CSV, and make Excel, Word, PowerPoint, and PDF files to download. Python code in any reply, from free models too, has a Run button. Attached data files get an instant check that shows what is in them and what looks odd, without using a model.
- **Stay comfortable anywhere** - Light, dark, and system themes, keyboard-friendly controls, and layouts that adapt from desktop to mobile.

## Built with

PolyChat is a local-first React application backed by a small authenticated API:

- React 19, React Router 8, TypeScript 7, and Tailwind CSS 4
- TipTap, Jotai, shadcn, and Radix UI for the interface
- Clerk for authentication
- Vercel AI SDK 7 with Google, OpenAI, Anthropic, Mistral, DeepSeek, OpenRouter, and OpenAI-compatible (Ollama) provider integrations. The shared server hosts only Gemini (through Google) and OpenRouter models; every other provider runs from the browser with your key
- Hono, Node.js 22, and AWS Lambda for authenticated chat, image, and video requests
- IndexedDB via localForage for local threads, images, videos, compare votes, run history, suites, and the encrypted BYOK vault
- Firecrawl's REST API, called from the browser with your own key, for web search and page reading (optional)

## Architecture

```mermaid
flowchart TD
  user(("User"))

  subgraph chat["Chat workspace"]
    route["Conversation route<br/>[home.tsx]"]
    composer["Rich composer"]
    response["Response handling"]
    display["Conversation display<br/>[index.tsx]"]
    actions["Rich message actions<br/>[index.tsx]"]
    avail["Model availability"]
    threads["Threads and settings<br/>[index.tsx]"]
    submit["Submit and queue"]
    voice["Voice features<br/>[useSpeech.tsx]"]
  end

  subgraph compare["Compare mode (/compare)"]
    cRoute["Compare route<br/>[compare.tsx]"]
    cRun["Compare run streams<br/>[useCompareRun.ts]"]
    cData["History, suites, votes<br/>and leaderboard"]
  end

  subgraph local["Local state and keys"]
    convState["Conversation state<br/>[index.tsx]"]
    jobState["Chat job state<br/>[index.tsx]"]
    vault[("Encrypted BYOK vault<br/>[byok-vault.ts]")]
    persist[("Browser persistence<br/>[lforage.ts]")]
  end

  speech{{"Browser speech services"}}

  subgraph api["Generation API"]
    genReq["Generation requests<br/>[api-calls.ts]"]
    entry["API entry and auth<br/>[index.ts]"]
    controllers["Generation controllers<br/>[index.ts]"]
    text["Text generation<br/>[chat.ts]"]
    image["Image generation<br/>[image.ts]"]
    video["Video generation<br/>[video.ts]"]
  end

  subgraph runtime["Model runtime"]
    catalog["Model catalog and schemas<br/>[models.ts]"]
    factory["Model factory<br/>[factory.ts]"]
    byok["BYOK direct streaming<br/>[byok-providers.ts]"]
    providers{{"AI providers"}}
    firecrawl["Web search and page reading<br/>[firecrawl.ts]"]
    firecrawlApi{{"Firecrawl"}}
  end

  user -->|opens workspace| route
  user -->|composes prompt| composer
  user -->|opens /compare| cRoute

  route -->|renders conversation| display
  route -->|checks model| avail
  route -->|shows threads| threads
  display -->|renders messages| actions

  composer -->|submits message| submit
  composer -->|checks provider key| vault
  composer -.->|uses recognition API| speech
  submit -->|enqueues job| jobState
  jobState -->|dispatches job| response
  response -->|updates messages| convState
  response -->|speaks response| voice
  response -->|requests generation| genReq
  voice -.->|uses playback API| speech
  convState -->|supplies messages| display
  convState -->|persists threads| persist
  threads -->|manages threads| convState
  threads -->|manages local data| persist
  avail -->|checks keys| vault
  avail -->|reads catalog| catalog
  avail -.->|discovers models| providers

  cRoute -->|starts runs| cRun
  cRoute -->|checks model and keys| avail
  cRun -->|requests generation, bypassing the chat queue| genReq
  cRoute -->|saves votes, runs, suites| cData
  cData -->|persists| persist

  genReq -->|sends request with account token| entry
  genReq -->|BYOK key present| byok
  byok -->|streams with the user key| providers
  byok -->|runs the model's tool calls| firecrawl
  firecrawl -->|searches with the user's Firecrawl key| firecrawlApi
  entry -->|dispatches request| controllers
  controllers -->|dispatches chat| text
  controllers -->|dispatches image| image
  controllers -->|dispatches video| video
  text -->|creates model| factory
  image -->|creates model| factory
  video -->|creates model| factory
  factory -->|uses provider| providers

  classDef ui fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef store fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef server fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef model fill:#fee2e2,stroke:#e11d48,color:#881337
  classDef feature fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
  class route,composer,response,display,actions,avail,threads,submit,voice,speech ui
  class convState,jobState,vault,persist store
  class genReq,entry,controllers,text,image,video server
  class catalog,factory,byok,providers,firecrawl,firecrawlApi model
  class cRoute,cRun,cData feature
```

The diagram covers the chat workspace, compare mode, local persistence, the generation API, and the model runtime. Compare mode (`/compare`) reuses the same generation requests but runs its streams independently of the chat queue and threads; only votes, run history, and prompt suites are persisted. With a BYOK key, requests stream from the browser straight to the provider instead of through the API. When the chat searches with Firecrawl, the browser calls it directly too.

## BYOK vault and device unlock

BYOK provider keys, and the Firecrawl key, are managed in the browser. PolyChat does not store the vault or its
passphrase on the server. The vault is persisted in IndexedDB through localForage and is
scoped to the signed-in Clerk account, or to an anonymous browser workspace when you use
PolyChat without signing in.

### Where your key goes

Your key is kept only in your browser and never reaches PolyChat's servers, whether you
are signed in or not:

- Chat, image, and video requests, plus model lists, go from the browser straight to the
  provider's own API using your key. Video requests are only allowed to reach OpenRouter's
  video API.
- The server has no route that accepts a provider key. It serves only the shared hosted
  models, using PolyChat's own Gemini and OpenRouter keys.
- Web searches and page reads with Firecrawl go from the browser straight to Firecrawl using
  your Firecrawl key.
- A key added with **Use without saving** lives only in memory and is gone when you reload
  or close the tab. A saved key is stored encrypted in the vault described below.
- For Ollama, the stored value is your server address. Prompts go only to that server, so
  with a local Ollama your prompts never leave your machine.

The provider you choose still receives your prompts and bills your key as usual.

Free models run on PolyChat's keys, through PolyChat's server. Their providers may review what
you send and use it to improve their products, so don't share private information with them. The
app says so above the message box while a free model is picked.

### Vault encryption

The vault uses envelope encryption:

1. Provider and tool keys are encrypted with a randomly generated AES-GCM vault key.
2. The vault key is wrapped once for each way to unlock:
   - each passkey, with a key derived (HKDF-SHA-256) from that passkey's WebAuthn PRF
     output, and
   - the optional backup passphrase, with a key derived using PBKDF2-SHA-256 with 600,000
     iterations.

A vault always keeps at least one of these, and you can add or remove passkeys and the
backup passphrase in Settings. Saving with a passkey needs HTTPS, user verification, and a
discoverable passkey on the current hostname. Each passkey gets its own random user
handle, so setting one up on another device or browser never replaces an existing one.

Passkey and passphrase unlock are separate paths: unlocking with a passphrase never starts
a passkey prompt. Nothing is unlocked on page load and the app stays usable while keys are
locked. The first action that needs a saved key, such as sending a message, opens the
passkey prompt, and the unlock dialog appears only if that does not work.

After a successful unlock, the vault stays available for the browser tab, including
file-picker transitions and reloads. PolyChat stores a tab-scoped copy of the vault key in
`sessionStorage` so it can reopen the encrypted IndexedDB vault after a reload; provider
keys remain encrypted at rest. The session record is cleared by **Lock**, when the active
account changes, or when the saved keys are removed. Browsers that restore sessions after a
restart can also restore `sessionStorage`, so lock the vault on a shared computer. Anyone
with access to the still-open browser tab can use the unlocked keys.

In an installed PWA, the app window acts like a browser tab for this purpose. Reloading
the PWA keeps the session unlock, while closing the PWA window clears it. Mobile operating
systems may terminate or restore PWA processes in the background, so a later relaunch may
require unlocking again if the browser ends the underlying page session.

#### Which passkeys can lock keys

A passkey can lock keys only if its passkey manager supports the WebAuthn PRF extension,
which turns the passkey into a local encryption secret. Browsers report PRF support for
themselves, not for the passkey manager, so PolyChat checks the actual result when a
passkey is set up:

- iCloud Keychain, Google Password Manager, Windows Hello on current Windows 11, 1Password,
  Proton Pass, and recent YubiKeys return PRF and work.
- Some managers, such as Samsung Pass, return PRF only when signing in. Setup then asks for
  one more tap to finish.
- Bitwarden, Dashlane, NordPass, and KeePassXC do not return PRF. Setup says the provider
  isn't supported yet, suggests the device's own passkey or a passphrase, and asks the
  manager to hide the unused passkey (Bitwarden ignores this, so it stays until deleted). In
  Bitwarden's prompt, "Use your device or hardware key" > "Always for this site" hands
  PolyChat passkeys to the device. A manager on this list that starts reporting PRF is
  accepted.

Losing every passkey and the backup passphrase makes the saved keys unrecoverable by design.
They can be removed and added again from the provider or Firecrawl.

## Web search and tools

Web search works in text chats that use your own provider key. Free models answer from what
they already know.

It is on by default in new chats when the model has its own search, and the model decides when a
question needs it. The provider may charge for each search. **Web search** in the message box
shows whether it is on and turns it off for that chat, also after you switch models. To turn it
off for all new chats, use **Settings > New chat defaults**. The Grammar Corrector profile starts
with it off, and chats from before this default keep the setting they had.

If a provider refuses to search, for example because the key doesn't include it, the model still
answers and the reply says it didn't search. Gemini 2 models can't run Python or make images while
search is on.

### Who searches

- **Built-in** - Models whose provider offers web search use that by default, billed by the
  provider. This covers OpenAI, Claude, Gemini, OpenRouter, and DeepSeek Pro models that support it.
- **Firecrawl** - Models without their own search can use Firecrawl if they can call tools. It
  never starts by itself: you turn it on. Once you add a Firecrawl key, chats on models with
  built-in search can switch to it with **Search with**.

PolyChat never switches from one to the other by itself, because that would change who sees
your searches and who bills you. If Firecrawl fails, runs out of credits, or has no key, the
model still answers and a notice says what was missing.

### Adding a Firecrawl key

1. Create a key in your [Firecrawl dashboard](https://www.firecrawl.dev/app/api-keys).
2. Paste it under **Settings > Tools**, then save it or choose **Use without saving**. Saved
   keys share the vault above, so the same passkey or passphrase unlocks them.
3. In a chat whose model has no search of its own, turn on **Web search**. In other chats, pick
   Firecrawl under **Search with** in chat settings.

Searches, image searches and page reads use your Firecrawl credits. Each reply is limited to 5
searches, of which 3 can be for images, and 3 page reads. PDFs are read up to 10 pages. Turn on
**Detailed usage** to see the credits each reply used. Firecrawl receives the search text the model
writes and the addresses of the pages it opens, not the rest of your chat.

### Images from the web

In a chat that searches with Firecrawl, ask to see photos of something and the reply shows a grid
of pictures, each with a link to its page. Select one to view it full screen, open the
original image or copy the link to its page. Explicit results are filtered out.

The pictures load from the sites they are on, so those sites can see your IP address, as when you
visit them. They aren't copied into the chat: one that its site blocks or removes is skipped, and
exported or shared chats list links to the pages instead.

Built-in search gives the model pages but no pictures, so there it's asked to reply with
links to pages likely to have them.

### Protection from untrusted pages

A web page can contain text written to trick a model into leaking your chat, so:

- With Firecrawl, the model can open only pages you linked or a search found.
- An image the model links to on another site loads only when you press **Load image**, which shows the
  full address first. Exported chats show a link instead. Image search results load right away,
  because their addresses come from Firecrawl and the model can't change them.

## Browser support

PolyChat works in current evergreen browsers. Voice input depends on browser speech-recognition support, while voice playback depends on the Web Speech API and the voices installed on your device.

## Local Development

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

Production requests should use the Pages `/api` proxy, with `VITE_API_ENDPOINT=/api`. Use [`apps/client/.dev.vars.example`](apps/client/.dev.vars.example) as the reference for the Pages Function runtime bindings: set `API_ORIGIN` to the Lambda Function URL and create an encrypted Pages secret named `LAMBDA_PROXY_SECRET`. Set the same random value in `apps/serverless/.env` before running the serverless deploy script. The Lambda rejects requests that do not carry the secret injected by the Pages Function.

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
