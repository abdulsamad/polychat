// Checks that the last production build has nothing of the mock models (packages/utils/src/mock-model.ts):
//   pnpm build && node scripts/check-no-mock.mjs
// It then bundles the same code with the mock let in and must find it, or the check proves nothing.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'packages/utils/src/mock-model.ts'), 'utf8');
const marker = source.match(/MOCK_MARKER = '(\w+)'/)?.[1];

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
if (!marker) fail('MOCK_MARKER was not found in mock-model.ts.');

for (const folder of ['apps/client/build', 'apps/serverless/dist']) {
  const path = join(root, folder);
  const files = existsSync(path)
    ? readdirSync(path, { recursive: true })
        .map((file) => join(path, file))
        .filter((file) => statSync(file).isFile())
    : [];
  if (!files.some((file) => file.endsWith('.js'))) fail(`${folder} has no build. Run pnpm build.`);
  const found = files.filter((file) => readFileSync(file).includes(marker));
  if (found.length) fail(`The mock models are in the production build:\n${found.join('\n')}`);
  console.log(`${folder}: ${files.length} files, no mock models.`);
}

const client = join(root, 'apps/client');
const load = (name) =>
  import(pathToFileURL(createRequire(join(client, 'package.json')).resolve(name)).href);
const { build } = await load('vite');
const { default: tsconfigPaths } = await load('vite-tsconfig-paths');

const hasMock = async (isDev) => {
  const result = await build({
    root: client,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    plugins: [tsconfigPaths()],
    define: isDev ? { 'import.meta.env.DEV': 'true' } : {},
    build: {
      write: false,
      rolldownOptions: {
        input: join(client, 'app/utils/byok-providers.ts'),
        preserveEntrySignatures: 'strict',
      },
    },
  });
  return [result]
    .flat()
    .flatMap(({ output }) => output)
    .some((file) => String(file.code ?? file.source).includes(marker));
};
if (await hasMock(false)) fail('The mock models are in a production bundle of byok-providers.ts.');
if (!(await hasMock(true))) fail('The mock was let in but not found, so this check is broken.');
console.log('Let in on purpose, the mock models are found.');
