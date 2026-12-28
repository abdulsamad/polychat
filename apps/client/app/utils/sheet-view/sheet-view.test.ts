// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { workbook } from '../python/workbook.test-helper';
import {
  countOn,
  findAt,
  findShown,
  fromSpot,
  getMaxZoom,
  getColumnAxis,
  getFrozen,
  getRowAxis,
  nameCell,
  nameColumn,
  step,
  toSpot,
  zoomSheet,
} from './layout';
import { readFormat } from './number-format';
import createReader from './read';
import { tintColor } from './styles';

const format = (value: number, code: string, is1904 = false) =>
  readFormat(code).number(value, is1904)?.text;

test('numbers are written as Excel writes them', () => {
  for (const [value, code, expected] of [
    [1234.5, '0', '1235'],
    [1234.5, '#,##0.00', '1,234.50'],
    [1234567.891, '#,##0', '1,234,568'],
    [1.005, '0.00', '1.01'],
    [0.1 + 0.2, '0.00', '0.30'],
    [-5, '0.0', '-5.0'],
    [-1234.5, '$#,##0.00', '-$1,234.50'],
    [-1234.5, '"$"#,##0.00_);("$"#,##0.00)', '($1,234.50)'],
    [1234.5, '"$"#,##0.00_);("$"#,##0.00)', '$1,234.50 '],
    [1234.5, '[$\u20ac-407] #,##0.00', '\u20ac 1,234.50'],
    [1234.5, '#,##0.00\\ "kr"', '1,234.50 kr'],
    [0.1234, '0%', '12%'],
    [0.1235, '0.0%', '12.4%'],
    [1.1, '0%', '110%'],
    [5, '000', '005'],
    [5, '0,000', '0,005'],
    [5, '#.##', '5.'],
    [0.5, '#.##', '.5'],
    [0, '#', ''],
    [1500, '0.0,"K"', '1.5K'],
    [2_500_000, '0.0,,"M"', '2.5M'],
    [2_500_000, '#,##0,', '2,500'],
    [5551234567, '(000) 000-0000', '(555) 123-4567'],
    [123456789, '000-00-0000', '123-45-6789'],
    [12345, '0.00E+00', '1.23E+04'],
    [0.00012, '0.00E+00', '1.20E-04'],
    [9.999, '0.0E+0', '1.0E+1'],
    [0, '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', ' - '],
    [3, '0;-0;"none"', '3'],
    [0, '0;-0;"none"', 'none'],
    [-3, '0;-0;"none"', '-3'],
    [7, ';;;', ''],
    [12, '0" days"', '12 days'],
    [123456789012345, '0', '123456789012345'],
  ] as const)
    assert.equal(format(value, code), expected, `${value} as ${code}`);
});

test('a format can ask for a color', () => {
  const red = readFormat('#,##0;[Red]-#,##0');
  assert.deepEqual(red.number(-5, false), { text: '-5', color: '#ff0000' });
  assert.equal(red.number(5, false)?.color, undefined);
});

test('dates and times are written as Excel writes them', () => {
  // 5 January 2026, a Monday, at 14:05:09.
  const at = 46027 + (14 * 3600 + 5 * 60 + 9) / 86_400;
  for (const [value, code, expected] of [
    [at, 'yyyy-mm-dd', '2026-01-05'],
    [at, 'dd/mm/yyyy', '05/01/2026'],
    [at, 'm/d/yy h:mm', '1/5/26 14:05'],
    [at, 'dddd, mmmm d, yyyy', 'Monday, January 5, 2026'],
    [at, '[$-409]d\\-mmm\\-yy', '5-Jan-26'],
    [at, 'mmm yy', 'Jan 26'],
    [at, 'mmmmm', 'J'],
    [at, 'h:mm AM/PM', '2:05 PM'],
    [at, 'hh:mm:ss', '14:05:09'],
    [at, 'mm:ss', '05:09'],
    [at, 'mm:ss.0', '05:09.0'],
    [at, 'h:mm AM/PM m/d/yyyy', '2:05 PM 1/5/2026'],
    // Never the next day.
    [46027.99999999, 'yyyy-mm-dd', '2026-01-05'],
    [46027.99999999, 'd h:mm:ss', '5 23:59:59'],
    [46028 - 1e-11, 'yyyy-mm-dd h:mm', '2026-01-06 0:00'],
    [0.5, 'h:mm AM/PM', '12:00 PM'],
    [1.5, '[h]:mm', '36:00'],
    [0.75, '[mm]:ss', '1080:00'],
    [59.7 / 86_400, '[m]:ss.00', '0:59.70'],
    [119.8 / 86_400, '[mm]:ss.00', '01:59.80'],
    [3599.7 / 86_400, '[h]:mm:ss.000', '0:59:59.700'],
    [0.999999, '[h]:mm:ss', '23:59:59'],
    [1.25 + 59.7 / 86_400, '[h]:mm:ss.0', '30:00:59.7'],
  ] as const)
    assert.equal(format(value, code), expected, `${value} as ${code}`);
  assert.equal(format(1, 'yyyy-mm-dd', true), '1904-01-02');
});

test('what is not known for sure is left to the plain value', () => {
  for (const [value, code] of [
    [5, 'General'],
    [0.5, '# ?/?'],
    [2.5, '# ?/2'],
    [0.25, '# ??/100'],
    [12345, '##0.0E+0'],
    [5, '[>=100]0;0.0'],
    [46027, '[$-407]mmmm'],
    [46027, '[$-F800]dddd, mmmm dd, yyyy'],
    [30, 'yyyy-mm-dd'],
    [-1, 'yyyy-mm-dd'],
    [5, '0 units'],
    [5, '[DBNum1]0'],
    [5, 'x'.repeat(300)],
    [1e300, '0'],
  ] as const)
    assert.equal(format(value, code), undefined, `${value} as ${code}`);
});

const styles = `<numFmts><numFmt numFmtId="170" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="171" formatCode="&quot;ID &quot;@"/></numFmts>
<fonts><font><sz val="11"/><color theme="1"/></font><font><b/><i val="0"/><sz val="22"/><color rgb="FFFFFFFF"/></font><font><sz val="9999"/><color rgb="red;background:url(x)"/></font></fonts>
<fills><fill><patternFill patternType="none"/></fill><fill><patternFill><bgColor rgb="FF000000"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="-0.5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor indexed="10"/></patternFill></fill></fills>
<borders><border><left/><right/><top/><bottom/></border><border><left style="expression(1)"><color rgb="FF00FF00"/></left><right/><top/><bottom style="medium"><color auto="1"/></bottom></border></borders>
<cellStyleXfs><xf numFmtId="9"/></cellStyleXfs>
<cellXfs><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="170" fontId="0" fillId="1" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="171" fontId="2" fillId="3" borderId="0"><alignment horizontal="evil" indent="-4"/></xf></cellXfs>`;

const open = async (...args: Parameters<typeof workbook>) => createReader(workbook(...args));

test('a sheet is read with its values, looks and layout', async () => {
  const { book, readSheet } = await open(
    [
      { name: 'Secret', data: '', state: 'hidden' },
      {
        name: 'Sales',
        before:
          '<sheetViews><sheetView showGridLines="0"><pane xSplit="1" ySplit="2" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="20.7109375"/><col min="2" max="2" width="9" hidden="1"/></cols>',
        data: `<row r="1"><c r="A1" s="2" t="s"><v>0</v></c><c r="B1" s="2"/></row>
<row r="2" ht="30"><c r="A2" s="1"><v>1234.5</v></c><c r="B2" s="3" t="inlineStr"><is><t>7</t></is></c><c r="C2" t="b"><v>1</v></c><c r="D2"/></row>
<row r="4" hidden="1"><c r="A4"><v>0.1</v></c></row>
<row r="5"><c r="A5"><f>SUM(A1:A2)</f></c></row>`,
        after:
          '<mergeCells><mergeCell ref="A1:B1"/><mergeCell ref="C3"/><mergeCell ref="Z9:A1"/><mergeCell ref="evil"/></mergeCells><conditionalFormatting/><customSheetViews><customSheetView><pane xSplit="9" ySplit="9" state="frozen"/></customSheetView></customSheetViews><drawing r:id="x"/>',
      },
    ],
    {
      styles,
      shared: '<si><t>Title</t></si>',
      settings: '<bookViews><workbookView activeTab="1"/></bookViews>',
      theme: `<a:clrScheme>${['000000', 'FFFFFF', '111111', 'EEEEEE', '4472C4', ...'abcdefg'].map((color) => `<a:x><a:srgbClr val="${color}"/></a:x>`).join('')}</a:clrScheme>`,
    }
  );
  assert.deepEqual(book, {
    sheets: [{ name: 'Sales', at: 1, isChart: false }],
    hiddenCount: 1,
    active: 1,
  });
  const sheet = await readSheet(1, false);
  const [first, second, , fifth] = sheet.rows;
  const lookOf = (row: typeof first, at: number) => sheet.looks[row.looks[at]];

  const textsOf = ({ texts }: typeof first) => texts.map((at) => sheet.texts[at]);
  assert.deepEqual(textsOf(first), ['Title', '']);
  const { size, ...title } = lookOf(first, 0);
  assert.equal(Math.round(size), 29);
  assert.deepEqual(title, {
    bold: true,
    italic: false,
    color: '#ffffff',
    fill: '#203864',
    align: 'center',
    valign: 'middle',
    wrap: true,
    indent: 0,
    bottom: '2px solid #000000',
  });
  // An empty cell without a look is left out.
  assert.deepEqual(second.columns, [0, 1, 2]);
  assert.deepEqual(textsOf(second), ['$1,234.50', 'ID 7', 'TRUE']);
  assert.deepEqual(
    Object.values(second.values ?? {}).map((at) => sheet.texts[at]),
    ['1234.5', '7']
  );
  assert.equal(lookOf(second, 0).align, 'right');
  // It names a color, but no pattern to fill with.
  assert.equal(lookOf(second, 0).fill, undefined);
  assert.deepEqual(
    [lookOf(second, 1).size, lookOf(second, 1).color, lookOf(second, 1).fill].map(String),
    [String((11 * 4) / 3), 'undefined', '#ff0000']
  );
  assert.equal(lookOf(second, 2).align, 'center');
  assert.deepEqual(textsOf(fifth), ['=SUM(A1:A2)']);

  assert.deepEqual(sheet.merges, [{ top: 1, bottom: 1, left: 0, right: 1 }]);
  assert.deepEqual([sheet.frozenRows, sheet.frozenColumns, sheet.hasGrid], [2, 1, false]);
  assert.deepEqual([sheet.hasDrawings, sheet.hasRuleColors, sheet.isWhole], [true, true, true]);
  assert.deepEqual([sheet.lastRow, sheet.lastColumn], [5, 2]);
  assert.equal(sheet.rowHeights.get(2), 40);
  assert.equal(sheet.rowHeights.get(4), 0);
  assert.deepEqual(
    sheet.columnWidths.map(({ width }) => width),
    [145, 0]
  );
});

test('a sheet that says little about itself still opens', async () => {
  const { book, readSheet } = await open([{ name: 'a', data: '<row><c><v>5</v></c></row>' }]);
  assert.equal(book.active, 0);
  const sheet = await readSheet(0, false);
  assert.equal(sheet.texts[sheet.rows[0].texts[0]], '5');
  assert.deepEqual([sheet.rowHeight, sheet.columnWidth], [20, 64]);
  await assert.rejects(readSheet(7, false));
});

test('a sheet past the limit is cut at a whole row and says so', async () => {
  const data = Array.from(
    { length: 60_000 },
    (_, at) =>
      `<row r="${at + 1}"><c r="A${at + 1}"><v>${at}</v></c><c r="B${at + 1}"><v>1</v></c></row>`
  ).join('');
  const { readSheet } = await open([{ name: 'a', data }]);
  const sheet = await readSheet(0, true);
  assert.equal(sheet.isWhole, false);
  assert.ok(sheet.lastRow > 10_000 && sheet.lastRow < 60_000);
  assert.ok(sheet.rows.every(({ columns }) => columns.length === 2));
});

test('a file made to be too much is kept in bounds', async () => {
  const { readSheet } = await open([
    {
      name: 'a',
      before:
        '<sheetViews><sheetView><pane xSplit="1e9" ySplit="-5" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="1e99" defaultColWidth="NaN"/><cols><col min="1" max="99999999" width="1e99"/><col min="-3" max="2" width="1"/></cols>',
      data: '<row r="1"><c r="B1"><v>1</v></c><c r="A1"><v>2</v></c><c r="ZZZ1"><v>3</v></c></row><row r="1048576"><c r="XFD1048576"><v>1</v></c></row><row r="1"><c r="A1"><v>9</v></c></row>',
      after: `<mergeCells>${'<mergeCell ref="A1:XFD1048576"/>'.repeat(20_000)}</mergeCells>`,
    },
  ]);
  const sheet = await readSheet(0, false);
  assert.equal(sheet.merges.length, 10_000);
  assert.deepEqual(sheet.rows[0].columns, [1]);
  assert.equal(sheet.columnWidths.length, 1);
  const rows = getRowAxis(sheet);
  const columns = getColumnAxis(sheet);
  assert.ok(rows[countOn(rows)] <= 15_000_000 && columns[countOn(columns)] <= 15_000_000);
  assert.equal(getFrozen(columns, sheet.frozenColumns, 1_000), 0);
});

test('text that repeats is kept once, and what formats make of it has a limit', async () => {
  const long = 'x'.repeat(32_767);
  const cells = (count: number, style: number) =>
    Array.from({ length: count }, () => `<row><c t="s" s="${style}"><v>0</v></c></row>`).join('');
  const { readSheet } = await open(
    [
      { name: 'a', data: cells(5_000, 0) },
      {
        name: 'b',
        data: Array.from(
          { length: 2_000 },
          (_, at) => `<row><c t="inlineStr" s="1"><is><t>${at}${'y'.repeat(200)}</t></is></c></row>`
        ).join(''),
      },
      {
        name: 'c',
        data: `<row>${Array.from(
          { length: 16_384 },
          (_, at) => `<c t="inlineStr" s="1"><is><t>${at}${'y'.repeat(200)}</t></is></c>`
        ).join('')}</row>`,
      },
    ],
    {
      shared: `<si><t>${long}</t></si>`,
      styles: `<numFmts><numFmt numFmtId="170" formatCode="${'@'.repeat(255)}"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs>`,
    }
  );
  const same = await readSheet(0, false);
  assert.deepEqual([same.rows.length, same.texts.length, same.isWhole], [5_000, 2, true]);
  const grown = await readSheet(1, false);
  assert.equal(grown.isWhole, false);
  assert.ok(grown.texts.every((text) => text.length <= 32_767));
  assert.ok(grown.texts.reduce((all, text) => all + text.length, 0) < 25_000_000);
  // All in one row, where the limit has to hold too.
  const row = await readSheet(2, false);
  assert.equal(row.isWhole, false);
  assert.ok(row.texts.reduce((all, text) => all + text.length, 0) < 25_000_000);
  const [{ columns, texts, looks }] = row.rows;
  assert.ok(columns.length > 0 && columns.length < 16_384);
  assert.deepEqual([texts.length, looks.length], [columns.length, columns.length]);
});

test('dates stay dates in a workbook full of leftover styles, or it says so', async () => {
  const openWith = (leftover: number) =>
    open([{ name: 'a', data: '<row><c s="1"><v>46027</v></c></row>' }], {
      styles: `<cellStyleXfs>${'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyFont="0"/>'.repeat(leftover)}</cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>`,
    });
  const read = await (await openWith(40_000)).readSheet(0, false);
  assert.notEqual(read.texts[read.rows[0].texts[0]], '46027');
  assert.equal(read.isMissingStyles, false);
  const cut = await (await openWith(160_000)).readSheet(0, false);
  assert.equal(cut.texts[cut.rows[0].texts[0]], '46027');
  assert.equal(cut.isMissingStyles, true);
});

test('text in a hidden column makes no row higher', async () => {
  const long = 'word '.repeat(40);
  const { readSheet } = await open(
    ['', ' hidden="1"'].map((hidden, at) => ({
      name: `${at}`,
      before: `<cols><col min="2" max="2" width="9"${hidden}/></cols>`,
      data: `<row r="1"><c r="A1"><v>1</v></c><c r="B1" s="1" t="inlineStr"><is><t>${long}</t></is></c></row>`,
    })),
    {
      styles:
        '<cellXfs><xf numFmtId="0"/><xf numFmtId="0"><alignment wrapText="1"/></xf></cellXfs>',
    }
  );
  assert.ok((await readSheet(0, false)).rowHeights.get(1)! > 100);
  assert.equal((await readSheet(1, false)).rowHeights.get(1), undefined);
});

test('a gradient is filled with its first color', async () => {
  const { readSheet } = await open(
    [{ name: 'a', data: '<row><c s="1" t="inlineStr"><is><t>Title</t></is></c></row>' }],
    {
      styles:
        '<fills><fill/><fill><gradientFill degree="90"><stop position="0"><color rgb="FF203864"/></stop><stop position="1"><color rgb="FFFFFFFF"/></stop></gradientFill></fill></fills><cellXfs><xf numFmtId="0"/><xf numFmtId="0" fillId="1"/></cellXfs>',
    }
  );
  const { rows, looks } = await readSheet(0, false);
  assert.equal(looks[rows[0].looks[0]].fill, '#203864');
});

test('panes frozen on a scrolled sheet count from where it was scrolled to', async () => {
  const frozen = async (view: string, split: string) => {
    const { readSheet } = await open([
      {
        name: 'a',
        before: `<sheetViews><sheetView ${view}><pane ${split} state="frozen"/></sheetView></sheetViews>`,
        data: '<row><c><v>1</v></c></row>',
      },
    ]);
    const { frozenRows, frozenColumns } = await readSheet(0, false);
    return [frozenRows, frozenColumns];
  };
  assert.deepEqual(await frozen('topLeftCell="A4"', 'ySplit="1"'), [4, 0]);
  assert.deepEqual(await frozen('topLeftCell="C4"', 'xSplit="1"'), [0, 3]);
  assert.deepEqual(await frozen('', 'xSplit="1" ySplit="2"'), [2, 1]);
});

test('the layout finds, names and steps over cells', () => {
  assert.deepEqual([0, 25, 26, 701, 702, 16_383].map(nameColumn), [
    'A',
    'Z',
    'AA',
    'ZZ',
    'AAA',
    'XFD',
  ]);
  assert.equal(nameCell(14, 2), 'C14');
  const axis = Float64Array.from([0, 10, 10, 30, 40]);
  assert.deepEqual(
    [0, 9, 10, 29, 30, 99].map((at) => findAt(axis, at)),
    [0, 0, 2, 2, 3, 3]
  );
  assert.equal(step(axis, 0, 1), 2);
  assert.equal(step(axis, 2, -1), 0);
  assert.equal(step(axis, 3, 1), 3);
  assert.equal(getFrozen(axis, 2, 100), 2);
  const hidden = Float64Array.from([0, 0, 0, 10, 20, 20]);
  assert.deepEqual([findShown(hidden, 0, 1), findShown(hidden, 4, -1)], [2, 3]);
  assert.equal(findShown(hidden, 3, 1), 3);
  assert.equal(findShown(Float64Array.from([0, 0, 0]), 0, 1), 0);
});

test('a zoomed sheet keeps its cells, hidden rows and the spot being looked at', async () => {
  const { readSheet } = await open([
    {
      name: 'a',
      data: '<row r="1" ht="30"/><row r="2" hidden="1"/><row r="3"><c><v>1</v></c></row>',
    },
  ]);
  const sheet = await readSheet(0, false);
  const twice = zoomSheet(sheet, 2);
  assert.equal(zoomSheet(sheet, 1), sheet);
  assert.equal(twice.rows, sheet.rows);
  assert.deepEqual([...getRowAxis(twice).slice(0, 4)], [0, 80, 80, 120]);
  assert.equal(twice.looks[0].size, sheet.looks[0].size * 2);
  const spot = toSpot(getRowAxis(sheet), 50);
  assert.deepEqual(spot, { at: 2, part: 0.5 });
  assert.equal(fromSpot(getRowAxis(twice), spot), 100);
  assert.equal(getMaxZoom(getRowAxis(sheet), getColumnAxis(sheet)), 3);
  assert.equal(getMaxZoom(Float64Array.from([0, 15_000_000]), Float64Array.from([0, 10])), 1);
});

test('a tint makes a color lighter or darker', () => {
  assert.equal(tintColor('4472c4', 0), '4472c4');
  assert.equal(tintColor('000000', 0.5), '808080');
  assert.equal(tintColor('ffffff', -0.25), 'bfbfbf');
  // As Excel's own picker shows them: accent 1, lighter 80% and darker 25%.
  assert.equal(tintColor('4472c4', 0.8), 'dae3f3');
  assert.equal(tintColor('4472c4', -0.25), '2f5597');
});
