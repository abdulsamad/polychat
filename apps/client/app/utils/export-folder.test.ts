/*
 * Run from the repo root:
 * apps/client/node_modules/.bin/esbuild apps/client/app/utils/export-folder.test.ts --bundle \
 *   --platform=node --format=esm --outfile=/tmp/export-folder.test.mjs && \
 *   node --test /tmp/export-folder.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanFileName, getFolderLink, nameFolderFiles } from './export-folder';

test('a name keeps its letters in any script', () => {
  for (const name of ['notes.pdf', 'Budget 2026 #1 (50%).xlsx', '\u0628\u062d\u062b.pdf', 'README'])
    assert.equal(cleanFileName(name), name);
});

test('a name can never leave the folder or be refused by a system', () => {
  assert.equal(cleanFileName('../../etc/passwd'), '_.._etc_passwd');
  assert.equal(cleanFileName('C:\\temp\\a.pdf'), 'C__temp_a.pdf');
  assert.equal(cleanFileName('what?*.csv'), 'what__.csv');
  assert.equal(cleanFileName('CON.txt'), '_CON.txt');
  assert.equal(cleanFileName('nul'), '_nul');
  assert.equal(cleanFileName('console.txt'), 'console.txt');
  assert.equal(cleanFileName('notes.pdf. . '), 'notes.pdf');
  assert.equal(cleanFileName('a\u0000b\n.pdf'), 'ab.pdf');
  assert.equal(cleanFileName('invoice\u202efdp.exe'), 'invoicefdp.exe');
  assert.equal(cleanFileName('a\ud800.pdf'), 'a.pdf');
  for (const name of ['', '..', ' . ']) assert.equal(cleanFileName(name), 'file');
});

test('a long name is cut between characters and keeps its extension', () => {
  const name = cleanFileName(`${'\u{1f600}'.repeat(300)}.pdf`);
  assert.ok(new TextEncoder().encode(name).length <= 200);
  assert.match(name, /^\u{1f600}+\.pdf$/u);
});

test('files of one name get a number, and the same file is there once', () => {
  const files = [
    { name: 'a.csv', dataUrl: 'one' },
    { name: 'A.csv', dataUrl: 'two' },
    { name: 'a (2).csv', dataUrl: 'three' },
    { name: 'a.csv', dataUrl: 'one' },
    { name: 'a.csv', dataUrl: 'four' },
    { name: 'a.csv', dataUrl: 'four' },
    { name: 'x/y.csv', dataUrl: 'five' },
    { name: 'x:y.csv', dataUrl: 'six' },
  ];
  const names = nameFolderFiles(files);
  assert.deepEqual(
    files.map((file) => names.get(file)),
    [
      'a.csv',
      'A (2).csv',
      'a (2) (2).csv',
      'a.csv',
      'a (3).csv',
      'a (3).csv',
      'x_y.csv',
      'x_y (2).csv',
    ]
  );
});

test('only files that can run nothing are linked', () => {
  assert.equal(getFolderLink('50% #1?.pdf'), 'files/50%25%20%231%3F.pdf');
  assert.equal(getFolderLink('Data.XLSX'), 'files/Data.XLSX');
  for (const name of ['a.html', 'a.svg', 'a.xml', 'a.pdf.html', 'a.md', 'pdf', 'a.js', 'a.exe'])
    assert.equal(getFolderLink(name), undefined);
});
