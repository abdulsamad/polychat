import { defineConfig } from 'vite';
import { reactRouter } from '@react-router/dev/vite';
import { reactRouterDevTools } from 'react-router-devtools';
import tsconfigPaths from 'vite-tsconfig-paths';
import { VitePWA } from 'vite-plugin-pwa';
import mkcert from 'vite-plugin-mkcert';
import tailwindcss from '@tailwindcss/vite';

import { findPageFiles, offlineOptions } from './offline-build.ts';

export default defineConfig({
  plugins: [
    tailwindcss(),
    // reactRouterDevTools({}),
    reactRouter(),
    tsconfigPaths(),
    findPageFiles(),
    VitePWA(offlineOptions),
    // mkcert(),
  ],
  optimizeDeps: {
    // Only imported lazily (suite reports, mock models, the providers' code), so pre-bundle them to
    // avoid a dev reload.
    include: [
      'recharts',
      'ai/test',
      'ai',
      '@ai-sdk/anthropic',
      '@ai-sdk/deepseek',
      '@ai-sdk/google',
      '@ai-sdk/mistral',
      '@ai-sdk/openai',
      '@ai-sdk/openai-compatible',
      '@openrouter/ai-sdk-provider',
    ],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    sourcemap: false,
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            // On its own, so the frame that draws diagrams for exports doesn't load app code with it.
            codeSplitting: {
              groups: [{ name: 'preload-helper', test: /vite[\\/]preload-helper/ }],
            },
          },
        },
      },
    },
  },
});
