// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cutFile } from '../data-check/limits';
import createCsvReader from './read-csv';
import type { SheetData } from './types';

const open = async (text: string | Uint8Array, isTouch = false, size?: number) => {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  return (await createCsvReader(bytes, size)).readSheet(0, isTouch);
};
const textsOf = ({ rows, texts }: SheetData) => rows.map((row) => row.texts.map((at) => texts[at]));

test('every cell stays as it is written', async () => {
  const sheet = await open(
    'code,amount,when,note\n00123,1.50,01/02/2026,"a, ""b"""\n00124,1e5,,12345678901234567890\n'
  );
  assert.deepEqual(textsOf(sheet), [
    ['code', 'amount', 'when', 'note'],
    ['00123', '1.50', '01/02/2026', 'a, "b"'],
    ['00124', '1e5', '12345678901234567890'],
  ]);
  assert.deepEqual(sheet.rows[2].columns, [0, 1, 3]);
  assert.deepEqual([sheet.frozenRows, sheet.lastRow, sheet.lastColumn], [1, 3, 3]);
  assert.ok(sheet.isWhole);
  const alignOf = (row: number, at: number) => sheet.looks[sheet.rows[row].looks[at]].align;
  assert.deepEqual([alignOf(1, 1), alignOf(1, 2), alignOf(1, 3)], ['right', 'left', 'left']);
  assert.ok(sheet.looks[sheet.rows[0].looks[0]].bold);
  // Its number may be rounded nowhere.
  assert.ok(sheet.looks.every(({ isGeneral }) => !isGeneral));
});

test('rows are numbered as in the check, with other separators and lines above', async () => {
  const sheet = await open('sep=;\nReport\n\nname;amount\nAnn;1,5\nBen;2,5\nCat;3,5\n');
  assert.deepEqual(
    sheet.rows.map(({ number }) => number),
    [2, 4, 5, 6, 7]
  );
  assert.equal(sheet.frozenRows, 4);
  assert.deepEqual(textsOf(sheet)[2], ['Ann', '1,5']);
});

test('a table without headings has nothing frozen', async () => {
  const sheet = await open('1,2\n3,4\n5,6\n');
  assert.equal(sheet.frozenRows, 0);
  assert.ok(sheet.rows.every(({ looks }) => looks.every((look) => !sheet.looks[look].bold)));
});

test('an empty file has no rows, and another kind of file is refused', async () => {
  assert.equal((await open('')).rows.length, 0);
  assert.equal((await open('\n\n')).rows.length, 0);
  await assert.rejects(open('PK\u0003\u0004 a workbook'));
  await assert.rejects(open('<html><table></table></html>'));
});

test('a large file is cut at a whole row, and says so', async () => {
  const text = 'a,b,c,d\n' + '1,2,3,4\n'.repeat(200_000);
  const sheet = await open(text);
  assert.deepEqual([sheet.isWhole, sheet.rows.length], [false, 125_000]);
  assert.equal((await open(text, true)).rows.length, 25_000);
  assert.ok(sheet.rows.every(({ columns }) => columns.length === 4));

  const lines = `a,b\n${`x,${'y'.repeat(1_000)}\n`.repeat(3_000)}`;
  const long = await open(lines.slice(0, 2_000_500), false, lines.length);
  assert.equal(long.isWhole, false);
  assert.equal(long.rows[long.rows.length - 1].columns.length, 2);
  assert.ok(
    (await open(`a\n${'z'.repeat(100_000)}`)).texts.every(({ length }) => length <= 32_767)
  );
});

test('a cut inside a cell in quotes leaves no pieces of it as rows', async () => {
  const whole = 'name,note\nAnn,"fine\ntoo"\nBen,ok\n';
  const sheet = await open(`${whole}Cat,"Great, really.\nBought, in May\nfor 30`, false, 10_000);
  assert.deepEqual(textsOf(sheet), [
    ['name', 'note'],
    ['Ann', 'fine\ntoo'],
    ['Ben', 'ok'],
  ]);
  assert.deepEqual([sheet.isWhole, sheet.doubts?.openQuote], [false, undefined]);
  // Without a cut, the quote is the file's own mistake.
  const broken = await open(`${whole}Cat,"Great\nDan,x\n`);
  assert.equal(broken.rows.length, 5);
  assert.equal(broken.doubts?.openQuote, 4);
});

test('it says what may be wrong with how the file was read', async () => {
  const fine = await open('name,amount\nAnn,1\nBen,2\n');
  assert.deepEqual(fine.doubts, {
    hasCutCells: false,
    isUnsureEncoding: false,
    openQuote: undefined,
    longRows: 0,
  });
  const long = await open(`name,amount\nAnn,1\nBen,2,3\nCat,4\nDan,${'z'.repeat(40_000)}\n`);
  assert.deepEqual([long.doubts?.longRows, long.doubts?.hasCutCells], [1, true]);
  // As R writes row names, which is no mistake.
  assert.equal((await open('x,y\na,1,2\nb,3,4\nc,5,6\n')).doubts?.longRows, 0);
  const russian = new Uint8Array([0xc8, 0xec, 0xff, 44, 0xc3, 0xee, 0xe4, 10, 0xc0, 44, 49, 10]);
  assert.equal((await open(russian)).doubts?.isUnsureEncoding, true);
});

test('a number is never cut, wherever it stands', async () => {
  const sheet = await open(
    'Account;1234567890123\n\nname;n;m\nAnn;1;2\nBen;3;\t\t1234567890\nCat;5;"\n12"\n'
  );
  const lookOf = (row: number, at: number) => sheet.looks[sheet.rows[row].looks[at]];
  assert.ok(lookOf(0, 1).isNumber);
  assert.ok(lookOf(2, 1).isNumber);
  // A tab or a line break is drawn as text is.
  assert.ok(!lookOf(3, 2).isNumber);
  assert.ok(!lookOf(4, 2).isNumber);
});

test('only the start of a large file is handed over, with the size of it all', async () => {
  const text = 'a,b\n1,2\n3,4\n';
  const blob = cutFile(new Blob([text]), 6);
  assert.deepEqual([await (blob.file as Blob).text(), blob.size], [text.slice(0, 6), 12]);
  for (const written of [text, `${text}5`, `${text}56`]) {
    const url = `data:text/csv;base64,${btoa(written)}`;
    const cut = cutFile(url, 7);
    assert.equal(atob((cut.file as string).split(',')[1]), written.slice(0, 6));
    assert.equal(cut.size, written.length);
    assert.deepEqual(cutFile(url, written.length), { file: url, size: written.length });
  }
});
