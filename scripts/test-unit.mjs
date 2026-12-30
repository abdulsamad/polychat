// Bundles every *.test.ts of the repo and runs them with node's test runner:
//   pnpm test
// Name part of a path to run only the files that match:
//   pnpm test chat-queue file-urls
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/serverless/package.json'));
const esbuild = require('esbuild');

const named = process.argv.slice(2);
const files = [
  'apps/client/app',
  'apps/serverless/src',
  'packages/utils/src',
  'packages/utils/tests',
]
  .flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true }).map((file) => join(folder, file))
  )
  .filter((file) => file.endsWith('.test.ts'))
  .filter((file) => !named.length || named.some((name) => file.includes(name)))
  .sort();

if (!files.length) {
  console.error('No test files found.');
  process.exit(1);
}

/** Vite's `?raw` imports: the file as text. */
const raw = {
  name: 'raw',
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({
      path: join(resolveDir, path.replace(/\?raw$/, '')),
      namespace: 'raw',
    }));
    build.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path }) => ({
      contents: readFileSync(path, 'utf8'),
      loader: 'text',
    }));
  },
};

const outdir = mkdtempSync(join(tmpdir(), 'polychat-unit-'));
try {
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: files,
    bundle: true,
    platform: 'node',
    format: 'esm',
    outbase: '.',
    outdir,
    outExtension: { '.js': '.mjs' },
    tsconfig: 'apps/client/tsconfig.json',
    external: ['node:*'],
    // As in development, so the key `mock` gives the scripted models.
    define: { 'import.meta.env': '{"DEV":true}' },
    loader: { '.css': 'empty', '.svg': 'dataurl' },
    plugins: [raw],
    // Some packages still call require, which ES modules don't have.
    banner: {
      js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);",
    },
    logLevel: 'warning',
  });
  // Some tests read files of the repo by their path from its root.
  const { status } = spawnSync(
    process.execPath,
    ['--test', ...files.map((file) => join(outdir, file.replace(/\.ts$/, '.mjs')))],
    { cwd: root, stdio: 'inherit' }
  );
  process.exitCode = status ?? 1;
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
