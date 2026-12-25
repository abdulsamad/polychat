// Bundle with esbuild, then run node's test runner (see ../chat-context.test.ts for the command).
// What Python does with the watch and the choice of steps is checked by the saved-reports part of
// scripts/test-python.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store';
import { workbook as buildWorkbook } from '../python/workbook.test-helper';
import { getCandidates, type FinishedRun } from './choose';
import { isMoreLost } from './compare';
import { describeFacts, getFactTables } from './facts';
import { findFixedDates, findOldNumbers, isDateStale } from './fixed';
import { MAX_SAVED_REPORTS } from './limits';
import {
  addReport,
  deleteReport,
  findEarlier,
  getFreeName,
  markRun,
  renameReport,
  replaceReport,
  restoreReport,
  SavedReportsError,
} from './list';
import { matchFiles, nameRoles } from './match';
import { canBecomeReport, cutName, getReportToSave } from './prepare';
import { CannotSaveError, proveReport } from './prove';
import { readFileFacts } from './read-file';
import { getRunInput, reviewFiles, runReport, type ChosenFile } from './review';
import { askAboutResults, copyableResults, explainError, runSteps, type RunCode } from './run';
import { parseSavedList, parseSavedReport, type SavedReport } from './schema';
import { findStrings, isFirstLook } from './strings';
import { readTables, type ReadRequest } from './tables';
import { getPickCode, READ_WATCH, type Watched } from './watch';
import type { Difference } from './words';

const done = (code: string, more: Partial<FinishedRun> = {}): FinishedRun => ({
  code,
  status: 'done',
  ...more,
});
const failed = (code: string, error: string): FinishedRun => ({
  code,
  status: 'failed',
  error: `Traceback (most recent call last):\n  File "run-1.py", line 2, in <module>\n${error}`,
});

// The reader without its worker, which node has none of.
let isTouch = false;
globalThis.window = { matchMedia: () => ({ matches: isTouch }) } as unknown as typeof window;
let isWorking = true;
globalThis.Worker = class {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  postMessage(request: ReadRequest) {
    if (isWorking) void readTables(request).then((data) => this.onmessage?.({ data }));
    else setTimeout(() => this.onerror?.());
  }
  terminate() {}
} as unknown as typeof Worker;

const mediaTypes = {
  csv: 'text/csv',
  json: 'application/json',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const toFile = (name: string, content: string | Uint8Array): ImageAttachment => {
  const mediaType = mediaTypes[name.split('.').pop() as keyof typeof mediaTypes];
  const bytes = Buffer.from(content as string);
  return {
    id: name,
    name,
    mediaType,
    size: bytes.length,
    dataUrl: `data:${mediaType};base64,${bytes.toString('base64')}`,
  };
};

/** Python that prints what it is told to, and says it saw this. */
const python =
  (
    watched: Partial<Watched> = {},
    outputs: Record<string, string | { error: string }> = {}
  ): RunCode =>
  async (code) => {
    if (code === READ_WATCH)
      return {
        output: JSON.stringify({
          opened: [],
          used: [],
          picked: null,
          notes: [],
          sources: [],
          ...watched,
        }),
      };
    const answer = outputs[code] ?? '';
    return typeof answer === 'string' ? { output: answer } : answer;
  };
const reads = (...files: ImageAttachment[]) => files.map(({ name }) => name);
const chat = (...files: ImageAttachment[]) =>
  [{ id: '1', imageAttachments: files }, { id: '2' }] as unknown as IMessage[];
const thread = { id: 'chat', metadata: { name: 'October' } };

const save = async (
  code: string,
  files: ImageAttachment[],
  watched: Partial<Watched> = {}
): Promise<SavedReport> => {
  const from = getReportToSave([done(code)], chat(...files), thread, '2')!;
  const proven = await proveReport(from, python({ opened: reads(...files), ...watched }));
  const report = parseSavedReport({ id: 'r', name: 'R', createdAt: 1, ...proven });
  assert.ok(report, 'what is saved can be read back');
  return report;
};
const pick = async (report: SavedReport, ...files: ImageAttachment[]): Promise<ChosenFile[]> =>
  Promise.all(
    files.map(async (attachment, at) => ({
      attachment,
      facts: await readFileFacts(
        attachment,
        report.steps.map(({ code }) => code),
        { expected: report.files[at] }
      ),
    }))
  );
const said = (differences: readonly Difference[]) =>
  differences.map(({ level, title }) => `${level}: ${title}`);

type Cells = (string | number)[];
const toCsv = (rows: Cells[], heading = 'Date,Region,Status,Total') =>
  [heading, ...rows.map((cells) => cells.join(','))].join('\n');
const orders = (month: string, count = 40): Cells[] =>
  Array.from({ length: count }, (_, at) => [
    `2025-${month}-${String(1 + (at % 28)).padStart(2, '0')}`,
    ['North', 'South', 'East'][at % 3],
    at % 8 ? 'Paid' : 'Open',
    (60 + ((at * 37 + Number(month)) % 80) + 0.25).toFixed(2),
  ]);
const change = (rows: Cells[], edit: (cells: Cells, at: number) => unknown) =>
  rows.map((cells, at) => {
    const next = [...cells];
    edit(next, at);
    return next;
  });
const october = toFile('oct.csv', toCsv(orders('10')));
const paid = 'd = pd.read_csv("oct.csv")\nprint(d[d["Status"] == "Paid"]["Total"].sum())';
/** What is said about a second month, before it runs. */
const review = async (
  next: Cells[] | string,
  { code = paid, first = october }: { code?: string; first?: ImageAttachment } = {}
) => {
  const report = await save(code, [first]);
  const text = typeof next === 'string' ? next : toCsv(next);
  return said(reviewFiles(report, await pick(report, toFile('nov.csv', text))));
};

test('an ordinary next month says nothing, and shows its facts', async () => {
  assert.deepEqual(await review(orders('11')), []);
  assert.deepEqual(await review(orders('11', 90)), [], 'twice as many rows are a fact');
  assert.deepEqual(await review(orders('11', 28)), []);
  const signs = change(orders('11'), (cells, at) => at % 5 || (cells[3] = at % 10 ? '-20' : '0'));
  const report = await save(paid, [october]);
  const [{ facts }] = await pick(report, toFile('nov.csv', toCsv(signs)));
  assert.equal(describeFacts(facts!), '40 rows, Nov 1, 2025 to Nov 28, 2025');
  const [{ lines }] = getFactTables(report.files[0], facts!, []);
  assert.deepEqual(
    lines.map(({ label }) => label),
    ['Rows', 'Date', 'Total', 'Status']
  );
  const [, , total, status] = lines;
  assert.match(
    total.now.join(),
    /^total [\d,.]+,average [\d.]+,largest [\d.]+,4 zero,4 below zero$/
  );
  assert.match(total.before.join(), /^total [\d,.]+,average [\d.]+,largest [\d.]+$/);
  assert.deepEqual(status.now, ['2 different values', 'Paid: 35', 'Open: 5']);
  assert.deepEqual(status.before, ['2 different values', 'Paid: 35'], 'only words from the code');
});

test('new columns and new values are shown, and only the marked line is marked', async () => {
  const next = orders('11').map((cells, at) => [
    ...cells.slice(0, 2),
    at % 2 ? 'Paid' : 'Void',
    '9999',
    at,
  ]);
  const report = await save(paid, [october]);
  const picks = await pick(report, toFile('n.csv', toCsv(next, 'Date,Region,Status,Total,Tip')));
  const [{ lines }] = getFactTables(report.files[0], picks[0].facts!, reviewFiles(report, picks));
  assert.deepEqual(
    lines.map(({ label, isMarked }) => [label, isMarked]),
    [
      ['Rows', false],
      ['Date', false],
      ['Total', true],
      ['Tip', false],
      ['Status', false],
    ]
  );
  assert.deepEqual(lines[3].before, ['Not there']);
  assert.ok(lines[4].now.includes('Void: 20'));
});

test('a column that is gone, renamed or respelled', async () => {
  const table = (heading: string) => review(toCsv(orders('11'), heading));
  assert.deepEqual(await table('Date,Region,Status,Total sales'), ['warn: "Total" is missing']);
  assert.deepEqual(await table('Date,Region,Status,TOTAL '), [
    'warn: "TOTAL " is written another way',
  ]);
  assert.deepEqual(await table('Date,Area,Status,Total'), [], 'the code never used it');
  assert.deepEqual(await review('Item,Cost\nTea,2\nRye,3\nBun,4'), [
    'warn: None of the columns the report uses are here',
  ]);
});

test('a missing column is taken for a new one only when their names are alike', async () => {
  const report = await save(paid, [october]);
  const rows = orders('11').map(([date, region, status, total]) => [
    total,
    date,
    region,
    status,
    1,
  ]);
  const detail = async (heading: string) => {
    const next = toFile('n.csv', toCsv(rows, `${heading},Date,Region,Status,Extra`));
    return reviewFiles(report, await pick(report, next))[0].detail;
  };
  assert.match((await detail('Total sales'))!, /may be "Total sales" now/);
  assert.doesNotMatch((await detail('Metal'))!, /Metal/, 'a few letters in common');
});

test('cells are held against how the first file wrote them', async () => {
  const total = (edit: (value: string, at: number) => string) =>
    review(change(orders('11'), (cells, at) => (cells[3] = edit(String(cells[3]), at))));
  assert.deepEqual(await total((value, at) => (at % 10 ? value : 'n/k')), [
    'warn: 4 cells in "Total" may be read wrong',
  ]);
  assert.deepEqual(await total((value) => `$${value}`), ['warn: "Total" may be read wrong']);
  assert.deepEqual(await total(() => ''), ['warn: "Total" is empty']);
  assert.deepEqual(await total((value, at) => (at % 10 ? value : '')), [
    'warn: 4 cells in "Total" are blank',
  ]);
  const withBlank = toFile('oct.csv', toCsv(change(orders('10'), (c, at) => at || (c[3] = ''))));
  assert.deepEqual(
    await review(
      change(orders('11'), (c, at) => at % 10 || (c[3] = '')),
      { first: withBlank }
    ),
    [],
    'the first file had one too'
  );
  const dollars = toFile(
    'oct.csv',
    toCsv(change(orders('10'), (cells) => (cells[3] = `$${cells[3]}`)))
  );
  assert.deepEqual(await review(orders('11'), { first: dollars }), [], 'plain is always fine');

  const dates = (rows: Cells[], order: number[]) =>
    change(rows, (cells) => {
      const parts = String(cells[0]).split('-');
      cells[0] = order.map((at) => parts[at]).join('/');
    });
  const first = toFile('oct.csv', toCsv(dates(orders('10'), [2, 1, 0])));
  assert.deepEqual(await review(dates(orders('11'), [2, 1, 0]), { first }), []);
  assert.deepEqual(await review(dates(orders('11'), [1, 2, 0]), { first }), [
    'warn: Days and months changed places in "Date"',
  ]);
});

test('a point where the first file had a decimal comma, and the other way round', async () => {
  const semicolon = (rows: Cells[], write: (value: string, at: number) => string) =>
    toCsv(change(rows, (cells, at) => (cells[3] = write(String(cells[3]), at))))
      .replaceAll(',', ';')
      .replaceAll('_', ',');
  const comma = (value: string) => value.replace('.', '_');
  const told = (first: (value: string, at: number) => string, next: typeof first) =>
    review(semicolon(orders('11'), next), {
      first: toFile('oct.csv', semicolon(orders('10'), first)),
    });
  const wrong = ['warn: "Total" may be read wrong'];
  const asIs = (value: string) => value;
  assert.deepEqual(await told(comma, comma), []);
  assert.deepEqual(await told(comma, asIs), wrong);
  assert.deepEqual(await told(asIs, comma), wrong);
  assert.deepEqual(
    await told(
      (value) => `${comma(value)} \u20ac`,
      (value) => `${value} \u20ac`
    ),
    wrong,
    'behind a currency sign too'
  );
  const whole = (value: string) => String(Math.round(Number(value)));
  assert.deepEqual(await told(whole, asIs), [], 'whole numbers say nothing of it');
  assert.deepEqual(await told(comma, whole), []);
  const thousands = (value: string, at: number) => (at % 9 ? comma(value) : '1.100');
  assert.deepEqual(await told(comma, thousands), [], '1.100 can be eleven hundred');
  const both = (value: string, at: number) => (at % 2 ? value : comma(value));
  assert.deepEqual(await told(both, asIs), [], 'the first file had both');
});

test('a value the first file did not have, where the code goes by the words', async () => {
  const withNew = (rows: Cells[], column: number) =>
    change(rows, (cells, at) => at % 9 || (cells[column] = 'Newcomer'));
  assert.deepEqual(await review(withNew(orders('11'), 2)), [
    'warn: "Status" has 3 different values, not 2',
  ]);
  assert.deepEqual(await review(withNew(orders('11'), 1)), [], 'the code names no region');
  assert.deepEqual(await review(change(orders('11'), (cells) => (cells[2] = 'Paid'))), []);
});

test('far fewer or more days than the first file', async () => {
  const until = (day: number, month = '11') =>
    orders(month, 84).filter(([date]) => Number(String(date).slice(-2)) <= day);
  assert.deepEqual(await review(until(20)), [
    'warn: This file covers fewer days than the first one',
  ]);
  assert.deepEqual(await review(until(21)), []);
  assert.deepEqual(await review([...until(20, '10'), ...until(28)]), [
    'warn: This file covers more days than the first one',
  ]);
  const few = orders('11').filter((_, at) => [0, 9, 18, 27].includes(at));
  assert.deepEqual(await review(few), [], 'a quiet month still goes from start to end');
  const days = (count: number) => toCsv(until(count));
  assert.deepEqual(await review(days(2), { first: toFile('oct.csv', days(4)) }), []);
});

test('something listed twice in the table that rows are looked up in', async () => {
  const sales = (month: string) => toFile(`sales-${month}.csv`, toCsv(orders(month)));
  const regions = (...names: string[]) =>
    toFile(
      'regions.csv',
      toCsv(
        names.map((name, at) => [name, `Boss ${at}`]),
        'Region,Boss'
      )
    );
  const code =
    'a = pd.read_csv("sales-10.csv")\nb = pd.read_csv("regions.csv")\na.merge(b, on="Region")["Total"]';
  const merged: Partial<Watched> = {
    notes: [{ kind: 'merge-left', names: ['Region'], rows: [40, 3], lost: [0, 0], more: 0 }],
  };
  const files = [sales('10'), regions('North', 'South', 'East')];
  const say = async (list: ImageAttachment, watched = merged) => {
    const report = await save(code, files, watched);
    return said(reviewFiles(report, await pick(report, sales('11'), list)));
  };
  const twice = regions('North', 'South', 'East', 'South');
  assert.deepEqual(await say(regions('North', 'South', 'East', 'West')), []);
  assert.deepEqual(await say(twice), ['warn: regions.csv: "South" is in "Region" more than once']);
  assert.deepEqual(await say(twice, {}), [], 'the code never looked it up');
  const kept = await save(code, files, merged);
  assert.deepEqual(
    kept.files.map(({ tables }) => tables[0].columns.filter(({ isKey }) => isKey).length),
    [0, 1]
  );
});

test('which steps only look at the file', () => {
  const read = 'd = pd.read_csv("a.csv")\n';
  const looks = ['print(d.shape)\nprint(d.dtypes)', 'print(d.head().to_string())', 'd.head()'];
  for (const code of [...looks, 'print("Blank:", d.isna().sum())'])
    assert.ok(isFirstLook(read + code), code);
  const results = [
    'print(d.head())\nprint("Rows", len(d))',
    'print(d.sort_values("Total").head())',
    'd["Total"].sum()',
    'e = d',
  ];
  for (const code of results) assert.ok(!isFirstLook(read + code), code);
  assert.ok(!isFirstLook('print(top.head())'), 'made in an earlier step');
});

test('an average counts as far off from 4 times', async () => {
  const times = (factor: number) =>
    review(orders('10').map((cells) => [...cells.slice(0, 3), Number(cells[3]) * factor]));
  assert.deepEqual(await times(3.9), []);
  assert.deepEqual(await times(1 / 3.9), []);
  assert.match((await times(4.01))[0], /"Total" are about 4 times higher/);
  assert.match((await times(1 / 4.01))[0], /"Total" are about 4 times lower/);
});

test('money in and out that nearly cancels is not far off, unless its unit changed', async () => {
  const statement = (month: string, salary: number, spent: number, factor = 1) =>
    orders(month).map((cells, at) => [
      ...cells.slice(0, 3),
      (at ? -spent - (at % 9) : salary) * factor,
    ]);
  const first = toFile('oct.csv', toCsv(statement('10', 2900, 70)));
  assert.deepEqual(await review(statement('11', 2900, 60), { first }), []);
  assert.match(
    (await review(statement('11', 2900, 70, 100), { first }))[0],
    /"Total" are about 100 times higher/
  );
});

test('a long piece of code is read at once', () => {
  const line = 'd["Total"] = round(float(str(d["Total"]).strip()), 2)\nprint("Total", len(d))\n';
  const start = performance.now();
  findStrings(line.repeat(1_200));
  assert.ok(performance.now() - start < 1_000);
});

test('a word from the code that is gone counts from 5 rows', async () => {
  const without = (rows: number) =>
    review(
      change(orders('11'), (cells) => (cells[2] = 'Settled')),
      {
        first: toFile(
          'oct.csv',
          toCsv(change(orders('10'), (cells, at) => (cells[2] = at < rows ? 'Paid' : 'Open')))
        ),
      }
    );
  assert.deepEqual(await without(4), []);
  assert.deepEqual(await without(5), ['warn: "Paid" isn\'t in "Status"']);
});

test('repeated rows count from 1 in 10, or by their IDs', async () => {
  const repeat = (rows: Cells[], count: number) => [...rows, ...rows.slice(0, count)];
  assert.deepEqual(await review(repeat(orders('11'), 4)), []);
  assert.deepEqual(await review(repeat(orders('11'), 5)), [
    'warn: 5 rows are the same as an earlier one',
  ]);
  const heading = 'Order ID,Region,Status,Total';
  const byId = (month: string) =>
    change(orders(month), (cells, at) => (cells[0] = `A-${month}${1000 + at}`));
  const first = toFile('oct.csv', toCsv(byId('10'), heading));
  assert.deepEqual(await review(toCsv(repeat(byId('11'), 1), heading), { first }), [
    'warn: 1 row is the same as an earlier one',
  ]);
});

test('more is lost than always was', () => {
  assert.ok(!isMoreLost(0, 100, 0, 100));
  assert.ok(isMoreLost(1, 100, 0, 100), 'the first one ever');
  assert.ok(!isMoreLost(21, 100, 10, 100));
  assert.ok(isMoreLost(22, 100, 10, 100), 'twice the share and 2 in 100 more');
});

test('total rows, at the end or under each group', async () => {
  const rows = orders('11');
  const sum = (part: Cells[]) => part.reduce((all, cells) => all + Number(cells[3]), 0).toFixed(2);
  const all = 'd = pd.read_csv("oct.csv")\nprint(d["Total"].sum())';
  assert.deepEqual(await review([...rows, ['Total', '', '', sum(rows)]], { code: all }), [
    'warn: The last row says "Total"',
  ]);
  const groups = [0, 20].flatMap((at) => {
    const part = rows.slice(at, at + 20);
    return [...part, ['', 'North total', '', sum(part)]];
  });
  assert.deepEqual(await review(groups, { code: all }), [
    'warn: 2 rows look like totals, such as "North total"',
  ]);
  const code = all.replace('\n', '\nd = d[d["Date"] != "Total"]\n');
  const first = toFile('oct.csv', toCsv([...orders('10'), ['Total', '', '', sum(orders('10'))]]));
  assert.deepEqual(await review([...rows, ['Total', '', '', sum(rows)]], { code, first }), []);
  assert.deepEqual(await review([...rows, ['Sum total', '', '', sum(rows)]], { code, first }), [
    'warn: The last row says "Sum total", not "Total"',
  ]);
  const last = ['Total', '', '', sum(rows)];
  assert.deepEqual(
    await review([...rows, last], { code: all, first: toFile('oct.csv', toCsv([...rows, last])) }),
    ['note: This is the file the report was made with']
  );
  const amounts = (month: string) =>
    toCsv([...orders(month), ['Total', '', '', '9']], 'Date,Region,Status,Amount');
  const byAmount = {
    code: all.replace('"Total"', '"Amount"'),
    first: toFile('oct.csv', amounts('10')),
  };
  assert.deepEqual(await review(amounts('11'), byAmount), [], 'the first file had one too');
  const prints = `${all}\nprint("Total sales:", 1)`;
  assert.deepEqual(await review([...rows, ['Total', '', '', sum(rows)]], { code: prints }), [
    'warn: The last row says "Total"',
  ]);
  const byTotal = change(rows, (cells, at) => (cells[1] = at % 3 ? cells[1] : 'Total Foods'));
  assert.deepEqual(await review(byTotal, { code: all }), [], 'a shop called Total is no total');
  assert.deepEqual(await review([...rows, ['Exported on Dec 1', '', '', '']]), [
    'note: Row 42 is a line of text',
  ]);
});

test('files that cannot be used, or not checked', async () => {
  const report = await save(paid, [october]);
  const say = async (file: ImageAttachment) => reviewFiles(report, await pick(report, file));
  const [other] = await say(toFile('n.json', '[{"Date": "2025-11-01", "Total": 1}]'));
  assert.deepEqual([other.level, other.title], ['stop', 'This report needs a CSV file']);
  assert.deepEqual(said(await say(toFile('n.json', '[{"a": 1}]'))), [
    'stop: This looks like a different file',
  ]);
  assert.match(other.detail!, /then choose the file again/);
  assert.deepEqual(said(await say(toFile('n.csv', ''))), ['stop: This file is empty']);
  assert.deepEqual(said(await say(toFile('n.csv', 'Date,Region,Status,Total'))), [
    'warn: There are no rows in it',
  ]);
  const latin = Buffer.from(`${toCsv(orders('11'))}\n2025-11-01,M\u00e4rz,Paid,70`, 'latin1');
  assert.deepEqual(said(await say(toFile('n.csv', latin))), [
    'stop: This file is saved in an older text format',
  ]);
  isWorking = false;
  assert.deepEqual(said(await say(toFile('n.csv', toCsv(orders('11'))))), [
    "warn: This file couldn't be checked",
  ]);
  isWorking = true;
  assert.deepEqual(said(await say({ ...october, name: 'copy.csv' })), [
    'note: This is the file the report was made with',
  ]);
});

test('a file read in part is said to be, and what only a whole one shows is not compared', async () => {
  const report = await save(paid, [october]);
  const [chosen] = await pick(
    report,
    toFile('n.csv', toCsv(change(orders('11'), (cells) => (cells[2] = 'Settled'))))
  );
  chosen.facts!.tables[0].isPart = true;
  assert.deepEqual(said(reviewFiles(report, [chosen])), [
    'note: Only the first 40 rows of this file could be checked',
  ]);
  assert.match(getFactTables(report.files[0], chosen.facts!, [])[0].lines[0].now[0], /^first 40/);
});

const sheet = (month: string, count = 12) => [
  ['Date', 'Qty'],
  ...Array.from({ length: count }, (_, at) => [`2025-${month}-${10 + at}`, 5 + at + Number(month)]),
];
const workbook = (sheets: Record<string, Cells[]>) =>
  buildWorkbook(
    Object.entries(sheets).map(([name, rows]) => ({
      name,
      data: rows
        .map((cells, at) => {
          const data = cells.map((cell, column) => {
            const place = `r="${'ABCDEFGHIJ'[column]}${at + 1}"`;
            return typeof cell === 'number'
              ? `<c ${place}><v>${cell}</v></c>`
              : `<c ${place} t="inlineStr"><is><t>${cell}</t></is></c>`;
          });
          return `<row r="${at + 1}">${data.join('')}</row>`;
        })
        .join(''),
    }))
  );
const book = (name: string, sheets: Record<string, Cells[]>) => toFile(name, workbook(sheets));
const opens = (...sheets: string[]): Partial<Watched> => ({
  sources: sheets.map((name) => ({ file: 'shop.xlsx', sheet: name, rows: 12 })),
});

test('the sheets Python opened are the ones that count', async () => {
  const prices = [
    ['Product', 'Price'],
    ['Rolls', 2.5],
    ['Bread', 4],
  ];
  const first = book('shop.xlsx', { Notes: [['Read me']], October: sheet('10'), Prices: prices });
  const next = book('n.xlsx', { Notes: [['Read me']], November: sheet('11'), Prices: prices });
  const say = async (code: string, watched: Partial<Watched>, file = next, from = first) => {
    const report = await save(code, [from], watched);
    return [
      report.files[0].tables.map(({ name }) => name),
      said(reviewFiles(report, await pick(report, file))),
    ];
  };
  const place = 'pd.read_excel("shop.xlsx", 1)';
  assert.deepEqual(await say(place, opens('October')), [
    ['October'],
    ['note: Only "November" seems to be used'],
  ]);
  const [, byName] = await say('pd.read_excel("shop.xlsx", "October")', opens('October'));
  assert.equal(byName[0], 'warn: There is no sheet "October"');
  const both = { October: sheet('10'), November: sheet('11') };
  const only = book('shop.xlsx', { October: sheet('10') });
  assert.deepEqual(
    await say('pd.read_excel("shop.xlsx")', opens('October'), book('n.xlsx', both), only),
    [['October'], ['warn: Only "October" seems to be used']]
  );
  const all = 'pd.concat(pd.read_excel("shop.xlsx", sheet_name=None))';
  const two = book('shop.xlsx', both);
  const three = book('n.xlsx', { ...both, December: sheet('12') });
  assert.deepEqual(await say(all, opens('October', 'November'), three, two), [
    ['October', 'November'],
    ['note: New sheet: "December"'],
  ]);
  const one = book('n.xlsx', { October: sheet('09') });
  assert.deepEqual((await say(all, opens('October', 'November'), one, two))[1], [
    'note: There is no sheet "November"',
  ]);
});

test('another sheet counts when most of its columns are the same, unless it always was there', async () => {
  const wide = (shared: number) => [
    Array.from({ length: 10 }, (_, at) => (at < shared ? `Col ${at}` : `Own ${at}`)),
    ...Array.from({ length: 4 }, (_, row) =>
      Array.from({ length: 10 }, (_, at) => row * at + shared)
    ),
  ];
  const say = async (first: Record<string, Cells[]>, next: Record<string, Cells[]>) => {
    const from = [book('shop.xlsx', first)];
    const report = await save('pd.read_excel("shop.xlsx")', from, opens('Main'));
    return said(reviewFiles(report, await pick(report, book('n.xlsx', next))));
  };
  const main = wide(10);
  const changed = main.map((cells, at) => cells.map((cell) => (at ? Number(cell) + 1 : cell)));
  assert.deepEqual(await say({ Main: main }, { Main: changed, More: wide(8) }), [
    'warn: Only "Main" seems to be used',
  ]);
  assert.deepEqual(await say({ Main: main }, { Main: changed, More: wide(6) }), [
    'note: Only "Main" seems to be used',
  ]);
  assert.deepEqual(await say({ Main: main, More: wide(8) }, { Main: changed, More: wide(8) }), [
    'note: Only "Main" seems to be used',
  ]);
});

test('a phone reads less of a large workbook, and that is no difference between the files', async () => {
  const [first, next] = ['10', '11'].map((month) =>
    book('shop.xlsx', { Main: sheet(month, 1).concat(sheet(month, 38_000).slice(1)) })
  );
  const all = { sources: [{ file: 'shop.xlsx', sheet: 'Main', last: 0 }] };
  const report = await save('pd.read_excel("shop.xlsx")', [first], all);
  isTouch = true;
  const picks = await pick(report, next);
  isTouch = false;
  const [{ rows, isPart, filledRows }] = picks[0].facts!.tables;
  assert.ok(isPart && rows < 38_000, String(rows));
  assert.ok(said(reviewFiles(report, picks)).some((text) => /^note: Only the first/.test(text)));
  const input = getRunInput(report, picks, false)!;
  const read = { sources: [{ file: 'shop.xlsx', sheet: 'Main', rows: filledRows - 10 }] };
  const { differences } = await runReport(report, input, python(read));
  assert.ok(!said(differences).some((text) => /didn't read/.test(text)));
});

test('once it has run, another sheet than the likely one is compared after all', async () => {
  const report = await save(
    'x = pd.ExcelFile("shop.xlsx")\nx.parse(x.sheet_names[-1])',
    [book('shop.xlsx', { October: sheet('10') })],
    opens('October')
  );
  const next = book('n.xlsx', { October: sheet('10'), November: sheet('11') });
  const input = getRunInput(report, await pick(report, next), false)!;
  assert.deepEqual(said(input.differences), ['warn: Only "October" seems to be used']);
  const { differences, files } = await runReport(report, input, python(opens('November')));
  assert.deepEqual(said(differences), ['note: Only "November" seems to be used']);
  assert.equal(files[0].facts.tables[0].name, 'November');
});

const lookup = 'd = pd.read_csv("oct.csv").merge(pd.read_csv("prices.csv"))';
const prices = toFile('prices.csv', 'Region,Price\nNorth,2\nSouth,3\nEast,4');
type Note = Watched['notes'][number];
const noted = (kind: string, more: Partial<Note> = {}): Partial<Watched> => ({
  used: ['Total'],
  notes: [{ kind, names: ['Region'], rows: [40, 3], lost: [0, 0], more: 0, ...more }],
});

test('rows and cells that went missing on the way, and only when they did not before', async () => {
  const run = async (old: Partial<Watched>, now: Partial<Watched>, rows = orders('11')) => {
    const report = await save(lookup, [october, prices], old);
    const picks = await pick(report, toFile('nov.csv', toCsv(rows)), {
      ...prices,
      name: 'p.csv',
    });
    const input = getRunInput(report, picks, false)!;
    return said((await runReport(report, input, python(now))).differences);
  };
  const merge = noted('merge-inner');
  assert.deepEqual(await run(merge, merge), []);
  assert.deepEqual(await run(merge, noted('merge-inner', { lost: [2, 0] })), [
    'warn: 2 rows found no match in "Region"',
  ]);
  const always = noted('merge-inner', { lost: [2, 0] });
  assert.deepEqual(await run(always, always), []);
  assert.deepEqual(await run(merge, noted('merge-inner', { lost: [0, 1] })), [], 'an unused price');
  const longer = (lost: [number, number]) => noted('merge-inner', { rows: [3, 40], lost });
  assert.deepEqual(await run(longer([0, 0]), longer([0, 2])), [
    'warn: 2 rows found no match in "Region"',
  ]);
  assert.deepEqual(await run(longer([0, 0]), longer([1, 0])), []);
  const total = [...orders('11'), ['Total', '', '', '9']];
  assert.deepEqual(
    await run(merge, noted('merge-inner', { lost: [1, 0] }), total),
    ['warn: nov.csv: The last row says "Total"'],
    'the total row is what found none'
  );
  assert.deepEqual(await run(merge, noted('merge-left', { lost: [2, 0] })), [], 'other code ran');
  assert.deepEqual(await run(merge, noted('merge-inner', { more: 7 })), [
    'warn: 7 rows may be counted twice',
  ]);
  assert.deepEqual(await run(noted('map'), noted('map', { lost: [1, 0] })), [
    'warn: 1 cell in "Region" turned blank',
  ]);
  assert.deepEqual(await run(merge, {}), [
    "note: What happened to the rows inside the report couldn't be checked",
  ]);
});

test('rows dropped for a blank cell are said, unless something else explains them', async () => {
  const code = `${paid}\nprint(d.dropna())`;
  const dropped = (lost: number, more: Watched['notes'] = []): Partial<Watched> => ({
    used: ['Total'],
    notes: [...more, { kind: 'dropna', names: [], rows: [40, 0], lost: [lost, 0], more: 0 }],
  });
  const dates = (lost: number): Watched['notes'][number] => ({
    kind: 'date',
    names: ['Date'],
    rows: [40, 0],
    lost: [lost, 0],
    more: 0,
  });
  const run = async (old: Partial<Watched>, now: Partial<Watched>, rows = orders('11')) => {
    const report = await save(code, [october], old);
    const picks = await pick(report, toFile('nov.csv', toCsv(rows)));
    const input = getRunInput(report, picks, false)!;
    return said((await runReport(report, input, python(now))).differences);
  };
  assert.deepEqual(await run(dropped(0), dropped(0)), []);
  assert.deepEqual(await run(dropped(0), dropped(2)), [
    'warn: 2 rows with a blank cell were left out',
  ]);
  assert.deepEqual(await run(dropped(4), dropped(4)), [], 'some always were');
  assert.deepEqual(
    await run(dropped(0), dropped(1), [...orders('11'), ['Total', '', '', '9']]),
    ['warn: The last row says "Total"'],
    'the total row is the one without the rest'
  );
  const ofTotal = (lost: number): Partial<Watched> => ({
    used: ['Total'],
    notes: [{ kind: 'dropna', names: ['Total'], rows: [40, 0], lost: [lost, 0], more: 0 }],
  });
  const unpaid = change(orders('11'), (cells, at) => at === 5 && (cells[3] = ''));
  assert.deepEqual(
    await run(ofTotal(0), ofTotal(1), unpaid),
    ['warn: 1 row with a blank cell in "Total" was left out'],
    'said once'
  );
  assert.deepEqual(await run(dropped(0, [dates(0)]), dropped(3, [dates(3)])), [
    'warn: 3 cells in "Date" turned blank',
  ]);
});

test('the first file again gives the same, unless the code uses chance', async () => {
  const report = await save(paid, [october]);
  const picks = await pick(report, october);
  assert.match(reviewFiles(report, picks)[0].detail!, /same results as before/);
  assert.match(
    reviewFiles({ ...report, changesEachTime: true }, picks)[0].detail!,
    /still change with every run/
  );
});

test('what Python says takes the place of what was only likely', async () => {
  const code = `${paid}\npd.to_numeric(d["Total"], errors="coerce")`;
  const seen = (lost: number): Partial<Watched> => ({
    used: ['Total'],
    picked: ['Total'],
    notes: [{ kind: 'number', names: ['Total'], rows: [40, 0], lost: [lost, 0], more: 0 }],
  });
  const report = await save(code, [october], seen(0));
  const typed = change(orders('11'), (cells, at) => at % 10 || (cells[3] = 'n/k'));
  const input = getRunInput(report, await pick(report, toFile('n.csv', toCsv(typed))), false)!;
  assert.deepEqual(said(input.differences), ['warn: 4 cells in "Total" may be read wrong']);
  const run = async (now: Partial<Watched>) =>
    said((await runReport(report, input, python(now))).differences);
  assert.deepEqual(await run(seen(4)), ['warn: 4 cells in "Total" turned blank']);
  assert.deepEqual(await run({ ...seen(0), picked: [] }), [
    'warn: The report left out "Total"',
    'warn: 4 cells in "Total" may be read wrong',
  ]);
});

test('rows the code never read', async () => {
  const read = (rows: number): Partial<Watched> => ({
    used: ['Total'],
    sources: [{ file: 'oct.csv', sheet: '', rows }],
  });
  const run = async (first: number, now: number) => {
    const report = await save(paid, [october], read(first));
    const picks = await pick(report, toFile('nov.csv', toCsv(orders('11', 60))));
    const input = getRunInput(report, picks, false)!;
    return said((await runReport(report, input, python(read(now)))).differences);
  };
  assert.deepEqual(await run(40, 60), []);
  assert.deepEqual(await run(40, 40), ["warn: The report didn't read 20 rows of nov.csv"]);
  assert.deepEqual(await run(39, 59), [], 'always one, such as a total');
  assert.deepEqual(await run(20, 20), ["warn: The report didn't read 40 rows of nov.csv"]);
  assert.deepEqual(await run(19, 19), [], 'it only ever shows the start');
});

test('a run keeps the names it started with, and none starts while files are read', async () => {
  const report = await save(paid, [october]);
  const [november] = await pick(report, toFile('nov.csv', toCsv(orders('11'))));
  const picks: (ChosenFile | undefined)[] = [november];
  assert.equal(getRunInput(report, [undefined], false), undefined);
  assert.equal(getRunInput(report, picks, true), undefined, 'other files are on their way');
  assert.equal(getRunInput(report, [{ attachment: november.attachment }], false), undefined);
  const input = getRunInput(report, picks, false)!;
  const running = runReport(report, input, python());
  picks[0] = (await pick(report, toFile('dec.csv', toCsv(orders('12')))))[0];
  const { files, tables } = await running;
  assert.deepEqual(
    files.map(({ attachment }) => attachment.name),
    ['nov.csv']
  );
  assert.match(tables[0][0].lines[1].now[0], /^Nov 1/);
  const [stopped] = await pick(report, toFile('n.json', '[{"a": 1}]'));
  assert.equal(getRunInput(report, [stopped], false), undefined, 'a file that cannot work');
});

test('a report is only saved once it has run by itself and shown the same', async () => {
  const from = getReportToSave(
    [done(paid, { output: 'Total 101\n{a, b}' })],
    chat(october),
    thread
  )!;
  const opened = ['oct.csv'];
  const prove = (output: string | { error: string }, runs = from.runs, watched = { opened }) =>
    proveReport({ ...from, runs }, python(watched, { [runs.at(-1)!.code]: output }));
  assert.equal((await prove('Total 101\n{b, a}')).changesEachTime, undefined, 'a set has no order');
  await assert.rejects(prove('Total 102\n{a, b}'), /gave other results/);
  await assert.rejects(prove('Total 101\n{a, c}'), /gave other results/);
  await assert.rejects(prove('Total 101\n{a, b}', from.runs, { opened: [] }), /opens none/);
  const error = 'Traceback\n  File "run-2.py", line 1, in <module>\nNameError: d';
  await assert.rejects(prove({ error }), (reason: CannotSaveError) => {
    assert.match(reason.details!, /"step 1", line 1/, 'the watch ran before it');
    return /stopped with an error/.test(reason.message);
  });
  const random = [done(`import random\n${paid}`, { output: 'Total 1' })];
  assert.equal((await prove('Total 2', random)).changesEachTime, true);
  const broken: RunCode = async () => ({ output: 'not JSON' });
  await assert.rejects(proveReport(from, broken), CannotSaveError);
});

test('every file that was opened is asked for, however the code names it', async () => {
  const files = ['jan.csv', 'feb.csv', 'mar.csv'].map((name) => toFile(name, toCsv(orders('01'))));
  const from = getReportToSave(
    [done('for f in glob("*.csv"): pd.read_csv(f)')],
    chat(...files),
    thread
  )!;
  const { files: expected } = await proveReport(from, python({ opened: ['jan.csv', 'feb.csv'] }));
  assert.deepEqual(
    expected.map(({ name }) => name),
    ['jan.csv', 'feb.csv']
  );
});

test('failed tries go when Python says so, and stay otherwise', async () => {
  const runs = [
    failed('a(', 'SyntaxError: x'),
    done('d = pd.read_csv("oct.csv")'),
    failed('d["x"]', "KeyError: 'x'"),
    done('print(d)'),
    failed('print(e)', 'NameError: e'),
  ];
  const candidates = getCandidates(runs);
  assert.deepEqual(
    candidates.map(({ code }) => code),
    [runs[1], runs[2], runs[3]].map(({ code }) => code)
  );
  const cleared = failed('d["x"]', "KeyError: 'x'\nPython took too long. Variables were cleared.");
  assert.equal(getCandidates([runs[1], cleared, runs[3]]).length, 2);
  const from = getReportToSave(runs, chat(october), thread)!;
  const ask = getPickCode(
    candidates.map(({ code, status }) => ({ code, hasFailed: status !== 'done' }))
  );
  const again = { error: runs[2].error!.replace('run-1', 'run-4') };
  const prove = (picked: string) =>
    proveReport(from, python({ opened: ['oct.csv'] }, { [ask]: picked, 'd["x"]': again }));
  const left = await prove('[0, 2]');
  assert.equal(left.steps.length, 2);
  const kept = await prove('?');
  assert.deepEqual(kept.steps[1], { code: 'd["x"]', stopped: { line: 2 } });
});

test('nothing that is kept comes from a cell, but numbers, dates and words in the code', async () => {
  const mark = (at: number) => `ask Zyxwv ${at} re 2 kids`;
  const cells = (row: number) => Array.from({ length: 9 }, (_, at) => mark(row * 9 + at));
  const headings = Array.from({ length: 9 }, (_, at) => `Column${at}`);
  const table = [
    ...Array.from({ length: 12 }, (_, at) => {
      const row: Cells = cells(at);
      row.splice(0, 5, `2025-10-${10 + at}`, `$${at}.50`, at % 2 ? 'Paid' : 'Zyxwv', `A-${at}`, 7);
      return row;
    }),
    // One in every kind of column, where it is the odd one out.
    ...Array.from({ length: 2 }, (_, at) => cells(20 + at)),
    ['Zyxwv total', '99', '', '', '', '', '', '', ''],
    ['Zyxwv made this', '', '', '', '', '', '', '', ''],
  ];
  const watched = (file: string): Partial<Watched> => ({
    used: ['Column1', 'Zyxwv'],
    picked: ['Column4', 'Zyxwv'],
    notes: [
      { kind: 'map', names: ['Zyxwv'], rows: [14, 0], lost: [1, 0], more: 0 },
      { kind: 'number', names: ['Column1', 'Zyxwv'], rows: [14, 0], lost: [1, 0], more: 0 },
    ],
    sources: [{ file, sheet: '', rows: 14 }],
  });
  const files = [
    toFile('a.csv', toCsv(table, headings.join())),
    toFile('a.csv', toCsv(table, headings.join(';')).replaceAll(',', ';')),
    toFile(
      'a.json',
      JSON.stringify(
        table.map((row) => Object.fromEntries(row.map((cell, at) => [headings[at], cell])))
      )
    ),
    book('a.xlsx', { Data: [headings, ...table] }),
  ];
  for (const file of files) {
    const code = `d = pd.read_csv("${file.name}")\nd["x"]`;
    const from = getReportToSave(
      [
        done(code, { output: mark(1) }),
        failed('d["Paid"]', `KeyError: '${mark(2)}'`),
        done('print(d["Column2"] == "Paid")', { output: mark(3) }),
      ],
      chat(file),
      { id: 'chat', metadata: { name: mark(4), incognito: true } }
    )!;
    assert.equal(from.chatId, undefined, 'nothing leads back to an incognito chat');
    const run = python(
      { opened: [file.name, 'Zyxwv'], ...watched(file.name) },
      {
        [code]: mark(1),
        'd["Paid"]': { error: `File "run-4.py", line 2, in <module>\nKeyError: '${mark(2)}'` },
        'print(d["Column2"] == "Paid")': mark(3),
      }
    );
    const proven = await proveReport(from, run);
    const kept = JSON.stringify(parseSavedReport({ id: 'a', name: 'R', createdAt: 1, ...proven }));
    assert.ok(kept.includes('"text":"Paid"') && kept.includes('Column8'), kept.slice(0, 300));
    assert.ok(!/zyxwv|kids|A-\d/i.test(kept), kept);
  }
});

test('totals of a few numbers are not kept, as they can be the cells', async () => {
  const keeps = async (count: number) => {
    const { files } = await save(paid, [toFile('oct.csv', toCsv(orders('10', count)))]);
    return files[0].tables[0].columns.find(({ name }) => name === 'Total')!.numbers!;
  };
  assert.deepEqual([(await keeps(4)).sum, (await keeps(4)).largest], [undefined, undefined]);
  assert.ok((await keeps(5)).sum && (await keeps(5)).largest);
});

test('what a chat offers to save', () => {
  const later = { id: '3', imageAttachments: [toFile('oct.csv', toCsv(orders('12')))] };
  const messages = [...chat(october), later] as unknown as IMessage[];
  const from = getReportToSave([done(paid)], messages, thread, '2')!;
  assert.deepEqual([from.suggestedName, from.chatId, from.madeFiles], ['October', 'chat', []]);
  assert.equal(from.files[0].dataUrl, october.dataUrl, 'the file from before the reply');
  const named = { id: 'x', metadata: { name: 'October (imported)' } };
  assert.equal(getReportToSave([done(paid)], messages, named)?.suggestedName, 'October');
  const hidden = { id: 'x', metadata: { name: 'My plans', incognito: true } };
  assert.equal(getReportToSave([done(paid)], messages, hidden)?.suggestedName, 'Report on oct.csv');
  assert.equal(getReportToSave([done('print(1)')], messages, thread), undefined);
  assert.equal(getReportToSave([failed(paid, 'KeyError: 1')], messages, thread), undefined);
  assert.equal(getReportToSave([done(paid)], [], thread), undefined);
});

test('files kept apart from their messages are offered, and missing ones named', () => {
  const pointer = { ...october, dataUrl: '', fileId: 'a'.repeat(64) };
  const prices = toFile('prices.csv', 'Item,Price\na,1');
  const offered = (...files: ImageAttachment[]) =>
    canBecomeReport([done(paid)], chat(...files), '2');
  // Told without reading a file, so the button is there at once.
  assert.ok(offered(pointer) && offered(october));
  assert.ok(!offered() && !offered({ ...october, mediaType: 'image/png' }));
  const missing = (code: string, ...files: ImageAttachment[]) =>
    getReportToSave([done(code)], chat(...files), thread, '2')?.missingFiles;
  assert.deepEqual(missing(paid, pointer, prices), ['oct.csv']);
  assert.deepEqual(missing('pd.read_csv("prices.csv")', pointer, prices), [], 'one it never named');
  assert.deepEqual(missing('for f in glob("*"): pd.read_csv(f)', pointer), ['oct.csv']);
});

test('dates and numbers written in the code', async () => {
  const add = (line: string) => review(orders('11'), { code: `${paid}\n${line}` });
  assert.deepEqual(await add('title = "Sales, October 2025"'), [
    'note: A title will still say "October 2025"',
  ]);
  assert.deepEqual(await add('d = d[d["Date"].str.startswith("2025-10")]'), [
    'warn: The code has "2025-10" written in it',
  ]);
  const runs = [done(paid, { output: 'Total 3,960.50' }), done('print(d["Total"] / 3960.5)')];
  const from = getReportToSave(runs, chat(october), thread)!;
  const outputs = { [paid]: 'Total 3,960.50' };
  const { steps, files } = await proveReport(from, python({ opened: ['oct.csv'] }, outputs));
  assert.deepEqual(steps[1].oldNumbers, ['3960.5']);
  const picks = await pick(
    { ...(await save(paid, [october])), files },
    toFile('n.csv', toCsv(orders('11')))
  );
  assert.deepEqual(said(reviewFiles({ steps, files }, picks)), [
    'warn: The code has 3960.5 written in it',
  ]);
  assert.deepEqual(findOldNumbers('x * 12 + 2025 + 1000', 'Total 1,015 in 2025, 12 rows'), []);
  assert.deepEqual(findOldNumbers('c = "#1"; x / 487', 'Total 487'), ['487'], 'no comment');
  assert.deepEqual(findOldNumbers('x = 1  # was 487', 'Total 487'), []);
});

test('several files go where their columns fit, and those alike by their dates', async () => {
  const month = (name: string) => toFile(`sales-${name}.csv`, toCsv(orders(name)));
  const code =
    'a = pd.read_csv("sales-10.csv")\nb = pd.read_csv("sales-09.csv")\nprint(a["Total"])';
  const report = await save(code, [month('10'), month('09'), prices]);
  const facts = (file: ImageAttachment) =>
    readFileFacts(file, [code]).then((found) => ({ name: file.name, facts: found }));
  const chosen = await Promise.all([prices, month('10'), month('11')].map(facts));
  assert.deepEqual(matchFiles(report.files, chosen), [2, 1, 0], 'not by their names');
  assert.deepEqual(matchFiles(report.files, chosen.slice(0, 1)), [undefined, undefined, 0]);
  assert.deepEqual(nameRoles(report.files), ['Newest file', 'Oldest file', undefined]);
  const half = ['Cost', 'Rent'].map((name, at) =>
    toFile(`${name}.csv`, `Day,Shop,${name}\n2025-1${at}-01,A,1\n2025-1${at}-02,B,2`)
  );
  assert.deepEqual(nameRoles((await save('pd.read_csv("Cost.csv")', half)).files), [
    undefined,
    undefined,
  ]);
  const say = async (...files: ImageAttachment[]) =>
    said(reviewFiles(report, await pick(report, ...files))).filter((text) => /^warn/.test(text));
  assert.deepEqual(await say(month('11'), month('10'), prices), []);
  assert.deepEqual(await say(month('10'), month('11'), prices), [
    'warn: These two files look swapped',
  ]);
  const shops = ['A', 'B'].map((name) => toFile(`${name}.csv`, toCsv(orders('10'))));
  const same = await save('pd.read_csv("A.csv")\npd.read_csv("B.csv")', shops);
  assert.deepEqual(nameRoles(same.files), [undefined, undefined], 'neither is newer');
  assert.deepEqual(await say(month('11'), month('11'), prices), [
    'warn: sales-11.csv is in two places',
  ]);
});

const steps = (...list: string[]) => list.map((text) => ({ code: text }));

test('a run gives every result, or says which step ended it', async () => {
  const all = await runSteps(steps('a', 'b'), async (text) => ({ output: text }));
  assert.deepEqual(all, { status: 'done', results: [{ output: 'a' }, { output: 'b' }] });

  const ran: string[] = [];
  const broken = await runSteps(steps('a', 'b', 'c'), async (text) => {
    ran.push(text);
    return text === 'b'
      ? { error: 'Traceback\n  File "run-2.py", line 1, in <module>\nKeyError: \'Units\'' }
      : { output: text };
  });
  assert.deepEqual(ran, ['a', 'b'], 'nothing runs after it');
  assert.equal(broken.status, 'failed');
  assert.ok(broken.status === 'failed' && broken.failedAt === 1);
  assert.match(broken.status === 'failed' ? broken.error : '', /"step 2", line 1/);
  assert.match(broken.status === 'failed' ? broken.explanation : '', /"Units"/);
  assert.match(
    askAboutResults({ name: 'Sales', files: ['n.csv'] }, broken, steps('a', 'b', 'c')),
    /step 2 of 3 of its code stopped/
  );
});

test('a step kept for what it did before its error may end the same way, and only that way', async () => {
  const error = 'Traceback\n  File "run-1.py", line 2, in <module>\nKeyError: \'Nett\'';
  const kept = [{ code: 'a', stopped: { line: 2 } }, { code: 'b' }];
  const same = await runSteps(kept, async (text) => (text === 'a' ? { error } : { output: 'b' }));
  assert.ok(same.status === 'done' && same.results[0].stoppedAsBefore);
  const earlier = await runSteps(kept, async (text) =>
    text === 'a' ? { error: error.replace('line 2', 'line 1') } : { output: 'b' }
  );
  assert.equal(earlier.status, 'failed');
  const further = await runSteps(kept, async () => ({ output: 'b' }));
  assert.ok(further.status === 'done' && further.results[0].wentFurther);
  const cleared = await runSteps(kept, async () => ({ error: `${error} Variables were cleared.` }));
  assert.equal(cleared.status, 'failed');
});

const savedReport = (id: string, name: string): SavedReport => ({
  id,
  name,
  createdAt: 1,
  steps: [{ code: 'print(1)' }],
  files: [{ name: 'sales.csv', type: 'csv', tables: [] }],
  did: { notes: [] },
});

test('names stay apart, and the list has a limit', () => {
  const one = savedReport('a', 'Sales');
  assert.throws(() => addReport([one], savedReport('b', ' sales ')), SavedReportsError);
  assert.throws(
    () => renameReport([one, savedReport('b', 'Costs')], 'b', 'Sales'),
    SavedReportsError
  );
  assert.throws(() => renameReport([], 'a', 'Sales'), /deleted in another tab/);
  assert.equal(renameReport([one], 'a', ' SALES ')[0].name, 'SALES');
  assert.equal(getFreeName('Sales', [one]), 'Sales (2)');
  assert.equal(getFreeName('x'.repeat(80), [savedReport('c', 'x'.repeat(60))]).length, 60);
  const left = deleteReport([one, savedReport('b', 'Costs')], 'a');
  const back = restoreReport([...left, savedReport('d', 'Sales')], one);
  assert.equal(back.find(({ id }) => id === 'a')?.name, 'Sales (2)');
  const full = Array.from({ length: MAX_SAVED_REPORTS }, (_, at) =>
    savedReport(`s${at}`, `S${at}`)
  );
  assert.throws(() => addReport(full, one), /most you can keep/);
  assert.throws(() => restoreReport(full, one), /most you can keep/);
});

test('stored reports that are broken or crafted are left out', () => {
  const good = savedReport('a', 'Sales');
  assert.deepEqual(parseSavedList([good, null, { ...good, id: 'b', steps: [] }, 7]), [good]);
  assert.deepEqual(parseSavedList('nothing'), []);
  assert.deepEqual(parseSavedList([good, { ...good, name: 'Twice' }]), [good], 'the same id twice');
  const bad: object[] = [
    { ...good, id: 'constructor' },
    { ...good, name: '  ' },
    { ...good, createdAt: Infinity },
    { ...good, steps: [{ code: 1 }] },
    { ...good, steps: Array.from({ length: 21 }, () => ({ code: 'x' })) },
    { ...good, steps: Array.from({ length: 3 }, () => ({ code: 'x'.repeat(90_000) })) },
    { ...good, files: [] },
    { ...good, files: [{ name: '../../etc/passwd', type: 'csv', tables: [] }] },
    { ...good, files: [{ name: 'a.exe', type: 'exe', tables: [] }] },
    { ...good, files: [good.files[0], good.files[0]] },
    { ...good, did: undefined },
    {
      ...good,
      did: { notes: [{ kind: 'a cell', names: [], rows: [1, 1], lost: [0, 0], more: 0 }] },
    },
  ];
  for (const item of bad)
    assert.equal(parseSavedReport(item), null, JSON.stringify(item).slice(0, 90));
  const extra = parseSavedReport({
    ...good,
    run: true,
    files: [{ ...good.files[0], dataUrl: 'x' }],
  });
  assert.deepEqual(extra, good, 'fields nobody knows are dropped');
});

test('replacing an earlier one, and the note of its last run', () => {
  const item = (id: string, name: string, python = 'print(1)'): SavedReport => ({
    id,
    name,
    createdAt: 1,
    steps: [{ code: python }],
    files: [],
    did: { notes: [] },
  });
  const saved = [item('a', 'Sales'), item('b', 'Costs', 'print(2)')];
  assert.equal(findEarlier(saved, ['print(2)'], 'Sales')?.id, 'b', 'the same code first');
  assert.equal(findEarlier(saved, ['print(3)'], 'sales')?.id, 'a');
  assert.equal(findEarlier(saved, ['print(3)'], 'New'), undefined);
  const next = replaceReport(saved, 'a', { ...item('x', 'Sales', 'print(3)'), createdAt: 9 });
  assert.deepEqual(
    next.map(({ id, steps: [{ code: python }] }) => [id, python]),
    [
      ['a', 'print(3)'],
      ['b', 'print(2)'],
    ]
  );
  assert.throws(() => replaceReport(saved, 'a', item('x', 'Costs')), SavedReportsError);
  assert.equal(replaceReport(saved, 'gone', item('x', 'New')).length, 3);
  assert.deepEqual(markRun(saved, 'b', ['nov.csv'])[1].lastRun?.files, ['nov.csv']);
});

test('names are cut between words', () => {
  const long = 'The full monthly sales, refunds and product performance report for all shops';
  assert.equal(cutName(long), 'The full monthly sales, refunds and product performance');
  assert.equal(cutName('x'.repeat(80)).length, 60);
  assert.equal(cutName('Short'), 'Short');
});

test('numbers to paste elsewhere, and chart errors in plain words', () => {
  const chart = {
    kind: 'bar',
    title: 'Sales',
    x: 'Region',
    series: ['Total'],
    rows: [
      ['North', 5],
      ['South', 7],
    ],
  } as const;
  const text = copyableResults({
    results: [
      { output: '\n  Total 12\n' },
      {
        charts: [
          chart as unknown as NonNullable<
            Awaited<ReturnType<Parameters<typeof runSteps>[1]>>['charts']
          >[number],
        ],
      },
    ],
  });
  assert.equal(text, '  Total 12\n\nSales\nRegion\tTotal\nNorth\t5\nSouth\t7');
  const explain = (error: string) => explainError(`Traceback\n${error}`);
  assert.match(
    explain('ValueError: show_chart: 2 values are infinite. Replace or drop them first'),
    /because 2 values are infinite\. That often comes from dividing by zero\.$/
  );
  assert.equal(
    explain("ValueError: show_chart: two columns are named 'Total'. Rename or drop one"),
    "A chart couldn't be drawn, because two columns are named 'Total'."
  );
});

test('finds dates written into the code, and nothing that only looks like one', () => {
  const texts = (code: string, files?: string[]) =>
    findFixedDates(code, files).map(({ text }) => text);
  assert.deepEqual(texts('show_chart(d, title="Sales in October 2025")'), ['October 2025']);
  assert.deepEqual(texts('d[d["Date"] >= "2025-10-01"]'), ['2025-10-01']);
  assert.deepEqual(texts('d[d["Date"].dt.month == 10]'), ['month 10']);
  assert.deepEqual(texts('d[d["Date"] < pd.Timestamp(2025, 11, 1)]'), ['2025-11-01']);
  assert.deepEqual(texts('title="Q3 2025"'), ['Q3 2025']);
  assert.deepEqual(texts('sheet_name="Oct"'), ['Oct']);
  assert.deepEqual(texts('pd.read_csv("sales-2025-10.csv")', ['sales-2025-10.csv']), []);
  assert.deepEqual(texts('pd.to_datetime(d, format="%d/%m/%Y")  # October 2025'), []);
  // A # inside a string starts no comment.
  assert.deepEqual(texts('color = "#fff"; d = d[d["Date"].dt.year == 2025]'), ['year 2025']);
  assert.deepEqual(texts('order = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]'), []);
  assert.deepEqual(texts('print("You may march on")'), []);
  assert.deepEqual(texts('x = 2025 * 2; title="Sales by month"'), []);
});

test('a date only counts when it no longer fits', () => {
  const [october] = findFixedDates('"October 2025"');
  const span = (from: string, to: string) => ({ from: Date.parse(from), to: Date.parse(to) });
  const first = span('2025-10-01', '2025-10-31');
  assert.ok(isDateStale(october, first, span('2025-11-01', '2025-11-30')));
  assert.ok(!isDateStale(october, first, span('2025-10-02', '2025-10-30')));
  assert.ok(isDateStale(october, first), 'without dates in the new file it may');
  const [holiday] = findFixedDates('"2019-01-01"');
  assert.ok(
    !isDateStale(holiday, first, span('2025-11-01', '2025-11-30')),
    'not about the first file'
  );
  const [start] = findFixedDates('"2025-01-01"');
  const year = span('2025-01-02', '2025-10-31');
  assert.ok(
    !isDateStale(start, year, span('2025-01-02', '2025-11-30')),
    'the start of a growing file'
  );
  assert.ok(isDateStale(start, year, span('2026-01-02', '2026-01-31')));
});
