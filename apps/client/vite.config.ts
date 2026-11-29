import { defineConfig } from 'vite';
import { reactRouter } from '@react-router/dev/vite';
import { reactRouterDevTools } from 'react-router-devtools';
import tsconfigPaths from 'vite-tsconfig-paths';
import { VitePWA } from 'vite-plugin-pwa';
import mkcert from 'vite-plugin-mkcert';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    // reactRouterDevTools({}),
    reactRouter(),
    tsconfigPaths(),
    VitePWA({
      registerType: 'autoUpdate',
      outDir: 'build/client',
      devOptions: {
        enabled: true,
      },
      // The manifest is a prerendered route (app/routes/manifest.ts) built from the shared site
      // constants, so the plugin no longer writes it. Its icons (the *x*.png files) are still
      // precached, as the plugin did for the manifest it used to write.
      manifest: false,
      includeAssets: ['favicon.ico', '*x*.png'],
    }),
    // mkcert(),
  ],
  optimizeDeps: {
    // recharts is only imported lazily (suite reports), so pre-bundle it to avoid a dev reload.
    include: ['react-syntax-highlighter/dist/cjs/styles/prism', 'recharts'],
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
});
