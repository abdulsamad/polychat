import { defineConfig, type Plugin } from 'vite';
import { reactRouter } from '@react-router/dev/vite';
import { reactRouterDevTools } from 'react-router-devtools';
import tsconfigPaths from 'vite-tsconfig-paths';
import { VitePWA } from 'vite-plugin-pwa';
import mkcert from 'vite-plugin-mkcert';
import tailwindcss from '@tailwindcss/vite';

/** Packages the app only imports on demand: Mermaid for a diagram, pdf.js for a project's PDF. */
const onDemandPackage =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:mermaid|pdfjs-dist)[\\/]/;

/** Client chunks that only an on-demand package reaches, by file name. */
const onDemandChunks = new Set<string>();

/**
 * Finds the chunks reached only through an on-demand package's lazy import, so the service worker
 * leaves them out of its precache: they download when first used, not with every install.
 */
const findOnDemandChunks = (): Plugin => ({
  name: 'polychat:find-on-demand-chunks',
  apply: 'build',
  generateBundle(_options, bundle) {
    if (this.environment.name !== 'client') return;

    const chunks = new Map(
      Object.values(bundle).flatMap((output) =>
        output.type === 'chunk' ? [[output.fileName, output] as const] : []
      )
    );
    const imported = new Set(
      [...chunks.values()].flatMap((chunk) => [...chunk.imports, ...chunk.dynamicImports])
    );
    const reached = new Set<string>();
    const visit = (fileName: string) => {
      const chunk = chunks.get(fileName);
      if (!chunk || reached.has(fileName)) return;
      if (chunk.isDynamicEntry && onDemandPackage.test(chunk.facadeModuleId ?? '')) return;
      reached.add(fileName);
      [...chunk.imports, ...chunk.dynamicImports].forEach(visit);
    };

    // Entries, and route modules the router loads by name, are where the app starts.
    for (const chunk of chunks.values()) {
      if (chunk.isEntry || !imported.has(chunk.fileName)) visit(chunk.fileName);
    }
    for (const fileName of chunks.keys()) {
      if (!reached.has(fileName)) onDemandChunks.add(fileName);
    }
  },
});

export default defineConfig({
  plugins: [
    tailwindcss(),
    // reactRouterDevTools({}),
    reactRouter(),
    tsconfigPaths(),
    findOnDemandChunks(),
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
      workbox: {
        // Python is 21 MB that only some chats need, so it is fetched on the first run, and what
        // reads Parquet, or a PDF with a character map, with the first such file.
        globIgnores: [
          '**/node_modules/**/*',
          'python/**',
          'assets/parquet-worker-*',
          'assets/char-maps-*',
        ],
        manifestTransforms: [
          async (entries) => ({
            manifest: entries.filter(({ url }) => !onDemandChunks.has(url)),
            warnings: [],
          }),
        ],
      },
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
