# Architecture

## Built with

PolyChat is a local-first React application backed by a small authenticated API:

- React 19, React Router 8, TypeScript 7, and Tailwind CSS 4
- TipTap, Jotai, shadcn, and Radix UI for the interface
- Clerk for authentication
- Vercel AI SDK 7 with Google, OpenAI, Anthropic, Mistral, DeepSeek, OpenRouter, and OpenAI-compatible (Ollama) provider integrations. The shared server hosts only Gemini (through Google) and OpenRouter models; every other provider runs from the browser with your key
- Hono, Node.js 22, and AWS Lambda for authenticated chat, image, and video requests
- IndexedDB, via Dexie, for local chats, projects, memories, messages, files, settings, videos, compare votes, run history, suites, and, in a database of its own, the encrypted BYOK vault
- pdf.js, in a worker and loaded only when needed, for the text of a project's PDFs
- Firecrawl's REST API, called from the browser with your own key, for web search and page reading (optional)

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
    voice["Read aloud<br/>[read-aloud.ts]"]
    voiceInput["Voice input and conversation<br/>[useSpeech.tsx, voice-conversation.ts, speech-to-text]"]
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
    persist[("Browser persistence<br/>[storage.ts]")]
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
  composer -->|takes speech| voiceInput
  voiceInput -.->|uses recognition API| speech
  voiceInput -->|has replies read as they are written| voice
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
  class route,composer,response,display,actions,avail,threads,submit,voice,voiceInput,speech ui
  class convState,jobState,vault,persist store
  class genReq,entry,controllers,text,image,video server
  class catalog,factory,byok,providers,firecrawl,firecrawlApi model
  class cRoute,cRun,cData feature
```

The diagram covers the chat workspace, compare mode, local persistence, the generation API, and the model runtime. Compare mode (`/compare`) reuses the same generation requests but runs its streams independently of the chat queue and threads; only votes, run history, and prompt suites are persisted. With a BYOK key, requests stream from the browser straight to the provider instead of through the API. When the chat searches with Firecrawl, the browser calls it directly too.
