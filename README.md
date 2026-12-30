<div align="center">

<img src="apps/client/public/512x512.png" alt="PolyChat logo" width="96" height="96">

# PolyChat

**One app for Gemini, GPT, Claude, Mistral, DeepSeek and local Ollama models.**<br>
Start free or bring your own API keys. Your chats stay in your browser.

[![Try the PolyChat live demo](https://img.shields.io/badge/try_it-live_demo-6554d9?style=for-the-badge&labelColor=2d2a4a)](https://polychat.abdulsamad.dev)
[![Compare up to 8 models](https://img.shields.io/badge/compare-up_to_8_models-6554d9?style=for-the-badge&labelColor=2d2a4a)](docs/features.md)
[![Python runs in your browser](https://img.shields.io/badge/Python-in_your_browser-6554d9?style=for-the-badge&labelColor=2d2a4a&logo=python&logoColor=white)](docs/features.md)

[Features](docs/features.md) · [Run it locally](#quick-start) · [Architecture](ARCHITECTURE.md)

![PolyChat in 30 seconds: chat with any model, generate images and video, then compare models in a blind vote](docs/media/polychat-launch.gif)

</div>

## Features

- **Compare models** - Send one prompt to up to eight models side by side, vote blind and keep a local leaderboard.
- **Bring your own keys** - Keys stay in your browser and requests go straight to the provider. [How keys are protected](docs/keys-and-privacy.md)
- **Run local models** - Chat with the models you have pulled in Ollama, fully offline.
- **Analyze data** - Models run Python in a sandbox in your browser, draw charts and make Excel, Word, PowerPoint and PDF files.
  Python comes with its standard library, NumPy, pandas, SciPy, scikit-learn, statsmodels, SymPy, openpyxl, python-docx, python-pptx, fpdf2, pypdf and PyArrow.
- **Attach files** - Images, PDF, Word, PowerPoint, Excel, CSV, JSON, Parquet and text.
- **Create images and video** - Video needs an OpenRouter key, and its price shows first where the model lists one.
- **Search the web** - With your model's own search or your [Firecrawl](https://www.firecrawl.dev) key. [Web search and tools](docs/web-search.md)
- **Tell it once** - Save up to 30 short memories, such as what you do or how you like answers, and your chats know them. They stay in your browser, and free models get them only if you say so.
- **Group chats in projects** - Keep chats about one subject together, with instructions and files they all share. On your own key, models can search a project's files and other chats, and link what they used.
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

React 19, React Router 8, TypeScript 7, Tailwind CSS 4, the Vercel AI SDK, Clerk, and Hono on AWS Lambda. [Architecture](ARCHITECTURE.md)
