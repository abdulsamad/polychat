// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutAtRow, readSheet, readSpreadsheet } from './spreadsheet';
import { workbook, zip } from './workbook.test-helper';

const styles =
  '<numFmts><numFmt numFmtId="164" formatCode="[Red]&quot;day&quot; 0.0"/><numFmt numFmtId="165" formatCode="dd\\-mmm\\-yy"/><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="20"/></cellXfs>';

test('cells read as Excel shows them', async () => {
  const bytes = workbook(
    [
      {
        name: 'Q1 &amp; Q2',
        data: `<row r="1"><c r="A1" t="s"><v>1</v></c><c r="C1" t="s"><v>0</v></c></row>
<row r="4"><c r="A4" t="inlineStr"><is><t>x</t></is></c><c r="B4" s="1"><v>46027</v></c><c r="C4" s="3"><v>46027.5</v></c></row>
<row r="5"><c r="A5" s="2"><v>0.30000000000000004</v></c><c r="B5" t="b"><v>1</v></c><c r="C5" t="e"><v>#DIV/0!</v></c></row>
<row r="6"><c r="A6" s="4"><v>1.5</v></c><c r="B6" s="5"><v>0.75</v></c><c r="C6"><f>SUM(A1:A2)</f></c></row>
<row r="7"><c r="A7" s="1"/></row>
<row r="40"><c r="A40"><f>1+1</f><v>2</v></c></row>`,
      },
    ],
    {
      styles,
      shared:
        '<si><r><t>rich </t></r><r><t>&quot;text&quot;</t></r><rPh><t>no</t></rPh></si><si><t>a,b</t></si>',
    }
  );
  const { text, isWhole } = await readSpreadsheet(bytes, 4_000);
  assert.equal(
    text,
    `Sheet "Q1 & Q2" (A1:C9):
"a,b",,"rich ""text"""


x,2026-01-05,2026-01-05 12:00:00
0.3,TRUE,#DIV/0!
36:00:00,18:00:00,=SUM(A1:A2)
[33 empty rows]
2`
  );
  assert.ok(isWhole);
});

test('old Mac workbooks count days from 1904', async () => {
  const data = '<row><c s="1"><v>1</v></c></row>';
  const bytes = workbook([{ name: 'a', data }], {
    styles,
    settings: '<workbookPr date1904="1"/>',
  });
  assert.match((await readSpreadsheet(bytes, 500)).text, /1904-01-02/);
});

test('sheets share the room, and what is left out is said', async () => {
  const data = Array.from({ length: 5_000 }, (_, at) => `<row><c><v>${at}</v></c></row>`).join('');
  const bytes = workbook([
    { name: 'Big', data },
    { name: 'Second', data },
    { name: 'None', data: '' },
    { name: 'Secret', data: '<row><c><v>777</v></c></row>', state: 'hidden' },
  ]);
  const { text, isWhole } = await readSpreadsheet(bytes, 2_000);
  assert.ok(text.length < 2_200 && !isWhole);
  assert.match(text, /"Big"[^]*\[more rows\][^]*"Second"[^]*\[more rows\][^]*"None"[^]*\[empty\]/);
  assert.match(text, /Hidden sheets, not shown: "Secret"$/);
  assert.ok(!text.includes('777'));
});

test('a file that unpacks to far more than its size is read only at its start', async () => {
  const bytes = workbook([
    { name: 'a', data: `<row><c><v>1</v></c></row>${' '.repeat(300_000_000)}` },
  ]);
  assert.ok(bytes.length < 400_000);
  const started = performance.now();
  const { text, isWhole } = await readSpreadsheet(bytes, 4_000);
  assert.ok(performance.now() - started < 1_000);
  assert.match(text, /:\n1\n\[more rows\]$/);
  assert.equal(isWhole, false);
});

test('odd addresses and unclosed tags cost nothing', async () => {
  const data = `<row r="99999999"><c r="ZZZ1"><v>1</v></c><c r="A1"><v>2</v></c></row><row${'<c'.repeat(50_000)}`;
  const { text } = await readSpreadsheet(workbook([{ name: 'a', data }]), 4_000);
  assert.match(text, /\n2/);
});

test('what is not a workbook is refused', async () => {
  for (const bytes of [
    new Uint8Array(),
    new Uint8Array(500),
    new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, ...new Array(600).fill(0)]),
    zip({ 'word/document.xml': '<a/>' }),
    workbook([{ name: 'a', data: '' }]).slice(300),
  ]) {
    await assert.rejects(readSpreadsheet(bytes, 100));
  }
});

test('crafted styles and unclosed sections are read quickly', async () => {
  const started = performance.now();
  const sheets = [
    { name: 'a', data: `<row><c s="0"><v>5</v></c></row>${'<![CDATA['.repeat(100_000)}` },
  ];
  const formats = `<numFmts>${`<numFmt numFmtId="200" formatCode="${'['.repeat(100_000)}"/>`.repeat(10)}</numFmts><cellXfs><xf numFmtId="200"/></cellXfs>`;
  await readSpreadsheet(workbook(sheets, { styles: formats }), 4_000);
  await readSpreadsheet(workbook(sheets, { styles: '<![CDATA['.repeat(100_000) }), 4_000);
  assert.ok(performance.now() - started < 1_000);
});

test('shared text is found deep in its file, and said to be missing when it is not there', async () => {
  const shared = `${'<si><t>filler text</t></si>'.repeat(200_000)}<si><t>Deep_x000D_</t></si>`;
  const at = (index: number) => [{ name: 'a', data: `<row><c t="s"><v>${index}</v></c></row>` }];
  const found = await readSpreadsheet(workbook(at(200_000), { shared }), 4_000);
  assert.match(found.text, /\n"Deep\r"$/);
  assert.ok(found.isWhole);
  const missing = await readSpreadsheet(workbook(at(9), { shared: '<si><t>x</t></si>' }), 4_000);
  assert.match(missing.text, /\[text not shown\]\n\[more rows\]$/);
  assert.equal(missing.isWhole, false);
});

test('an empty result stays empty, and a far cell does not fill the text with commas', async () => {
  const data =
    '<row><c r="A1" t="str"><f>IF(1,"")</f><v></v></c><c r="B1"><v>1</v></c><c r="XFD1"><v>2</v></c></row><row><c><v>3</v></c></row>';
  const { text } = await readSpreadsheet(workbook([{ name: 'a', data }]), 4_000);
  assert.match(text, /:\n,1,\[16381 empty columns\],2\n3$/);
});

test('a formula that was never worked out is shown as the formula', async () => {
  // openpyxl writes an empty value and no type.
  const data = '<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*2</f><v></v></c></row>';
  const bytes = workbook([{ name: 'a', data }]);
  assert.match((await readSpreadsheet(bytes, 4_000)).text, /:\n2,=A1\*2$/);
  const { rows } = await readSheet(bytes);
  assert.deepEqual(rows[0].cells.get(1), { text: '=A1*2', type: 'formula' });
});

test('a phone reads less of a big sheet, and says how much', async () => {
  const data = '<row><c><v>1</v></c><c><v>2</v></c></row>'.repeat(120_000);
  const bytes = workbook([{ name: 'a', data }]);
  const whole = await readSheet(bytes);
  assert.deepEqual([whole.rows.length, whole.share], [120_000, 1]);
  const part = await readSheet(bytes, undefined, true);
  assert.ok(part.rows.length > 50_000 && part.rows.length < 80_000);
  assert.ok(Math.abs(part.share - part.rows.length / 120_000) < 0.01);
});

test('the sheet to open is the visible one with the most rows of several cells', async () => {
  const sheet = (rows: number, cells: number) =>
    Array.from({ length: rows }, () => `<row>${'<c><v>1</v></c>'.repeat(cells)}</row>`).join('');
  const bytes = workbook([
    { name: 'Cover', data: sheet(40, 1) },
    { name: 'Hidden', data: sheet(300, 3), state: 'hidden' },
    { name: 'Small', data: sheet(10, 3) },
    // Longer than what is read of each sheet to choose.
    { name: 'Data', data: sheet(5_000, 2) },
    { name: 'Data 2', data: sheet(2_000, 2) },
  ]);
  const found = await readSheet(bytes);
  assert.deepEqual([found.index, found.rows.length, found.share], [3, 5_000, 1]);
  assert.equal((await readSheet(bytes, 0)).index, 0);
  const plain = workbook([
    { name: 'a', data: '' },
    { name: 'b', data: sheet(3, 1) },
  ]);
  assert.equal((await readSheet(plain)).index, 1);
});

test('the text never passes its limit, whatever the sheets are called', async () => {
  const sheets = Array.from({ length: 45 }, (_, at) => ({
    name: `${at} ${'n'.repeat(90)}`,
    data: '<row><c><v>1</v></c></row>'.repeat(100),
    state: at % 2 ? 'hidden' : 'visible',
  }));
  for (const limit of [200, 700, 4_000]) {
    const { text } = await readSpreadsheet(workbook(sheets), limit);
    assert.ok(text.length <= limit);
  }
});

test('many large sheets do not hold up the page', async () => {
  const data = Array.from(
    { length: 60_000 },
    (_, at) => `<row><c><v>${at}</v></c><c><v>1</v></c></row>`
  );
  const sheets = Array.from({ length: 10 }, (_, at) => ({ name: `${at}`, data: data.join('') }));
  const bytes = workbook(sheets);
  const started = performance.now();
  await readSpreadsheet(bytes, 400_000);
  assert.ok(performance.now() - started < 3_000, `${performance.now() - started} ms`);
});

test('one long shared text repeated along a row is cut at the limit', async () => {
  const cells = '<c t="s"><v>0</v></c>'.repeat(4_000);
  const shared = `<si><t>${'"'.repeat(900_000)}</t></si>`;
  const bytes = workbook([{ name: 'a', data: `<row>${cells}</row>` }], { shared });
  const started = performance.now();
  const { text, isWhole } = await readSpreadsheet(bytes, 4_000);
  assert.ok(performance.now() - started < 1_000);
  assert.ok(text.length <= 4_000 && !isWhole);
});

test('a far-off cell in every row does not hold up the page', async () => {
  const data = '<row><c r="XFD1"><v>1</v></c></row>'.repeat(3_000);
  const sheets = Array.from({ length: 14 }, (_, at) => ({ name: `s${at}`, data }));
  const started = performance.now();
  await readSpreadsheet(workbook(sheets), 4_000);
  assert.ok(performance.now() - started < 5_000);
});

test('shared text and names may hold a raw >', async () => {
  const texts = Array.from({ length: 6_000 }, (_, at) => `row ${at} a > b then more`);
  const shared = texts.map((text) => `<si><t>${text}</t></si>`).join('');
  const data = texts.map((_, at) => `<row><c t="s"><v>${at}</v></c></row>`).join('');
  const { text } = await readSpreadsheet(workbook([{ name: 'A>B', data }], { shared }), 400_000);
  assert.match(text, /A>B/);
  assert.deepEqual(
    text.split('\n').filter((line) => line.includes('then more')),
    texts
  );
});

test('a preview ends on a whole row, unless that would leave much of it out', () => {
  const rows = 'name,day\r\nLena,17.11.25\r\n'.repeat(4);
  const whole = rows.slice(0, 73);
  assert.ok(whole.endsWith('17.11.25'));
  // The limit falls on the line break itself, right after it, or in the next row.
  for (const limit of [74, 75, 80]) assert.equal(cutAtRow(rows, limit), whole);
  assert.equal(cutAtRow(rows, rows.length), rows);
  assert.equal(cutAtRow('no,line,break', 5), 'no,li');
  for (const limit of [0, 1, 3])
    assert.equal(cutAtRow('\n\nabc', limit), '\n\nabc'.slice(0, limit));
  // A title must not be all that is left of a wide sheet, nor 3,000 characters of a long one go.
  const wide = `Report\n${'column,'.repeat(60)}\n1`;
  assert.equal(cutAtRow(wide, 200).length, 200);
  assert.equal(cutAtRow(`${'x'.repeat(8_500)}\n${'y'.repeat(5_000)}`, 10_000).length, 10_000);
  assert.equal(cutAtRow(`${'x'.repeat(9_500)}\n${'y'.repeat(5_000)}`, 10_000).length, 9_500);
});

test('a cut sheet ends on a whole row', async () => {
  const data = Array.from(
    { length: 500 },
    (_, at) => `<row><c><v>${100_000 + at}</v></c><c><v>${200_000 + at}</v></c></row>`
  ).join('');
  for (const limit of [500, 501, 505, 510]) {
    const { text, isWhole } = await readSpreadsheet(workbook([{ name: 'a', data }]), limit);
    assert.ok(!isWhole && text.length <= limit);
    assert.match(text, /\n(1\d{5}),(2\d{5})\n\[more rows\]$/);
  }
});
