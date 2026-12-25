// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workbook } from '../python/workbook.test-helper';
import { bees, households, prideDonations, urbanization } from './samples.test-helper';
import { checkFile } from './check';
import {
  askAbout,
  describeColumn,
  describeFailure,
  describeFinding,
  describeHint,
  describePart,
  splitFindings,
} from './describe';
import type { DataCheck, DataFileKind, FindingKind } from './types';

const run = (kind: DataFileKind, content: string | Uint8Array, table?: number, size?: number) => {
  const bytes = Buffer.from(content as string);
  return checkFile({ kind, file: new Blob([bytes]), size: size ?? bytes.length, table });
};
const check = async (...input: Parameters<typeof run>): Promise<DataCheck> => {
  const result = await run(...input);
  assert.ok('check' in result, JSON.stringify(result));
  return result.check;
};
const csv = (rows: readonly (readonly unknown[])[], separator = ',') =>
  rows.map((row) => row.join(separator)).join('\n');
const kinds = ({ findings }: DataCheck) => findings.map(({ kind }) => kind);
const find = ({ findings }: DataCheck, kind: FindingKind) => {
  const found = findings.find((finding) => finding.kind === kind);
  assert.ok(found, `${kind} not in ${findings.map((finding) => finding.kind).join(', ')}`);
  return found.items;
};
const things = ({ findings }: DataCheck) => splitFindings(findings).things.map(({ kind }) => kind);
const notes = ({ findings }: DataCheck) => splitFindings(findings).notes.map(({ kind }) => kind);
/** Everything the reader sees about one kind of finding. */
const tell = (result: DataCheck, kind: FindingKind) => {
  const { title, why, lines } = describeFinding(
    result.findings.find((finding) => finding.kind === kind)!
  );
  return [title, why, ...lines.map(({ column, text }) => `${column ?? ''}: ${text}`)].join('\n');
};
const types = ({ columns }: DataCheck) => columns.map(({ type }) => type);
/** Numbers that look measured, the same in every run. */
const wave = (at: number) => 50 + Math.round(Math.sin(at * 12.9898) * 4375.8) / 1000;
const many = <T>(count: number, make: (at: number) => T) =>
  Array.from({ length: count }, (_, at) => make(at));

test('files with nothing wrong give no findings', async () => {
  const day = (at: number) => new Date(Date.UTC(2025, 0, 1 + at)).toISOString().slice(0, 10);
  const files: Record<string, unknown[][]> = {
    sales: [
      ['order_id', 'date', 'city', 'price', 'paid'],
      ...many(200, (at) => [
        900 + at,
        day(at),
        ['Oslo', 'Rome'][at % 2],
        wave(at),
        at % 3 ? 'yes' : 'no',
      ]),
    ],
    // Codes that only look like numbers, with nothing to clean up.
    contacts: [
      ['Customer ID', 'Postcode', 'Phone', 'PIN code', 'House', 'Order number'],
      ...many(60, (at) => [
        `C-${at}`,
        String(at * 37 + 501).padStart(5, '0'),
        `+1 555 ${100 + at} ${4000 + at}`,
        `560 ${String(at + 1).padStart(3, '0')}`,
        at % 9 ? at + 1 : `${at + 1}A`,
        // One is far from the rest, but it is only a label.
        at === 5 ? 99_999_999 : 1000 + at,
      ]),
    ],
    // Incomes and town sizes spread by multiples, so a large one is nothing special.
    incomes: [
      ['person', 'income'],
      ...many(300, (at) => [`P${at}x`, Math.round(1000 * 1.02 ** at)]),
    ],
    counts: [
      ['region', '2022', '2023', '2024'],
      ...many(8, (at) => [`Region ${at}x`, at + 5, at * 2, at + 9]),
    ],
    // Two yes or no questions: repeats are only to be expected.
    survey: [
      ['likes tea', 'likes milk'],
      ...many(80, (at) => [at % 2 ? 'yes' : 'no', at % 3 ? 'yes' : 'no']),
    ],
    places: [
      ['name', 'lat', 'lng'],
      ...many(40, (at) => [`Stop ${at}x`, at ? 51.5 + at / 1e4 : -33.9, 0.1 + at / 1e4]),
    ],
    words: [
      ['Title'],
      ...many(30, (at) => [`A story about ${'abcdefghijklmnopqrstuvwxyzABCD'[at]}`]),
    ],
  };
  for (const [name, rows] of Object.entries(files)) {
    const result = await check('csv', csv(rows));
    assert.deepEqual(kinds(result), [], name);
    assert.match(describeHint({ check: result }) ?? '', /rows, nothing odd found$/);
  }
});

test('labels stay text, whatever their digits look like', async () => {
  const result = await check(
    'csv',
    csv([
      ['zip', 'mobile', 'card', 'amount'],
      ...many(20, (at) => [`0${2100 + at}`, 5550001000 + at, `41111111111111${10 + at}`, at]),
    ])
  );
  assert.deepEqual(types(result), ['code', 'code', 'code', 'number']);
});

test('empty files, and tables without rows', async () => {
  assert.deepEqual(await run('csv', ''), { failure: 'empty' });
  assert.deepEqual(await run('csv', '\n \n'), { failure: 'empty' });
  assert.deepEqual(await run('json', '  '), { failure: 'empty' });
  assert.deepEqual(await run('json', '[]'), { failure: 'empty' });
  const headings = await check('csv', 'name,age,city\n');
  assert.deepEqual([headings.rows, headings.columnCount, kinds(headings)], [0, 3, []]);
  assert.equal(describeHint({ check: headings }), 'no rows');
});

test('a file without headings is still read whole', async () => {
  const result = await check(
    'csv',
    csv(many(30, (at) => [`2025-01-${String((at % 28) + 1).padStart(2, '0')}`, wave(at)]))
  );
  assert.equal(result.rows, 30);
  assert.deepEqual(
    result.columns.map(({ name }) => name),
    ['Column 1', 'Column 2']
  );
  assert.deepEqual(kinds(result), ['no-headings']);
});

test('one column, very many columns and very long cells', async () => {
  const one = await check('csv', `Word\n${many(30, (at) => ['red', 'blue'][at % 2]).join('\n')}`);
  assert.deepEqual([one.columnCount, one.rows, kinds(one)], [1, 30, []]);

  const wide = many(240, (at) => `c${at}`);
  const wideCheck = await check(
    'csv',
    csv([wide, ...many(5, (row) => wide.map((_, at) => row + at))])
  );
  assert.equal(wideCheck.columns.length, 240);

  const widest = many(700, (at) => `c${at}`);
  const cut = await check(
    'csv',
    csv([widest, ...many(3, (row) => widest.map((_, at) => row + at))])
  );
  assert.deepEqual([cut.columns.length, cut.columnCount, cut.sameRows], [500, 700, undefined]);
  assert.match(describePart(cut), /first 500 of 700 columns/);

  const long = await check('csv', `id,note\n1,${'x'.repeat(200_000)}\n2,short\n`);
  assert.ok(JSON.stringify(long).length < 5_000);
});

test('separators, quotes and line breaks inside cells', async () => {
  for (const separator of [';', '\t', '|', ',']) {
    const result = await check(
      'csv',
      csv(
        [
          ['a', 'b'],
          ['x', 1],
          ['y', 2],
          ['z', 3],
        ],
        separator
      )
    );
    assert.deepEqual([result.separator, result.columnCount, result.rows], [separator, 2, 3]);
  }
  const stated = await check('csv', 'sep=;\r\na;b\r\n"x;1";2\r\n');
  assert.deepEqual([stated.columnCount, stated.rows], [2, 1]);
  const quoted = await check('csv', 'name,note\nA,"one\r\ntwo, ""three"""\nB,ok\n\nC,ok\n');
  assert.deepEqual([quoted.rows, quoted.columnCount], [3, 2]);
  const open = await check('csv', 'name,note\nA,ok\nB,"never closed\nC,ok\nD,ok\n');
  assert.deepEqual([open.rows, find(open, 'open-quote')[0].examples?.[0].row], [4, 3]);
});

test('rows that do not line up are named as a spreadsheet numbers them', async () => {
  const result = await check('csv', 'a,b,c\n1,2,3\n1,2\n4,5,6\n7,8,9,10\n7,8,1\n');
  const [long, short] = find(result, 'uneven-rows');
  assert.deepEqual([long.examples?.[0].row, short.examples?.[0].row], [5, 3]);
  // Excel often ends every row with separators.
  assert.deepEqual(
    kinds(await check('csv', 'a,b\n1,x,\n2,y,\n3,z,\n')).includes('uneven-rows'),
    false
  );
});

test('text that is not UTF-8', async () => {
  const old = await check('csv', Buffer.from('Stadt,n\nK\xf6ln,1\nM\xfcnchen,2\n', 'latin1'));
  assert.deepEqual(kinds(old), ['encoding']);
  assert.match(describeColumn(old.columns[0], old.rows)[0], /K\u00f6ln/);
  const wide = await check('csv', Buffer.from('\ufeffStadt,n\nK\u00f6ln,1\nBonn,2\n', 'utf16le'));
  assert.deepEqual([wide.columns[0].name, kinds(wide)], ['Stadt', []]);
  const marked = await check('csv', '\ufeffid,x\n1,a\n2,b\n');
  assert.equal(marked.columns[0].name, 'id');
  assert.equal(
    find(await check('csv', 'city,n\nK\u00c3\u00b6ln,1\nBonn,2\n'), 'garbled')[0].count,
    1
  );
});

test('decimal commas are read for what they are', async () => {
  const result = await check(
    'csv',
    csv(
      [
        ['Datum', 'Betrag', 'Menge'],
        ...many(20, (at) => [`${at + 1}.03.2025`, `1.${200 + at},50`, `1.${300 + at}`]),
      ],
      ';'
    )
  );
  assert.deepEqual(types(result), ['date', 'number', 'number']);
  assert.equal(result.columns[1].numbers?.min, 1200.5);
  // 1.300 alone could be either; the rest of the file settles it.
  assert.equal(result.columns[2].numbers?.min, 1300);
  // One way throughout is how the file is written, not a fault.
  assert.deepEqual(kinds(result), []);
  assert.match(describeColumn(result.columns[1], 20).join('\n'), /comma for decimals/);
});

test('money, percent and thousands written one way throughout are no finding', async () => {
  const result = await check(
    'csv',
    csv([
      ['cost', 'share', 'lakhs', 'change'],
      ...many(20, (at) => [`$${at + 10}.50`, `${at}%`, `"1,${20 + at},000"`, `(${at + 1}.5)`]),
    ])
  );
  assert.deepEqual(kinds(result), []);
  assert.match(describeColumn(result.columns[0], 20).join('\n'), /Written with \$/);
  assert.deepEqual(
    result.columns.map(({ numbers }) => numbers?.min),
    [10.5, 0, 120_000, -20.5]
  );
  assert.equal(describeColumn(result.columns[0], 20)[0], '$10.50 to $29.50');
});

test('dates: which part is the day is only said when the column shows it', async () => {
  const unclear = await check(
    'csv',
    'when,n\n03/04/2025,1\n05/06/2025,2\n07/07/2025,3\n01/02/2025,4\n'
  );
  assert.equal(find(unclear, 'unclear-dates')[0].count, 3);
  assert.equal(unclear.columns[0].numbers, undefined);
  const { lines } = describeFinding(unclear.findings[0]);
  assert.match(lines[0].text, /"03\/04\/2025" \(row 2\) could be April 3 or March 4/);

  const clear = await check('csv', 'when,n\n03/04/2025,1\n25/06/2025,2\n07/07/2025,3\n');
  assert.deepEqual(kinds(clear), []);
  assert.equal(clear.columns[0].numbers?.min, Date.UTC(2025, 3, 3));

  const mixed = await check(
    'csv',
    'when,n\n2025-04-03,1\n25/06/2025,2\n2025-07-07,3\n2025-02-30,4\n1 May 2025,5\n'
  );
  assert.deepEqual(kinds(mixed), ['mixed', 'date-styles']);
  assert.equal(find(mixed, 'mixed')[0].examples?.[0].text, '2025-02-30');
});

test('values that do not fit their column', async () => {
  const rows = many(50, (at) => [`item ${at}x`, at === 7 ? 'two' : at === 9 ? 'TBD' : wave(at)]);
  const [item] = find(await check('csv', csv([['name', 'quantity'], ...rows])), 'mixed');
  assert.deepEqual(
    [item.count, item.total, item.examples?.map(({ row }) => row)],
    [2, 50, [9, 11]]
  );
  // One that comes back is a label, unless it stands for no value.
  const twice = (word: string) =>
    check('csv', csv([['x', 'n'], ...many(50, (at) => [`I${at}x`, at % 25 ? wave(at) : word])]));
  assert.deepEqual([things(await twice('Free')), notes(await twice('Free'))], [[], ['labels']]);
  assert.deepEqual(things(await twice('TBD')), ['mixed']);
});

test('far-off values are worth a look, and never called wrong', async () => {
  const rows = many(100, (at) => [`item ${at}x`, at === 40 ? 9500 : wave(at)]);
  const result = await check('csv', csv([['name', 'price'], ...rows]));
  assert.deepEqual(kinds(result), ['far-off']);
  assert.equal(find(result, 'far-off')[0].examples?.[0].row, 42);
  assert.equal(result.columns[1].numbers?.leftOut, 1);
  const text = describeFinding(result.findings[0]);
  assert.match(text.why, /may well be right/);
  assert.deepEqual([things(result), notes(result)], [[], ['far-off']]);
  assert.doesNotMatch(JSON.stringify(text), /error|wrong|outlier/i);
  // Too few values to say what is usual.
  assert.deepEqual(kinds(await check('csv', 'name,n\na,1\nb,2\nc,900\n')), []);
});

test('blank cells, repeats, spellings and spaces', async () => {
  const rows: unknown[][] = many(60, (at) => [`T${at + 100}`, ['Leeds', 'York'][at % 2], wave(at)]);
  rows[3][1] = 'leeds';
  rows[4][1] = 'York ';
  rows[5][2] = '';
  rows[6][2] = 'N/A';
  rows[7][1] = '-';
  rows.push([...rows[20]], [...rows[21]]);
  const result = await check('csv', csv([['ticket', 'town', 'score'], ...rows]));
  assert.deepEqual(kinds(result), ['same-rows', 'spellings', 'spaces', 'missing', 'placeholders']);
  assert.equal(result.sameRows, 2);
  assert.equal(find(result, 'missing')[0].count, 2);
});

test('headings: the same twice, none, and a title above them', async () => {
  const result = await check(
    'csv',
    'Report for March\n\nname,total,total,\na,1,2,3\nb,4,5,6\nc,7,8,9\n'
  );
  assert.deepEqual(kinds(result), ['lines-above', 'same-headings', 'blank-headings']);
  assert.equal(find(result, 'lines-above')[0].examples?.[0].row, 3);
  assert.equal(result.columns[3].name, 'Column 4');
  // The row numbers that pandas saves have no heading either.
  assert.deepEqual(kinds(await check('csv', ',name,n\n0,a,5\n1,b,6\n2,c,9\n')), []);
});

test('a total at the end', async () => {
  const rows = many(10, (at) => [`Shop ${at}x`, at + 3]);
  const result = await check('csv', csv([['shop', 'sales'], ...rows, ['Total', 75]]));
  assert.equal(find(result, 'total-row')[0].examples?.[0].row, 12);

  // One row is one thing to check, however many columns it stands out in.
  const orders = many(18, (at) => [1000 + at, `Bread ${at % 4}`, 10 + at]);
  const report = csv([['order', 'product', 'qty'], ...orders, ['Total', '', 351]]);
  assert.deepEqual(kinds(await check('csv', report)), ['total-row']);
  // Another gap in the column is still told, without the one in the total.
  orders[2][1] = '';
  const gap = csv([['order', 'product', 'qty'], ...orders, ['Total', '', 351]]);
  assert.equal(find(await check('csv', gap), 'missing')[0].count, 1);
});

test('nested JSON opens up into columns', async () => {
  const users = many(20, (at) => ({
    id: at + 1,
    address: { city: ['Oslo', 'Rome'][at % 2], geo: { lat: at / 10 } },
    tags: ['a', 'b'],
    score: at === 3 ? null : wave(at),
  }));
  const result = await check(
    'json',
    JSON.stringify({ page: 1, data: { users, teams: [{ id: 1 }] } })
  );
  assert.deepEqual(
    result.columns.map(({ name }) => name),
    ['id', 'address.city', 'address.geo.lat', 'tags', 'score']
  );
  assert.deepEqual(types(result), ['code', 'category', 'number', 'list', 'number']);
  assert.deepEqual(
    result.tables.map(({ name }) => name),
    ['data.users', 'data.teams']
  );
  assert.deepEqual(kinds(result), ['missing']);
  assert.equal((await check('json', JSON.stringify({ users, teams: [{ id: 1 }] }), 1)).rows, 1);
});

test('the other shapes JSON comes in', async () => {
  assert.equal((await check('json', '{"city":["a","b"],"n":[1,2]}')).columnCount, 2);
  assert.equal((await check('json', '{"a":1}\n{"a":2}\n{"a":3}\n')).rows, 3);
  assert.equal((await check('json', '[["a","b"],["x",1],["y",2]]')).rows, 2);
  assert.equal((await check('json', '[1,2,3]')).columns[0].name, 'Value');
  assert.deepEqual(await run('json', '{"theme":"dark"}'), { failure: 'no-table' });
  assert.deepEqual(await run('json', '{"a": 1,'), { failure: 'not-json' });
  assert.deepEqual(await run('json', '['.repeat(200_000)), { failure: 'not-json' });
  const own = await check('json', '[{"__proto__":{"x":1},"constructor":2},{"constructor":3}]');
  assert.deepEqual(
    own.columns.map(({ name }) => name),
    ['__proto__.x', 'constructor']
  );
  assert.equal(({} as Record<string, unknown>).x, undefined);
});

const cell = (at: string, value: string | number, style = 0) =>
  typeof value === 'number'
    ? `<c r="${at}" s="${style}"><v>${value}</v></c>`
    : `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
const styles = '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>';

test('a workbook: stored types, errors, and each sheet on its own', async () => {
  const data = [
    `<row r="1">${cell('A1', 'Name')}${cell('B1', 'Start')}${cell('C1', 'Pay')}</row>`,
    ...many(20, (at) => {
      const row = at + 2;
      const pay =
        at === 4
          ? cell(`C${row}`, '1404')
          : at === 5
            ? `<c r="C${row}" t="e"><v>#DIV/0!</v></c>`
            : at === 6
              ? `<c r="C${row}"><f>1+1</f></c>`
              : cell(`C${row}`, 1400 + at);
      return `<row r="${row}">${cell(`A${row}`, `P${at}`)}${cell(`B${row}`, at === 3 ? '2023-03-18' : 45_000 + at, 1)}${pay}</row>`;
    }),
  ].join('');
  const bytes = workbook(
    [
      { name: 'Old', data: '', state: 'hidden' },
      { name: 'Staff', data },
      {
        name: 'Rooms',
        data: `<row r="3">${cell('B3', 'Room')}${cell('C3', 'Seats')}</row><row r="4">${cell('B4', 'Blue')}${cell('C4', 4)}</row>`,
      },
    ],
    { styles }
  );
  const result = await check('xlsx', bytes);
  assert.deepEqual([result.table, result.rows, types(result)], [1, 20, ['text', 'date', 'number']]);
  assert.deepEqual(kinds(result), ['errors', 'no-results', 'number-text', 'date-text', 'missing']);
  assert.equal(find(result, 'errors')[0].examples?.[0].row, 7);
  assert.equal(find(result, 'missing')[0].count, 2);
  assert.match(
    describeHint({ check: result }) ?? '',
    /^Staff: 20 rows, 4 things to check \(1 of 3 sheets\)$/
  );
  assert.match(
    askAbout('a.xlsx', result, [describeFinding(result.findings[2])]),
    /"Staff" in a\.xlsx/
  );

  const rooms = await check('xlsx', bytes, 2);
  assert.deepEqual(
    rooms.columns.map(({ name }) => name),
    ['Room', 'Seats']
  );
  assert.equal((await check('xlsx', bytes, 0)).rows, 0);
  assert.deepEqual(await run('xlsx', 'not a zip'), { failure: 'damaged' });
});

test('hostile workbooks stop at the limits, and say how much was read', async () => {
  const data = `<row>${cell('A1', 'n')}${cell('B1', 'm')}</row>${many(300_000, (at) => `<row><c><v>${at}</v></c><c><v>${at % 7}</v></c></row>`).join('')}`;
  const big = await check('xlsx', workbook([{ name: 'Big', data }], { styles }));
  assert.ok(big.share! > 0.3 && big.share! < 0.9, String(big.share));
  assert.ok(big.rows < 300_000);
  assert.match(
    describePart(big),
    /read only the first [\d,.]+ rows, about \d+% of the sheet\..*Python can read all of it/
  );
  assert.match(describePart(big, true), /that part\. Download the file to see all of it\.$/);

  // Rows far apart and one cell at the far edge must not become millions of empty cells.
  const sparse = many(
    500,
    (at) =>
      `<row r="${at * 2_000 + 1}">${cell(`A${at * 2_000 + 1}`, at)}${cell(`XFD${at * 2_000 + 1}`, at)}</row>`
  ).join('');
  const started = performance.now();
  await check('xlsx', workbook([{ name: 'Sparse', data: sparse }], { styles }));
  assert.ok(performance.now() - started < 3_000);
});

test('the start of a big CSV file says that it is only the start', async () => {
  const text = csv([['id', 'n'], ...many(1_000, (at) => [at, wave(at)])]);
  const result = await check('csv', text.slice(0, 5_000), undefined, text.length);
  // Its last row was cut in two, so it is not counted.
  assert.equal(result.rows, text.slice(0, 5_000).split('\n').length - 2);
  assert.ok(Math.abs(result.share! - 5_000 / text.length) < 0.01);
  assert.match(
    describeHint({ check: result }) ?? '',
    /(?:found|check|notes?) in the first \d+ rows$/
  );
});

test('text from the file is shown as text, without hidden characters', async () => {
  const result = await check('csv', 'na\u202eme,<b>x</b>\n"a\u0007b\nc",<img src=x>\nd,e\n');
  assert.deepEqual(
    result.columns.map(({ name }) => name),
    ['name', '<b>x</b>']
  );
  assert.deepEqual(result.columns[0].values?.[0].text, 'a b c');
});

test('dates, months and years as headings', async () => {
  const table = (headings: unknown[], first: (at: number) => unknown) =>
    csv([
      ['Product', ...headings],
      ...many(12, (at) => [first(at), ...headings.map((_, column) => wave(at * 7 + column))]),
    ]);
  const name = (at: number) => `Item ${at}x`;
  for (const headings of [
    ['2026-01', '2026-02', '2026-03'],
    ['Jan 2026', 'Feb 2026', 'Mar 2026'],
    ['Q1 2026', 'Q2 2026'],
    ['2026-01-01', '2026-02-01', '2026-03-01'],
    ['2025', '2024', '2023'],
    ['2025'],
    many(31, (at) => at + 1),
  ]) {
    const result = await check('csv', table(headings, name));
    assert.deepEqual(kinds(result), [], String(headings));
    assert.equal(result.rows, 12);
    assert.equal(result.columns[1].name, String(headings[0]));
  }
  // Dates over dates are the first row of the data.
  const data = many(12, (at) => [`2026-01-${10 + at}`, `2026-02-${10 + at}`, wave(at)]);
  assert.deepEqual(kinds(await check('csv', csv(data))), ['no-headings']);
});

test('headings over two rows are joined, but unknown values are not headings', async () => {
  const rows = many(12, (at) => [`C${at}x`, 5 + (at % 4), wave(at), 3 + (at % 5), wave(at + 40)]);
  const result = await check(
    'csv',
    csv([['', 'Budget', '', 'Actual', ''], ['Client', 'Units', 'Value', 'Units', 'Value'], ...rows])
  );
  assert.deepEqual([things(result), result.rows], [['two-headings'], 12]);
  assert.deepEqual(
    result.columns.map(({ name }) => name),
    ['Client', 'Budget Units', 'Budget Value', 'Actual Units', 'Actual Value']
  );
  const animals = many(12, (at) => [`A${at}x`, 20 + at, wave(at)]);
  const unknown = await check(
    'csv',
    csv([['Animal', 'Age', 'Weight'], ['Yeti', 'unknown', 'unknown'], ...animals])
  );
  assert.deepEqual([things(unknown), unknown.rows], [['mixed'], 13]);
});

test('the table under pairs of details, as on an invoice', async () => {
  const lines = many(8, (at) => [`Service ${at}x`, at + 1, 10, (at + 1) * 10]);
  const result = await check(
    'csv',
    csv([
      ['Invoice', 'INV-77'],
      ['Date', '2026-04-02'],
      [],
      ['Description', 'Qty', 'Rate', 'Amount'],
      ...lines,
      ['Subtotal', '', '', 360],
      ['VAT 20%', '', '', 72],
      ['Total', '', '', 432],
    ])
  );
  assert.deepEqual([things(result), notes(result)], [['lines-above', 'total-row'], []]);
  assert.deepEqual([result.leftOutRows, result.columns[3].numbers?.max], [3, 80]);
});

test('one style is said in the column, mixed styles are a finding', async () => {
  const mixed = await check(
    'csv',
    csv([['ref', 'paid'], ...many(20, (at) => [`A${at}x`, `${at % 4 ? '' : '$'}${10 + at}.50`])])
  );
  assert.deepEqual(things(mixed), ['number-styles']);
  // In JSON a program meets the text as it is, so there it stays a finding.
  const json = many(20, (at) => ({ ref: `A${at}x`, paid: `${wave(at)}` }));
  assert.deepEqual(things(await check('json', JSON.stringify(json))), ['number-text']);
});

test('numbers that can not be added up as they are', async () => {
  const column = (make: (at: number) => unknown) =>
    check('csv', csv([['ref', 'amount'], ...many(30, (at) => [`A${at}x`, make(at)])], ';'));
  const money = await column((at) => `${at % 3 ? '\u00a3' : '$'}${10 + at}.20`);
  assert.deepEqual([things(money), money.columns[1].numbers], [['mixed-currencies'], undefined]);
  assert.match(tell(money, 'mixed-currencies'), /20 like "\u00a3\d+\.20" and 10 like "\$/);
  const percent = await column((at) => (at % 2 ? `${at}.5%` : `0.0${10 + at}`));
  assert.deepEqual([things(percent), percent.columns[1].numbers], [['mixed-percent'], undefined]);
  const unclear = await column((at) => `${1 + (at % 8)}.${234 + at}`);
  assert.deepEqual([things(unclear), unclear.columns[1].numbers], [['unclear-numbers'], undefined]);
  assert.match(tell(unclear, 'unclear-numbers'), /"1\.234" \(row 2\) could be 1\.234 or 1,234/);
  // Excel writes a dash for zero.
  const zero = await column((at) => (at % 4 ? `$${10 + at}.00 ` : ' $-   '));
  assert.deepEqual([things(zero), zero.columns[1].numbers?.min], [[], 0]);
});

test('end rows are left out of the numbers, whatever they are called', async () => {
  const rows = many(12, (at) => [`2026-01-${10 + at}`, 5 + (at % 4), 40 + at * 3]);
  const sum = (at: 1 | 2) => rows.reduce((all, row) => all + Number(row[at]), 0);
  const totals = [sum(1), sum(2)];
  const table = (...ends: unknown[][]) =>
    check('csv', csv([['Day', 'Orders', 'Sales'], ...rows, ...ends]));
  for (const label of [
    'Total',
    'TOTAL:',
    'Grand total',
    'Summe',
    'Gesamt',
    'Somme',
    'All shops',
    '',
  ]) {
    const result = await table([label, ...totals]);
    assert.deepEqual([kinds(result), result.leftOutRows], [['total-row'], 1], label);
    assert.equal(result.columns[2].numbers?.max, 73, label);
    assert.equal(result.rows, 13);
  }
  assert.match(tell(await table(['', ...totals]), 'total-row'), /Row 14 adds up the rows above it/);
  const text = tell(await table(['Total', ...totals]), 'total-row');
  assert.match(text, /^Row 14 looks like a total\nIt is left out of the numbers below\./);
  // An average, and a note below the total.
  const both = await table(['Total', ...totals], ['Average', totals[0] / 12, totals[1] / 12]);
  assert.equal(both.leftOutRows, 2);
  const note = await table(['Total', ...totals], ['Source: the till', '', '']);
  assert.deepEqual([things(note), note.leftOutRows], [['total-row'], 2]);
  const grades = many(12, (at) => [`Pupil ${at}x`, 60 + at, 90 - at]);
  const marks = [['Pupil', 'Maths', 'Art'], ...grades, ['Class average', 65.5, 84.5]];
  assert.equal((await check('csv', csv(marks))).leftOutRows, 1);

  // A company of that name, or a last row like the others, stays.
  const staff = many(8, (at) => [`Firm ${at}x`, 300 + at * 7, 1950 + at]);
  const firms = await check(
    'csv',
    csv([['Firm', 'Staff', 'Founded'], ...staff, ['Total', 340, 1924]])
  );
  assert.deepEqual([kinds(firms), firms.leftOutRows ?? 0], [[], 0]);
});

test('notes are counted apart from things to check', async () => {
  const rows: unknown[][] = many(60, (at) => [`T${at}x`, wave(at)]);
  rows[4][1] = '';
  const result = await check('csv', csv([['ticket', 'score'], ...rows]));
  assert.deepEqual([things(result), notes(result)], [[], ['missing']]);
  assert.equal(describeHint({ check: result }), '60 rows, 1 note');
  rows[9][1] = 'TBD';
  const both = await check('csv', csv([['ticket', 'score'], ...rows]));
  assert.equal(describeHint({ check: both }), '60 rows, 1 thing to check');
});

test('a word that Python reads as blank is named', async () => {
  const rows = many(60, (at) => [`T${at}x`, ['NA', 'EMEA', 'APAC'][at % 3]]);
  const result = await check('csv', csv([['ticket', 'Region'], ...rows]));
  assert.deepEqual(notes(result), ['missing']);
  assert.match(tell(result, 'missing'), /Region: 20 of 60 say "NA", which Python reads as blank/);
  // pandas keeps "none", so it is named without being counted as blank.
  const extras = many(60, (at) => [`T${at}x`, ['None', 'none', 'cheese'][at % 3]]);
  const both = await check('csv', csv([['ticket', 'Extra'], ...extras]));
  assert.equal(both.columns[1].missing, 20);
  assert.match(tell(both, 'missing'), /"None".*"none"/s);
});

test('codes in other languages, and by their look alone', async () => {
  const phone = (at: number) => 612_000_000 + at * 7_919;
  const table = (heading: string, make: (at: number) => unknown) =>
    check('csv', csv([['x', heading], ...many(40, (at) => [`P${at}x`, make(at)])]));
  for (const heading of [
    'Tel\u00e9fono',
    'T\u00e9l\u00e9phone',
    'Telefonnummer',
    '\u96fb\u8a71',
    'Kontakt',
  ])
    assert.equal(types(await table(heading, phone))[1], 'code', heading);
  for (const heading of ['PLZ', 'Code postal', '\u0418\u043d\u0434\u0435\u043a\u0441'])
    assert.equal(types(await table(heading, (at) => 10_115 + at * 211))[1], 'code', heading);
  // Money stays money, however long it is.
  const big = (at: number) => 300_000_000 + ((at * 7_919_993) % 600_000_000);
  assert.equal(types(await table('Revenue', big))[1], 'number');
  assert.equal(types(await table('GMV', (at) => big(at * 13)))[1], 'number');
  // A first column that counts, up or down, numbers the rows.
  for (const step of [1, -1]) {
    const rows = many(40, (at) => [4_000 + at * step, wave(at)]);
    const result = await check('csv', csv([['Zeile', 'Wert'], ...rows]));
    assert.deepEqual(types(result), ['code', 'number']);
    const twice = await check('csv', csv([['Zeile', 'Wert'], ...rows, rows[7]]));
    assert.deepEqual([types(twice), things(twice)], [['code', 'number'], ['same-rows']]);
  }
});

test('far-off values: zeros, scores and sums spread by multiples are not', async () => {
  // Spread evenly by multiples, with one zero.
  const views = many(200, (at) => [`V${at}x`, at === 90 ? 0 : Math.round(20 * 1.03 ** at)]);
  assert.deepEqual(kinds(await check('csv', csv([['page', 'views'], ...views]))), []);
  const scores = many(120, (at) => [`R${at}x`, at % 30 ? 4 + (at % 2) : 1]);
  assert.deepEqual(kinds(await check('csv', csv([['who', 'How was it'], ...scores]))), []);
  const prices = many(100, (at) => [`I${at}x`, at === 40 ? '9500.00' : wave(at).toFixed(2)]);
  const far = await check('csv', csv([['name', 'price'], ...prices]));
  assert.match(tell(far, 'far-off'), /between \d+\.\d\d and \d+\.\d\d$/);
});

test('a file that is not what its name says, or not UTF-8', async () => {
  for (const bytes of [
    Buffer.from('504b0304140000000800', 'hex'),
    Buffer.from('d0cf11e0a1b11ae10000', 'hex'),
    Buffer.from('%PDF-1.7\n1 0 obj'),
    Buffer.from('<!DOCTYPE html><html><body><table></table></body></html>'),
  ])
    assert.deepEqual(await run('csv', bytes), { failure: 'not-csv' });
  assert.match(describeFailure('not-csv').detail, /save it as CSV or \.xlsx/);
  // A file that Run made has no copy to attach, and nobody to ask.
  for (const failure of ['damaged', 'not-csv', 'too-slow'] as const)
    assert.doesNotMatch(describeFailure(failure, true).detail, /attach|ask|save it as/i);

  const latin = await check('csv', Buffer.from('Stadt,n\nK\xf6ln,1\nBonn,2\n', 'latin1'));
  assert.deepEqual([things(latin), notes(latin)], [[], ['encoding']]);
  // Cyrillic read as Western letters is nearly all accents.
  const cyrillic = Buffer.from(
    '\xc4\xe0\xf2\xe0,n\n\xcc\xee\xf1\xea\xe2\xe0,1\n\xd2\xf3\xeb\xe0,2\n',
    'latin1'
  );
  const unsure = await check('csv', cyrillic);
  assert.deepEqual(things(unsure), ['encoding']);
  assert.match(tell(unsure, 'encoding'), /save the file again as CSV UTF-8/);
});

test('the prompt for a model carries each finding with its rows or its reason', async () => {
  const result = await check('csv', 'Order,Total\nA1,5\nA2,"7\nA3,9\nA4,2\n');
  const prompt = askAbout(
    'sales.csv',
    result,
    result.findings.map((finding) => describeFinding(finding))
  );
  assert.match(prompt, /^In sales\.csv, the data check found:/);
  assert.match(prompt, /opens on row 3/);
  assert.match(prompt, /Does this matter for my file\? If so, what should I do\?$/);
});

test('a workbook opens on its fullest sheet, and always says that there are others', async () => {
  const sheet = (rows: number, columns = 3) =>
    many(rows, (at) => {
      const cells = many(columns, (column) =>
        cell(
          `${'ABC'[column]}${at + 1}`,
          at ? (column ? at * 3 + column : `R${at}x`) : `H${column}`
        )
      );
      return `<row r="${at + 1}">${cells.join('')}</row>`;
    }).join('');
  const bytes = workbook([
    { name: 'Notes', data: sheet(90, 1) },
    { name: 'Raw', data: sheet(200), state: 'hidden' },
    { name: 'Sales', data: sheet(31) },
  ]);
  const result = await check('xlsx', bytes);
  assert.deepEqual([result.tables[result.table].name, result.rows], ['Sales', 30]);
  assert.equal(
    describeHint({ check: result }),
    'Sales: 30 rows, nothing odd found (1 of 3 sheets)'
  );
});

test('formulas that were never worked out are named, by column', async () => {
  const rows = many(12, (at) => {
    const row = at + 2;
    // As openpyxl writes one, and as Excel writes an empty result.
    const total = `<c r="C${row}"><f>B${row}*2</f><v></v></c>`;
    const note = `<c r="D${row}" t="str"><f>IF(1,"")</f><v></v></c>`;
    return `<row r="${row}">${cell(`A${row}`, `R${at}x`)}${cell(`B${row}`, at + 1)}${total}${note}</row>`;
  });
  const head = `<row r="1">${cell('A1', 'Item')}${cell('B1', 'Qty')}${cell('C1', 'Total')}${cell('D1', 'Note')}</row>`;
  const result = await check('xlsx', workbook([{ name: 'S', data: head + rows.join('') }]));
  assert.deepEqual([things(result), notes(result)], [['no-results'], ['empty-columns']]);
  assert.deepEqual(
    find(result, 'empty-columns').map(({ column }) => column),
    ['Note']
  );
  assert.match(
    tell(result, 'no-results'),
    /12 formulas have no saved result[\s\S]*Total: 12 cells/
  );
});

test('emails and spellings', async () => {
  const table = (make: (at: number) => unknown[], headings = ['Email', 'Team']) =>
    check('csv', csv([headings, ...many(60, make)]));
  const result = await table((at) => [
    at === 5 ? 'p5.example.com' : `p${at}@example.com`,
    at === 6 ? 'RED' : ['Red', 'Blue'][at % 2],
  ]);
  assert.deepEqual(things(result), ['mixed', 'spellings']);
  assert.match(tell(result, 'mixed'), /isn't an email address: "p5\.example\.com" \(row 7\)/);
  // Ohms and megohms, or carbon monoxide and cobalt.
  for (const pair of [
    ['mW', 'MW'],
    ['CO', 'Co'],
  ])
    assert.deepEqual(kinds(await table((at) => [`p${at}@example.com`, pair[at % 2]])), []);
  // Free text is no list of words to count.
  const comments = await table((at) => [
    at,
    at % 20 ? `Note ${at}x` : at % 40 ? 'Nothing' : 'nothing',
  ]);
  assert.deepEqual(things(comments), []);
  assert.deepEqual(things(await table((at) => [at, ['yes', 'no', 'Y'][at % 3]])), ['spellings']);
});

test('numbers that differ never read the same', async () => {
  const read = async (make: (at: number) => string) => {
    const result = await check(
      'csv',
      csv([['who', 'size'], ...many(60, (at) => [`P${at}x`, make(at)])])
    );
    const [range, middle] = describeColumn(result.columns[1], 60);
    const [, q1, q3] = /between (\S+) and (\S+)$/.exec(middle)!;
    assert.notEqual(q1, q3);
    return { range, far: tell(result, 'far-off') };
  };
  const tiny = await read((at) => (at === 9 ? '9.1e-05' : `${20 + (at % 30)}e-9`));
  assert.doesNotMatch(tiny.far, /between 0 /);
  assert.match(tiny.range, /^0\.00000002 to 0\.000091$/);
  const long = await read((at) => (at === 9 ? '1000.9' : `1000.1234${10 + (at % 30)}778899`));
  assert.match(long.far, /between 1,000\.1234\d+ and 1,000\.1234\d+$/);
  const whole = await read((at) => (at === 9 ? '12345999' : String(12_345_670 + (at % 9))));
  assert.equal(whole.range, '12,345,670 to 12,345,999');
});

test('clean files that look odd have nothing to check', async () => {
  const files: Record<string, unknown[][]> = {
    'flags, one early and one in the last row': [
      ['order', 'price', 'returned', 'refunded'],
      ...many(30, (at) => [1000 + at, wave(at), Number(at % 25 === 4), Number(at % 25 === 4)]),
    ],
    'a last customer called Max': [
      ['Name', 'Age', 'Height'],
      ...many(29, (at) => [`N${at}x`, 28 + (at % 12), 168 + (at % 14)]),
      ['Max', 34, 175],
    ],
    'a department called Media': [
      ['Department', 'Staff', 'Score'],
      ...['Sales', 'Finance', 'Legal', 'Support', 'Design'].map((name, at) => [
        name,
        9 + at * 15,
        69,
      ]),
      ['Media', 39, 69],
    ],
    'tiny numbers': [
      ['sample', 'a', 'b'],
      ...many(25, (at) => [`S${at}x`, `${1 + at / 100}e-12`, `${2 - at / 100}e-11`]),
    ],
    'corrections that cancel out': [
      ['day', 'a', 'b'],
      ...many(21, (at) => [`D${at}x`, [0.1, 0.2, -0.3, 0][at % 4], [0.7, -0.6, -0.1, 0][at % 4]]),
    ],
    'school grades': [['Pupil', 'Grade'], ...many(60, (at) => [`P${at}x`, at % 13 || 'K'])],
    'places in a race': [['Driver', 'Place'], ...many(40, (at) => [`D${at}x`, at % 8 || 'DNF'])],
    'ages with an open end': [
      ['Age', 'People'],
      ...many(85, (at) => [at, 3000 + ((at * 37) % 900)]),
      ['85+', 3100],
    ],
    'below what a test can measure': [
      ['Sample', 'Lead'],
      ...many(40, (at) => [`S${at}x`, at % 8 ? wave(at) : '<0.5']),
    ],
    'row numbers from 1': [['', 'mpg'], ...many(32, (at) => [at + 1, wave(at)])],
    'row numbers with gaps': [['', 'mpg'], ...many(32, (at) => [at * 3 + 2, wave(at)])],
    'doses as headings': [
      ['Patient', 100, 200, 500],
      ...many(20, (at) => [`P${at}x`, wave(at), wave(at + 30), wave(at + 60)]),
    ],
    'periods as headings': [
      ['Region', 1, 2, 3],
      ...many(12, (at) => [`R${at}x`, 40 + ((at * 7) % 9), 30 + ((at * 5) % 11), 35 + (at % 5)]),
    ],
  };
  for (const [name, rows] of Object.entries(files)) {
    const result = await check('csv', csv(rows));
    assert.deepEqual([things(result), result.leftOutRows ?? 0], [[], 0], name);
    assert.equal(result.rows, rows.length - 1, name);
  }
  // Words that come back are told, since Python can't add up such a column.
  const grades = await check('csv', csv(files['school grades']));
  assert.deepEqual(notes(grades), ['labels']);
  assert.match(tell(grades, 'labels'), /Grade: 5 of 60: "K" \(5 times\)/);
});

test('row names without a heading, as R writes them', async () => {
  const rows = many(12, (at) => [`Car ${at}x`, wave(at), 4 + (at % 3)]);
  const table = (headings: unknown[], body: unknown[][] = rows) =>
    check('csv', csv([headings, ...body]));
  const names = ({ columns }: DataCheck) => columns.map(({ name }) => name);
  const result = await table(['mpg', 'cyl']);
  assert.deepEqual([kinds(result), names(result)], [[], ['Row names', 'mpg', 'cyl']]);
  assert.deepEqual(types(result), ['text', 'number', 'number']);
  // One row in ten may be short, but not more.
  const short = (count: number) => rows.map((row, at) => (at < count ? row.slice(0, 2) : row));
  assert.equal(names(await table(['mpg', 'cyl'], short(1)))[0], 'Row names');
  assert.equal(names(await table(['mpg', 'cyl'], short(2)))[0], 'mpg');
  // A separator at the end of each row is no column.
  const ended = rows.map((row) => [...row, '']);
  assert.deepEqual(names(await table(['car', 'mpg', 'cyl'], ended)).slice(0, 3), [
    'car',
    'mpg',
    'cyl',
  ]);
});

test('numbers as headings, or the first row of the data', async () => {
  const table = (first: unknown[]) =>
    check(
      'csv',
      csv([first, ...many(20, (at) => [`P${at}x`, 50 - at, 20 + ((at * 7) % 40), 10 + (at % 9)])])
    );
  assert.deepEqual(kinds(await table(['Patient', 5, 10, 50])), []);
  // They go up, but so would one row in six.
  assert.deepEqual(kinds(await table(['Ann', 12, 31, 48])), ['no-headings']);
  assert.deepEqual(kinds(await table(['Ann', 50, 10, 25])), ['no-headings']);
  // One word above numbers is a value that isn't known yet.
  assert.deepEqual(kinds(await table(['Ann', 50, 10, 'soon'])), ['no-headings', 'mixed']);
  // When every row goes up the same way, the first is one of them.
  const steady = many(20, (at) => [`P${at}x`, at, at + 5, at + 10]);
  assert.deepEqual(kinds(await check('csv', csv(steady))), ['no-headings']);
});

test('a wide workbook, and JSON whose columns come late', async () => {
  const toLetters = (at: number): string =>
    (at > 25 ? toLetters(Math.floor(at / 26) - 1) : '') + String.fromCharCode(65 + (at % 26));
  const data = many(4, (row) => {
    const cells = many(900, (at) => cell(`${toLetters(at)}${row + 1}`, row ? row * at : `H${at}`));
    return `<row r="${row + 1}">${cells.join('')}</row>`;
  });
  const wide = await check('xlsx', workbook([{ name: 'Wide', data: data.join('') }]));
  assert.deepEqual([wide.columns.length, wide.columnCount], [500, 900]);
  assert.match(describePart(wide), /first 500 of 900 columns/);

  // 990,000 rows with one value, then a row with 499 more: filled in, that is half a billion cells.
  const late = `[${'{"a":1},'.repeat(990_000)}{${many(499, (at) => `"k${at}":1`).join()}}]`;
  const result = await check('json', late);
  assert.deepEqual([result.rows, result.columns.length, result.columnCount], [990_001, 3, 500]);
  assert.match(describePart(result), /first 3 of 500 columns/);
});

test('long files stop at a limit, and say how much was read', async () => {
  const lists = await check('json', `[["a","b"],${'[1,2],'.repeat(1_100_000)}[1,2]]`);
  assert.equal(lists.rows, 999_999);
  assert.match(describePart(lists), /first 999,999 rows, about 91% of the file/);
  const row = `[${many(40, () => 1).join()}]`;
  assert.equal((await check('json', `[${`${row},`.repeat(99_999)}${row}]`)).share, 0.75);
  // In CSV, rows far shorter than the headings.
  const bare = await check(
    'csv',
    `${many(500, (at) => `h${at}`).join()}\n${'1\n'.repeat(900_000)}`
  );
  assert.deepEqual([bare.rows, bare.columns.length, bare.columnCount], [900_000, 3, 500]);
  const items = await check('json', `[${'{"a":1},'.repeat(1_100_000)}{"a":1}]`);
  assert.match(describePart(items), /first 1,000,000 rows, about 91% of the file/);
  const item = `{${many(8, (at) => `"${at}":1`).join()}}`;
  const full = await check('json', `[${`${item},`.repeat(399_999)}${item}]`);
  assert.deepEqual([full.rows, full.columns.length, full.share], [375_000, 8, 375_000 / 400_000]);
  // The limit falls inside a row here, and every column is still checked.
  const nine = `${many(9, (at) => `h${at}`).join()}\n${`${many(9, (at) => at).join()}\n`.repeat(350_000)}`;
  const uneven = await check('csv', nine);
  assert.deepEqual([uneven.rows, uneven.columns.length, uneven.columnCount], [333_333, 9, 9]);
  assert.doesNotMatch(describePart(uneven), /columns/);
});

test('counts by device are numbers, and phone numbers are not', async () => {
  const table = (heading: string, make: (at: number) => unknown) =>
    check('csv', csv([['x', heading], ...many(40, (at) => [`P${at}x`, make(at)])]));
  for (const heading of ['Mobile', 'Phone', 'Cell', 'Handy']) {
    assert.equal(types(await table(heading, (at) => 1000 + at * 211))[1], 'number', heading);
    // Eight digits, as in Norway or Singapore, but not seven.
    assert.equal(types(await table(heading, (at) => 40_100_000 + at * 77_919))[1], 'code', heading);
    assert.equal(types(await table(heading, (at) => 4_010_000 + at * 7_919))[1], 'number', heading);
  }
  assert.equal(types(await table('Mobile visits', (at) => 40_100_000 + at * 77_919))[1], 'number');
  assert.equal(
    types(await table('Phone', (at) => `(555) ${100 + at}-${1000 + at * 7}`))[1],
    'code'
  );
});

test('names from the file show no hidden characters', async () => {
  const data = `<row r="1">${cell('A1', 'n')}</row><row r="2">${cell('A2', 1)}</row>`;
  const result = await check(
    'xlsx',
    workbook([
      { name: 'Pay\u202eroll', data },
      { name: 'B', data },
    ])
  );
  assert.match(describeHint({ check: result }) ?? '', /^Payroll: 1 row/);
  assert.match(askAbout('a\u202e.xlsx', result, []), /^In "Payroll" in a\.xlsx, /);
});

test('each limit, on both sides', async () => {
  const table = (rows: readonly (readonly unknown[])[], ...headings: string[]) =>
    check('csv', csv([headings, ...rows]));
  const name = (at: number) => `N${at}x`;
  const has = (result: DataCheck, kind: FindingKind) => kinds(result).includes(kind);

  // At least 8 in 10 are numbers.
  const odd = (count: number) =>
    table(
      many(50, (at) => [name(at), at < count ? `${name(at)} old` : wave(at)]),
      'who',
      'size'
    );
  assert.deepEqual([kinds(await odd(10)), types(await odd(10))[1]], [['mixed'], 'number']);
  assert.deepEqual([kinds(await odd(11)), types(await odd(11))[1]], [[], 'text']);

  // Far off: from 12 values, up to 1 in 50 of them, and three times the middle half away.
  const far = (count: number, ...values: number[]) =>
    table(
      many(count, (at) => [name(at), values[at] ?? 100 + (at % 11)]),
      'who',
      'size'
    );
  assert.equal(has(await far(12, 900), 'far-off'), true);
  assert.equal(has(await far(11, 900), 'far-off'), false);
  assert.equal(has(await far(100, 900, 910), 'far-off'), true);
  assert.equal(has(await far(100, 900, 910, 920), 'far-off'), false);
  // Half of them are between 102 and 107 or 108.
  assert.equal(has(await far(110, 130), 'far-off'), true);
  assert.equal(has(await far(110, 119), 'far-off'), false);

  // Repeats: only when there are over three times as many as chance alone would give.
  const same = (kindsOfTeam: number) =>
    table(
      many(40, (at) => [`A${at % 20}x`, `T${(at % 20) % kindsOfTeam}x`]),
      'one',
      'two'
    );
  assert.equal(has(await same(3), 'same-rows'), true);
  assert.equal(has(await same(2), 'same-rows'), false);

  // Nine digits: labels when they start with fewer than five different ones.
  const nine = (starts: number) =>
    table(
      many(40, (at) => [
        name(at),
        `${1 + (at % starts)}${String(at * 1_234_567).padStart(8, '0')}`,
      ]),
      'who',
      'Kontakt'
    );
  assert.deepEqual([types(await nine(4))[1], types(await nine(5))[1]], ['code', 'number']);
  // Counting up numbers the rows, unless the heading is a measure.
  const steps = (heading: string) =>
    table(
      many(20, (at) => [at * 2, wave(at)]),
      heading,
      'x'
    );
  assert.deepEqual(
    [types(await steps('Row'))[0], types(await steps('Depth'))[0]],
    ['code', 'number']
  );

  // A sum of three amounts, exactly, or loosely when it says that it is a total.
  const ending = (rows: unknown[][], last: unknown[]) =>
    table([...rows, last], 'shop', 'a', 'b').then(({ leftOutRows = 0 }) => leftOutRows);
  const amounts = (...list: number[]) =>
    many(6, (at) => [name(at), list[at] ?? 0, (list[at] ?? 0) * 3]);
  assert.equal(await ending(amounts(5, 9, 7), ['All', 21, 63]), 1);
  assert.equal(await ending(amounts(5, 9), ['All', 14, 42]), 0);
  assert.equal(await ending(amounts(5, 9, 7), ['All', 21, 62]), 0);
  assert.equal(await ending(amounts(500, 900, 700), ['Total sales', 2109, 40]), 1);
  assert.equal(await ending(amounts(500, 900, 700), ['Total sales', 2120, 40]), 0);
  // A shop called that somewhere above is a shop.
  const shops = amounts(5, 9, 7, 8, 6, 4);
  assert.equal(await ending(shops, ['Total', 39, 40]), 1);
  assert.equal(await ending([['Total', 3, 9], ...shops], ['Total', 42, 40]), 0);
  // The mean has to be right in every column, to one part in a hundred.
  assert.equal(await ending(shops, ['Average', 6.55, 19.6]), 1);
  assert.equal(await ending(shops, ['Average', 6.5, 19.8]), 0);
  assert.equal(await ending(shops, ['Mean Street', 6.5, 30]), 0);
  // Only the last three rows can be the end of the table.
  const notesBelow = (count: number) =>
    ending(
      [...shops, ['Total', 39, 117], ...many(count - 1, (at) => [`Note ${at}`, '', ''])],
      ['Source', '', '']
    );
  assert.deepEqual([await notesBelow(2), await notesBelow(3)], [3, 0]);

  // A title fills fewer than half of the columns.
  const above = (count: number) =>
    check(
      'csv',
      csv([
        ['Title', ...many(count - 1, () => 'x'), ...many(6 - count, () => '')],
        many(6, (at) => `H${at}`),
        ...many(9, (at) => many(6, (column) => wave(at * 6 + column))),
      ])
    );
  assert.equal(has(await above(2), 'lines-above'), true);
  assert.equal(has(await above(3), 'lines-above'), false);
  // Two rows of headings need numbers below at least two of them.
  const groups = (numbers: number) =>
    check(
      'csv',
      csv([
        ['', 'Group', ''],
        ['Who', 'One', 'Two'],
        ...many(9, (at) => [name(at), numbers ? wave(at) : 'a', numbers > 1 ? wave(at + 9) : 'b']),
      ])
    );
  assert.deepEqual(
    [has(await groups(2), 'two-headings'), has(await groups(1), 'two-headings')],
    [true, false]
  );

  // Mostly accents: text in an alphabet of its own, not a Western European one.
  const accents = (word: string) => check('csv', Buffer.from(`${word},b\n1,2\n`, 'latin1'));
  assert.deepEqual(things(await accents('\xe9\xe9\xe9aaaa')), ['encoding']);
  assert.deepEqual(notes(await accents('\xe9\xe9aaaa')), ['encoding']);

  // Years: two digits from 69 on are the last century, as Python has it.
  const years = await table(
    [
      ['01/13/68', 1],
      ['01/14/69', 2],
    ],
    'when',
    'n'
  );
  assert.equal(years.columns[0].numbers?.min, Date.UTC(1969, 0, 14));
  assert.equal(years.columns[0].numbers?.max, Date.UTC(2068, 0, 13));
  // 1.2.34 is a version, and with dots the day always comes first.
  const versions = await table(
    many(12, (at) => [name(at), `1.2.${34 + at}`]),
    'app',
    'release'
  );
  assert.equal(types(versions)[1], 'code');
  const dots = await table(
    many(12, (at) => [`0${1 + (at % 9)}.02.2025`, at]),
    'when',
    'n'
  );
  assert.deepEqual([kinds(dots), dots.columns[0].numbers?.max], [[], Date.UTC(2025, 1, 9)]);
});

test('real files, against what pandas reads and what a person sees', async () => {
  const near = (result: DataCheck, at: number, expected: readonly number[]) => {
    const { min, q1, median, mean, q3, max } = result.columns[at].numbers!;
    [min, q1, median, mean, q3, max].forEach((value, place) =>
      assert.ok(Math.abs(value - expected[place]) < 1e-6 * Math.abs(expected[place]), `${value}`)
    );
  };
  const states = await check('csv', urbanization);
  assert.deepEqual([kinds(states), states.rows, types(states)], [[], 56, ['text', 'number']]);
  near(states, 1, [8.256294, 9.87012875, 10.63233, 10.532500607, 11.1595575, 13.44057]);

  const donations = await check('csv', prideDonations);
  assert.deepEqual([kinds(donations), donations.leftOutRows], [['total-row'], 1]);
  assert.match(tell(donations, 'total-row'), /Row 32 says "Grand Total"/);
  near(donations, 1, [500, 3250, 10500, 53481.338666667, 44262.5, 601500]);

  const counties = await check('csv', households);
  assert.deepEqual([things(counties), notes(counties)], [['spaces'], ['far-off']]);
  assert.match(tell(counties, 'spaces'), /County: 48 cells, such as "Kenya {3}" \(row 2\)/);
  // The country stands among its counties.
  assert.match(tell(counties, 'far-off'), /Population: "47213282" \(row 2\)/);
  near(counties, 1, [141909, 605414.75, 891859.5, 1967220.083333333, 1150202, 47213282]);

  const colonies = await check('csv', Buffer.from(bees, 'latin1'));
  assert.deepEqual(things(colonies), [
    'uneven-rows',
    'lines-above',
    'blank-headings',
    'mixed',
    'same-rows',
  ]);
  assert.deepEqual([colonies.rows, colonies.sameRows], [63, 5]);
  assert.deepEqual(
    find(colonies, 'mixed').map(({ count }) => count),
    [3, 4, 5, 3, 2, 4]
  );
});
