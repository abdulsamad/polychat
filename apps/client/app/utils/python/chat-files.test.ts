// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS } from 'utils';
import { isDrawableImage, XLSX_MEDIA_TYPE } from '@/utils';
import {
  collectPythonFiles,
  describeDataFile,
  getRunnablePythonNote,
  safeName,
  sendSpreadsheetsAsText,
} from './chat-files';
import { describeResult, pythonChartSchema, sandboxMessageSchema } from './results';
import { workbook } from './workbook.test-helper';

const file = (id: string, name: string, text: string, mediaType = 'text/csv') => ({
  id,
  name,
  mediaType,
  size: text.length,
  dataUrl: `data:${mediaType};base64,${Buffer.from(text).toString('base64')}`,
});

test('data files get names that never hide each other, and other files are left out', () => {
  const { files, names } = collectPythonFiles([
    { imageAttachments: [file('1', 'sales.csv', 'a'), file('2', 'photo.png', 'x', 'image/png')] },
    { fileAttachments: [file('3', 'sales.csv', 'b')] },
    {
      imageAttachments: [
        file('4', 'sales.csv', 'a'),
        file('5', '../up/x.json', '{}', 'application/json'),
      ],
    },
  ]);
  assert.deepEqual(
    files.map(({ name }) => name),
    ['sales.csv', 'sales-2.csv', '..-up-x.json']
  );
  assert.deepEqual(Object.fromEntries(names), {
    1: 'sales.csv',
    3: 'sales-2.csv',
    4: 'sales.csv',
    5: '..-up-x.json',
  });
});

test('no file name can stand for a folder', () => {
  const { files } = collectPythonFiles([
    { imageAttachments: ['..', '.', '', '/'].map((name, id) => file(`${id}`, name, name)) },
  ]);
  for (const { name } of files) assert.match(name, /[^./]/);
});

test('with Python the model sees how a file starts; without, all of it', async () => {
  const long = file('1', 'long.csv', `é${'x'.repeat(9_000)}END`);
  const preview = await describeDataFile(long, 'long-2.csv');
  assert.match(preview, /long-2\.csv.*Python can open it.*Only its first 4,000/s);
  assert.ok(preview.includes('é') && !preview.includes('END'));
  assert.match(await describeDataFile(long), /Its content:.*END/s);
});

test('a chart must fit its series, and scatter needs numbers across', () => {
  const chart = {
    kind: 'bar',
    title: '',
    x: 'a',
    series: ['b'],
    rows: [
      ['x', 1],
      ['y', null],
    ],
  };
  assert.ok(pythonChartSchema.safeParse(chart).success);
  for (const bad of [
    { ...chart, rows: [['x', 1, 2]] },
    { ...chart, rows: [['x', 'text']] },
    { ...chart, rows: [['x', Infinity]] },
    { ...chart, kind: 'scatter' },
    { ...chart, kind: 'funnel' },
    { ...chart, rows: Array.from({ length: 1001 }, () => ['x', 1]) },
  ]) {
    assert.equal(pythonChartSchema.safeParse(bad).success, false);
  }
});

test('each new kind is taken only in the shape it is drawn from', () => {
  const base = { title: '', x: 'a', series: ['b'] };
  const box = ['x', 9, 1, 2, 3, 4, 5, 6, 7];
  const band = { of: 0, low: 'lo', high: 'hi' };
  const fits = (chart: object) => pythonChartSchema.safeParse({ ...base, ...chart }).success;
  for (const good of [
    { kind: 'barh', rows: [['x', 1]], unit: '$', targets: [{ label: 'Goal', value: 2 }] },
    { kind: 'stacked', rows: [['x', -1]] },
    { kind: 'stacked100', rows: [['x', 1]] },
    { kind: 'line', rows: [['x', 1, 0, 2]], band },
    {
      kind: 'histogram',
      rows: [
        [0, 1, 4],
        [1, 2, 0],
      ],
    },
    { kind: 'box', rows: [box], outliers: [[0, 1]] },
    { kind: 'heatmap', series: Array(30).fill('b'), rows: [['x', ...Array(30).fill(null)]] },
  ]) {
    assert.ok(fits(good), JSON.stringify(good));
  }
  for (const bad of [
    { kind: 'barh', rows: Array(51).fill(['x', 1]) },
    { kind: 'bar', series: Array(7).fill('b'), rows: [['x', 1, 1, 1, 1, 1, 1, 1]] },
    { kind: 'stacked100', rows: [['x', -1]] },
    { kind: 'line', rows: [['x', 1]], band },
    { kind: 'line', rows: [['x', 1, 0, 2]], band: { ...band, of: 1 } },
    { kind: 'bar', rows: [['x', 1, 0, 2]], band },
    {
      kind: 'histogram',
      rows: [
        [0, 1, 4],
        [2, 3, 1],
      ],
    },
    { kind: 'histogram', rows: [[1, 0, 4]] },
    { kind: 'histogram', rows: [[0, 1, -4]] },
    { kind: 'box', rows: [box.toReversed()] },
    { kind: 'box', rows: [box.slice(0, 8)] },
    { kind: 'box', rows: [box], outliers: [[1, 1]] },
    { kind: 'box', rows: [box], outliers: Array(301).fill([0, 1]) },
    { kind: 'bar', rows: [['x', 1]], outliers: [[0, 1]] },
    { kind: 'heatmap', rows: Array(41).fill(['x', 1]) },
    { kind: 'heatmap', rows: [['x', 1]], targets: [{ label: 'a', value: 1 }] },
    { kind: 'bar', rows: [['x', 1]], targets: Array(4).fill({ label: 'a', value: 1 }) },
    { kind: 'bar', rows: [['x', 1]], unit: 'x'.repeat(21) },
  ]) {
    assert.equal(fits(bad), false, JSON.stringify(bad).slice(0, 200));
  }
});

test('a long list is refused before its items are read', () => {
  const chart = { kind: 'bar', title: '', x: 'a', series: ['b'] };
  let reads = 0;
  const rows = new Proxy(new Array(1_000_000), {
    get: (target, key) => {
      if (key !== 'length') reads += 1;
      return Reflect.get(target, key);
    },
  });
  assert.equal(pythonChartSchema.safeParse({ ...chart, rows }).success, false);
  assert.ok(reads < 10);
  const files = Array.from({ length: 21 }, () => ({ name: 'a', bytes: new ArrayBuffer(1) }));
  const result = { type: 'result', id: '1', json: '{}' };
  assert.ok(sandboxMessageSchema.safeParse({ ...result, files: files.slice(1) }).success);
  assert.equal(sandboxMessageSchema.safeParse({ ...result, files }).success, false);
});

test('numbers that would freeze an axis are flattened or refused', () => {
  const chart = { kind: 'line', title: '', x: 'a', series: ['b'] };
  const parsed = pythonChartSchema.parse({ ...chart, rows: [[5e-324, 1]] });
  assert.deepEqual(parsed.rows, [[0, 1]]);
  assert.equal(pythonChartSchema.safeParse({ ...chart, rows: [[1e308, 1]] }).success, false);
});

test('a damaged file and a disguised name do no harm', async () => {
  const bad = { ...file('1', 'x.csv', ''), dataUrl: 'data:text/csv;base64,%%%' };
  assert.match(await describeDataFile(bad, 'x.csv'), /damaged/);
  assert.equal(safeName('../a\u202efdp.exe'), '..-a-fdp.exe');
});

test('only plain pictures are drawn, whatever the attachment claims', () => {
  const png = { mediaType: 'image/png', dataUrl: 'data:image/png;base64,AA' };
  assert.ok(isDrawableImage(png));
  assert.ok(isDrawableImage({ mediaType: 'image/jpg', dataUrl: 'data:image/jpg;base64,AA' }));
  assert.equal(isDrawableImage({ ...png, dataUrl: 'data:image/svg+xml;base64,AA' }), false);
  assert.equal(isDrawableImage({ ...png, mediaType: 'image/svg+xml' }), false);
});

test('the model reads both ends of a long output', () => {
  const text = describeResult({ output: `START${'x'.repeat(20_000)}END` });
  assert.ok(text.length < 8_200 && text.includes('START') && text.endsWith('END'));
  assert.match(describeResult({}), /printed nothing/);
  assert.equal(describeResult({ note: 'No font' }), 'Shown to the user as a warning: No font');
  assert.equal(describeResult({ output: '\n   a  b\n0  1  2\n' }), 'Output:\n   a  b\n0  1  2');
});

test('the note for models that cannot run Python names the files as Run does', () => {
  const latest = [file('2', 'sales.csv', 'b')];
  const found = collectPythonFiles([
    { imageAttachments: [file('1', 'sales.csv', 'a')] },
    { imageAttachments: latest },
  ]);
  const note = getRunnablePythonNote(found, latest);
  assert.match(note, /has "sales\.csv", "sales-2\.csv"\./);
  assert.match(note, /The "sales\.csv" attached to this message is "sales-2\.csv" there/);
  assert.match(note, /show_chart\(data, kind/);
});

const sheet = (id: string, name = 'book.xlsx') => {
  const bytes = workbook([{ name: 'Sales', data: '<row><c><v>42</v></c></row>'.repeat(3_000) }]);
  return {
    ...file(id, name, '', XLSX_MEDIA_TYPE),
    size: bytes.length,
    dataUrl: `data:${XLSX_MEDIA_TYPE};base64,${Buffer.from(bytes).toString('base64')}`,
  };
};

test('a spreadsheet reaches models as text, by the name Python opens it by', async () => {
  const text = await describeDataFile(sheet('1'), 'book-2.xlsx');
  assert.match(text, /book-2\.xlsx.*Python can open it.*Only the start of its sheets/);
  assert.match(text, /Sheet "Sales"[^]*42/);
  assert.ok(text.length < 4_500);
});

test('free models get the start of a spreadsheet, never the file', async () => {
  const csv = file('2', 'a.csv', 'a');
  const [first] = (await sendSpreadsheetsAsText([
    { role: 'user', content: 'Total?', imageAttachments: [sheet('1'), csv] },
  ]))!;
  assert.deepEqual(first.imageAttachments, [csv]);
  assert.match(first.content, /book\.xlsx[^]*42[^]*\n\nTotal\?$/);
});

test('spreadsheet text stays within what the server takes', async () => {
  const long = 'x'.repeat(MAX_CHAT_MESSAGE_CHARS - 2_000);
  const attached = { role: 'user' as const, content: long, imageAttachments: [sheet('1')] };
  const sent = (await sendSpreadsheetsAsText([
    { role: 'user', content: long },
    { role: 'assistant', content: 'yes' },
    { role: 'user', content: 'x'.repeat(4_000) },
    { role: 'assistant', content: 'ok' },
    attached,
  ]))!;
  assert.ok(sent.every(({ content }) => content.length <= MAX_CHAT_MESSAGE_CHARS));
  assert.ok(sent.reduce((sum, { content }) => sum + content.length, 0) <= MAX_CHAT_CONTENT_CHARS);
  assert.equal(sent[0].role, 'user');
  assert.equal(
    await sendSpreadsheetsAsText([{ ...attached, content: 'x'.repeat(MAX_CHAT_MESSAGE_CHARS) }]),
    undefined
  );
});
