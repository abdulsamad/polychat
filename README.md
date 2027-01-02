<div align="center">

<img src="apps/client/public/512x512.png" alt="PolyChat logo" width="96" height="96">

# PolyChat

### Local-First LLM Evaluation & Multi-Model Workbench

Compare up to eight models, judge them blind, and measure speed and cost.

![Compare Mode with sample data: a prompt suite runs against three hidden models, the answers are scored and voted on, then the models are revealed and ranked by wins, speed and cost](docs/media/compare-demo.gif)

[![Compare up to 8 models](https://img.shields.io/badge/compare-up_to_8_models-6554d9?style=for-the-badge&labelColor=2d2a4a)](#evaluate-models)
[![Python runs in your browser on WebAssembly](https://img.shields.io/badge/Python-WebAssembly_in_your_browser-6554d9?style=for-the-badge&labelColor=2d2a4a&logo=python&logoColor=white)](#how-it-works)

[Evaluate models](#evaluate-models) · [How it works](#how-it-works) · [Run it locally](#quick-start) · [Architecture](ARCHITECTURE.md) · [All features](docs/features.md)

</div>

Use the free models, your own API keys or local Ollama models. Your runs and chats are saved in your browser.

## Evaluate models

- **Compare Mode** - Stream two to eight models side by side from one prompt, up to four of them on the free shared models. Set temperature, output limit and profile per model, take one to three samples, and ask follow-ups.
- **Prompt Suites** - Save up to 20 prompts as a suite and run them in sequence against the models you picked. The report ranks the models, charts their speed and cost, and shows the result of every prompt.
- **Blind rubric judging** - Hide model names and shuffle the answers, then score each one from 1 to 5 for correctness, clarity and conciseness. Names appear once you vote. You are the judge, not another model, and your votes build a local leaderboard.
- **Metrics for every answer** - Time to first token (TTFT), total latency, tokens per second, input and output tokens, and cost. Cost is what the provider reported, or an estimate from public prices marked with `~`.
- **JSON and CSV exports** - Take a suite or your run history elsewhere. The CSV has one row per answer, with its metrics, settings, rubric scores and winner.

## How it works

- **Your data stays with you** - Chats, runs, votes, suites and files are saved in your browser's IndexedDB. The server stores no chats. Requests on your own key go straight to the provider, and free-model requests pass through the API, which doesn't save their content.
- **Your keys are encrypted** - Saved API keys are encrypted with a random AES-GCM vault key. Unlock them with a passkey on your device (WebAuthn PRF) or a passphrase (PBKDF2-SHA-256, 600,000 iterations); each one wraps the vault key separately. [Keys and privacy](docs/keys-and-privacy.md)
- **Python runs on your device** - On your own key, models can run Python in chats and in Compare Mode. It runs on WebAssembly through Pyodide, in a sandboxed iframe with no network access. Each reply gets a fresh interpreter, and runtime files are checked against pinned SHA-256 hashes.
- **Replies run in parallel** - Compared models stream independently, so you can retry one without rerunning the rest. In chats, up to three replies run at once and keep going while you switch between chats. Further prompts wait in a queue.
- **The hosted API is protected** - In production, requests go through a Cloudflare Pages proxy at `/api`. The Lambda accepts only requests that carry the proxy's `LAMBDA_PROXY_SECRET` and a valid Clerk token. [Proxy setup](docs/development.md#production-api-proxy-security)

See the [architecture diagram](ARCHITECTURE.md) for how the parts fit together.

## Chat and tools

- **Code interpreter in the browser** - Models write and run Python to analyze your files, draw charts and make Excel, Word, PowerPoint and PDF files.
  Python comes with its standard library, NumPy, pandas, SciPy, scikit-learn, statsmodels, SymPy, openpyxl, python-docx, python-pptx, fpdf2, pypdf and PyArrow.
- **Project search and citations** - Group chats and files in a project with shared instructions. On your own key, models search its files and other chats as they reply, and cite numbered sources that open at the message, passage or PDF page they used.
- **Bring your own keys** - Gemini, OpenAI, Anthropic, Mistral, DeepSeek and OpenRouter. Your keys never reach PolyChat's server.
- **Run local models** - Chat with the models you have pulled in Ollama, fully offline.
- **Attach files** - Images, PDF, Word, PowerPoint, Excel, CSV, JSON, Parquet and text.
- **Create images and video** - Video needs an OpenRouter key, and its price shows first where the model lists one.
- **Search the web** - With your model's own search or your [Firecrawl](https://www.firecrawl.dev) key. [Web search and tools](docs/web-search.md)
- **Tell it once** - Save up to 30 short memories, such as what you do or how you like answers, and your chats know them. They stay in your browser, and free models get them only if you say so.
- **Keep your work** - Export a chat as one HTML page, or back up everything to one file.

Analysis and web search need your own key. Free models run through PolyChat's server, and their providers may review what you send, so don't share private information with them.

See [all features and limits](docs/features.md).

## Quick start

You need Node.js 22.12+, pnpm 11+, a Clerk development application and a Gemini or OpenRouter key.

```bash
pnpm install
cp apps/client/.env.test.example apps/client/.env.test
cp apps/serverless/.env.test.example apps/serverless/.env.test
```

Fill in the two `.env.test` files, then start the client and API:

```bash
pnpm dev:local
```

Open <http://localhost:3000>. The [development guide](docs/development.md) has every variable and the production proxy setup.

To try chat features without a provider key, use the [mock models](docs/development.md#mock-models-try-features-without-a-provider-key).

## Built with

React 19, React Router 8, TypeScript 7, Tailwind CSS 4, the Vercel AI SDK, [Pyodide](https://pyodide.org) (Python on WebAssembly), Clerk, and Hono on AWS Lambda. [Architecture](ARCHITECTURE.md)
