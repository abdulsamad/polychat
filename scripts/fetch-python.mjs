// Downloads the Python runtime the app hosts (Pyodide, NumPy, pandas and the libraries code can
// import) into the client's public folder, checking every file against python/files.json, which the
// app reads too. Files already there are kept.
//   node scripts/fetch-python.mjs            fetch what is missing
//   node scripts/fetch-python.mjs --update   write the hashes again, after changing the version
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = dirname(fileURLToPath(import.meta.url));
const client = join(scripts, '../apps/client');
const manifestPath = join(client, 'app/utils/python/files.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const { version, files, libraryFiles, libraries } = manifest;
const target = join(client, 'public/python', version);
const isUpdate = process.argv.includes('--update');

const describe = (bytes) => ({
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});

/** Pyodide's own files unless the manifest names another address. */
const download = async ({
  name,
  url = `https://cdn.jsdelivr.net/pyodide/v${version}/full/${name}`,
}) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not download ${url}: ${error.message}`);
    }
  }
};

await mkdir(target, { recursive: true });

const fetchFile = async (file) => {
  const path = join(target, file.name);
  const existing = await readFile(path).catch(() => null);
  if (!isUpdate && existing && describe(existing).sha256 === file.sha256) return file;

  const bytes = await download(file);
  const actual = describe(bytes);
  if (!isUpdate && actual.sha256 !== file.sha256) {
    throw new Error(`${file.name} does not match its hash in python/files.json`);
  }
  // Renamed into place, so an interrupted run never leaves half a file.
  await writeFile(`${path}.part`, bytes);
  await rename(`${path}.part`, path);
  return { ...file, ...actual };
};

const [fetched, fetchedLibraries] = await Promise.all(
  [files, libraryFiles].map((list) => Promise.all(list.map(fetchFile)))
);

if (isUpdate) {
  await writeFile(
    manifestPath,
    `${JSON.stringify({ version, files: fetched, libraryFiles: fetchedLibraries, libraries }, null, 2)}\n`
  );
}
const all = [...fetched, ...fetchedLibraries];
const megabytes = all.reduce((total, { size }) => total + size, 0) / 1e6;
console.log(`Python ${version}: ${all.length} files, ${megabytes.toFixed(1)} MB`);
