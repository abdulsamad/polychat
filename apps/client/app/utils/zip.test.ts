/*
 * Run from the repo root:
 * apps/client/node_modules/.bin/esbuild apps/client/app/utils/zip.test.ts --bundle --platform=node \
 *   --format=esm --outfile=/tmp/zip.test.mjs && node --test /tmp/zip.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createZip } from './zip';

test('another program opens it, with names in any script and the same name again', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'zip-'));
  try {
    const files = [
      { name: 'products.csv', bytes: new TextEncoder().encode('a,b\n1,2\n') },
      { name: 'products.csv', bytes: new Uint8Array([0, 255, 1]) },
      { name: 'Products.csv', bytes: new Uint8Array([7]) },
      { name: '\u00e9t\u00e9.txt', bytes: new Uint8Array() },
    ];
    const path = join(folder, 'all.zip');
    writeFileSync(path, new Uint8Array(await createZip(files).arrayBuffer()));
    const out = join(folder, 'out');
    // It checks every checksum.
    const list = execFileSync(
      'python3',
      [
        '-I',
        '-c',
        'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nz.extractall(sys.argv[2])\nprint("|".join(ascii(n) for n in z.namelist()))',
        path,
        out,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(
      list.trim(),
      "'products.csv'|'products (2).csv'|'Products (3).csv'|'\\xe9t\\xe9.txt'"
    );
    assert.equal(readFileSync(join(out, 'products.csv'), 'utf8'), 'a,b\n1,2\n');
    assert.deepEqual([...readFileSync(join(out, 'products (2).csv'))], [0, 255, 1]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
