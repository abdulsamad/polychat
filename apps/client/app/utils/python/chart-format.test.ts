// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PythonChart } from 'utils';
import {
  createBinFormat,
  createCellFormat,
  createChartFormat,
  createLabelFormat,
  createPlaceFormat,
  createUnitFormat,
  formatShare,
  formatShareBriefly,
  formatValue,
  getChartTable,
  getTimes,
  nameAxis,
} from './chart-format';
import { areTimeNames } from './chart-labels';

const short = (labels: unknown[]) => labels.map((label) => createLabelFormat(labels).short(label));

test('dates show only what tells them apart, and in full when asked', () => {
  const times = ['2024-03-01T09:00:00', '2024-03-01T09:15:00'];
  assert.deepEqual(short(times), ['09:00', '09:15']);
  assert.match(createLabelFormat(times).full(times[1]), /2024.*09:15/);
  assert.ok(short(['2024-03-01', '2024-03-02']).every((day) => !day.includes('2024')));
  assert.ok(short(['2023-12-31', '2024-01-01']).every((day) => /202[34]/.test(day)));
  assert.equal(createLabelFormat(['2024-03-01', 'Total']).isDates, false);
});

test('years are not grouped, and small values are not shown as 0', () => {
  assert.deepEqual(short([2023, null, 2024]), ['2023', '(blank)', '2024']);
  assert.match(formatValue(0.0000001), /1/);
  assert.match(formatValue(0.00034), /34$/);
  assert.equal(formatValue(null), '-');
});

test('a category without a name says so', () => {
  assert.deepEqual(short(['North', '', '  ', null]), ['North', '(blank)', '(blank)', '(blank)']);
  assert.equal(createLabelFormat(['2024-03-01', null]).full(null), '(blank)');
});

test('numbers get fewer decimals the larger they are, and money always two', () => {
  assert.deepEqual([37.8884, 60_341.0363, 0.03456, 5].map(formatValue), [
    '37.89',
    '60,341',
    '0.0346',
    '5',
  ]);
  const dollars = createUnitFormat('$');
  assert.deepEqual([60_341.0363, 27.1, 40].map(dollars.value), ['$60,341.04', '$27.10', '$40']);
});

test('different numbers in one chart read differently', () => {
  const uptime = createUnitFormat('%', [99.95, 99.96, 100]);
  assert.deepEqual([99.95, 99.96, 100].map(uptime.value), ['99.95%', '99.96%', '100%']);
  const close = [120.01, 120.04, 120.09];
  assert.equal(new Set(close.map(createUnitFormat('', close).value)).size, 3);
  assert.notEqual(createUnitFormat('%', [99.996]).value(99.996), '100%');
  const long = [1_234_567_890_123_456, 1_234_567_890_123_499];
  assert.equal(new Set(long.map(createUnitFormat('', long).value)).size, 2);
  const sums = createUnitFormat('', [0.1 + 0.2, 0.3, 1 / 3]);
  assert.deepEqual([0.1 + 0.2, 1 / 3].map(sums.value), ['0.3', '0.333']);
  // A difference too small to see in a wide range doesn't need its digits.
  const wide = createUnitFormat('', [0.5, 500.123, 500.124]);
  assert.equal(wide.value(500.123), '500.1');
  const bars = createUnitFormat('$').labels([15_300, 15_310]);
  assert.notEqual(bars(15_300), bars(15_310));
});

test('a heatmap uses one style that keeps its cells apart, or none', () => {
  const read = (values: number[], isCorrelation = false, unit?: string) => {
    const format = createCellFormat(values, isCorrelation, unit);
    return format && values.map(format);
  };
  assert.deepEqual(read([99.95, 99.99, 100], false, '%'), ['99.95', '99.99', '100.00']);
  assert.deepEqual(read([1, -0.604], true), ['1.00', '-0.60']);
  assert.deepEqual(read([1, 900]), ['1', '900']);
  assert.deepEqual(read([12_300, 45_600]), ['12.3K', '45.6K']);
  assert.equal(read([1_000_000, 1_000_000.001]), undefined);
});

test('a share never reads as nothing or as all of it unless it is', () => {
  const read = (format: typeof formatShare) =>
    [999.6, 0.4, 253, 1000, 0].map((n) => format(n, 1000));
  assert.deepEqual(read(formatShare), ['>99.9%', '<0.1%', '25.3%', '100%', '0%']);
  assert.deepEqual(read(formatShareBriefly), ['>99%', '<1%', '25%', '100%', '0%']);
});

test('an axis is not named when its name is the title', () => {
  assert.equal(nameAxis({ title: 'Sales ' }, 'sales'), '');
  assert.equal(nameAxis({ title: 'Sales by region' }, 'sales'), 'sales');
});

test('numbers past what can be read out are short, never a row of zeros', () => {
  for (const value of [1e300, -1e300, 1e-300, 3e-9]) {
    assert.ok(formatValue(value).length < 12, formatValue(value));
    assert.ok(createUnitFormat('$').labels([value])(value).length < 12);
    assert.match(createUnitFormat().ticks([0, value])(value), /[1-9]/);
  }
});

test('a unit goes where it is written, and a long one only into the title', () => {
  const dollars = createUnitFormat('$');
  assert.equal(dollars.value(-1200), '-$1,200');
  assert.equal(dollars.labels([15_300])(15_300), '$15.3K');
  assert.equal(dollars.title('Sales'), 'Sales');
  assert.equal(createUnitFormat('%').value(12.5), '12.5%');
  const grams = createUnitFormat('kg');
  assert.deepEqual([grams.value(3), grams.labels([3])(3)], ['3 kg', '3']);
  assert.deepEqual(
    [grams.title('Weight'), grams.title('Weight (kg)'), grams.title()],
    ['Weight (kg)', 'Weight (kg)', 'kg']
  );
  assert.equal(createUnitFormat().value(3), '3');
});

test('an axis never shows two of its numbers alike', () => {
  const ticks = [10_000, 10_020, 10_040];
  assert.equal(new Set(ticks.map(createUnitFormat().ticks(ticks))).size, 3);
  assert.equal(createUnitFormat('$').ticks([0, 5000, 10_000])(5000), '$5K');
  const read = (values: number[]) => values.map(createUnitFormat().ticks(values));
  assert.deepEqual(read([10_250, 10_500, 10_750]), ['10.25K', '10.5K', '10.75K']);
  assert.deepEqual(read([10_000_002, 10_000_004]), ['10,000,002', '10,000,004']);
  assert.deepEqual(read([1000.002, 1000.004]), ['1,000.002', '1,000.004']);
  const places = [1234.00002, 1234.00004];
  assert.deepEqual(places.map(createPlaceFormat(places)), ['1234.00002', '1234.00004']);
  const seconds = [1_700_000_000, 1_700_000_020];
  assert.equal(new Set(seconds.map(createPlaceFormat(seconds))).size, 2);
});

test('months read as months, and only uneven dates get a time axis', () => {
  const starts = ['2024-01-01', '2024-02-01', '2024-03-01'];
  assert.deepEqual(short(starts), ['Jan', 'Feb', 'Mar']);
  assert.deepEqual(short(['2024-01-31', '2024-02-29', '2024-03-31']), ['Jan', 'Feb', 'Mar']);
  assert.match(short(['2023-12', '2024-01'])[0], /Dec.*2023/);
  assert.deepEqual(short(['2022-01-01', '2023-01-01']), ['2022', '2023']);
  assert.match(createLabelFormat(starts).full(starts[0]), /^Jan\S* 2024$/);
  assert.match(createLabelFormat(['2024-01-01', '2024-01-08']).full('2024-01-01'), /1.*2024/);
  assert.equal(getTimes(starts), undefined);
  assert.equal(getTimes(['2024-01-03', '2024-01-02', '2024-03-01']), undefined);
  assert.equal(getTimes(['a', 'b', 'c']), undefined);
  assert.equal(getTimes(['2024-01-01', '2024-01-02', '2024-03-01'])?.length, 3);
});

test('times keep their seconds, and stand where their time zone puts them', () => {
  const seconds = ['2025-03-30T10:00:59', '2025-03-30T10:01:01', '2025-03-30T10:05:30.500'];
  assert.deepEqual(short(seconds), ['10:00:59', '10:01:01', '10:05:30.500']);
  const gaps = (labels: string[]) => {
    const times = getTimes(labels) ?? [];
    return times.slice(1).map((time, at) => (time - times[at]) / 1000);
  };
  assert.deepEqual(gaps(seconds), [2, 269.5]);
  const clocks = [
    '2025-03-30T00:00:00+00:00',
    '2025-03-30T00:30:00+00:00',
    '2025-03-30T02:00:00+01:00',
  ];
  assert.equal(getTimes(clocks), undefined, 'half an hour apart each');
  assert.deepEqual(gaps([...clocks, '2025-03-30T01:00:00-01:30']), [1800, 1800, 5400]);
  assert.match(createLabelFormat(clocks).full(clocks[2]), /02:00 \+01:00$/);
  assert.match(createLabelFormat(clocks.slice(0, 2)).full(clocks[1]), /00:30$/);
});

test('years that run over two are not months, and one day a year keeps its month', () => {
  const years = ['2009-10', '2010-11', '2011-12', '2099-00'];
  assert.deepEqual(short(years), years);
  assert.match(short(['2009-10', '2009-11'])[0], /Oct/);
  assert.match(short(['2022-06-30', '2023-06-30'])[0], /Jun.*2022/);
  assert.deepEqual(short(['2022-12-31', '2023-12-31']), ['2022', '2023']);
});

test('long numbers that name something are written in full', () => {
  const ids = [1_234_567_890_123_456, 1_234_567_890_123_457, 1_234_567];
  assert.deepEqual(short(ids), ids.map(String));
  assert.equal(createLabelFormat(ids, true).full(1_234_567), '1,234,567');
});

test('bins read as ranges, or as the whole number they stand around', () => {
  const prices = createBinFormat([[0, 10, 4]], '$');
  assert.equal(prices.bin([0, 10, 4]), '$0 to $10');
  const ratings = createBinFormat([
    [0.5, 1.5, 4],
    [1.5, 2.5, 1],
  ]);
  assert.equal(ratings.bin([1.5, 2.5, 1]), '2');
  const narrow = [
    [1.00001, 1.00002, 3],
    [1.00002, 1.00003, 4],
  ];
  assert.equal(createBinFormat(narrow).bin(narrow[0]), '1.00001 to 1.00002');
  assert.equal(createBinFormat(narrow, '%').bin(narrow[0]), '1.00001% to 1.00002%');
  const thirds = [
    [0, 100 / 3, 1],
    [100 / 3, 200 / 3, 1],
  ];
  assert.equal(createBinFormat(thirds).bin(thirds[1]), '33.3333 to 66.6667');
});

const chart = (more: Partial<PythonChart>): PythonChart => ({
  kind: 'bar',
  title: '',
  x: 'group',
  series: ['n'],
  rows: [['a', 1]],
  ...more,
});
const read = (more: Partial<PythonChart>) => {
  const { head, rows, format, notes } = getChartTable(chart(more));
  return { head, rows: rows.map((row) => row.map((cell, at) => format(cell, at, row))), notes };
};

test('every kind has a table that says what its numbers are', () => {
  assert.deepEqual(read({ unit: '$', targets: [{ label: 'Goal', value: 5 }] }), {
    head: ['group', 'n'],
    rows: [['a', '$1']],
    notes: ['Goal: $5'],
  });
  assert.deepEqual(
    read({
      kind: 'stacked100',
      series: ['p', 'q'],
      rows: [
        ['a', 1, 3],
        ['b', 0, 0],
      ],
    }).rows,
    [
      ['a', '1 (25%)', '3 (75%)'],
      ['b', '0 (0%)', '0 (0%)'],
    ]
  );
  const band = { of: 0, low: 'lo', high: 'hi' };
  assert.deepEqual(read({ kind: 'line', rows: [['a', 2, 1, null]], band }), {
    head: ['group', 'n', 'lo', 'hi'],
    rows: [['a', '2', '1', '-']],
    notes: [],
  });
  assert.deepEqual(read({ kind: 'histogram', x: 'price', rows: [[0, 10, 4]], unit: '$' }), {
    head: ['price, from', 'To below', 'n'],
    rows: [['$0', '$10', '4']],
    notes: [],
  });
  assert.deepEqual(read({ kind: 'histogram', x: 'stars', rows: [[4.5, 5.5, 7]] }), {
    head: ['stars', 'n'],
    rows: [['5', '7']],
    notes: [],
  });
  const box = read({ kind: 'box', rows: [['a', 9, 1, 2, 3, 4, 5, 6, 7]] });
  assert.equal(box.head.length, 9);
  assert.deepEqual(
    [box.head[1], box.rows[0][1], box.head[5], box.rows[0][5]],
    ['Number of values', '9', 'Median', '4']
  );
  assert.equal(getChartTable(chart({ kind: 'box' })).rawHead[4], 'First quartile');
  assert.deepEqual(
    read({ kind: 'heatmap', series: ['2024-01-01', '2024-02-01'], rows: [['a', 1, null]] }).rows,
    [['a', '1', '-']]
  );
});

test('the newer kinds have tables that say what each number is', () => {
  const steps = read({
    kind: 'waterfall',
    unit: '$',
    rows: [
      ['Start', 100],
      ['Rent', -30.5],
      ['Sale', 0],
      ['End', 69.5],
    ],
    totals: [0, 3],
  });
  assert.deepEqual(steps.head, ['group', 'Type', 'n', 'Total so far']);
  assert.deepEqual(steps.rows, [
    ['Start', 'Total', '$100', '$100'],
    ['Rent', 'Decrease', '-$30.50', '$69.50'],
    ['Sale', 'No change', '$0', '$69.50'],
    ['End', 'Total', '$69.50', '$69.50'],
  ]);
  const combo = read({
    kind: 'combo',
    series: ['Sales', 'Growth'],
    rows: [['Jan', 1200, 8.3]],
    unit: '$',
    lines: { from: 1, unit: '%' },
  });
  assert.deepEqual(combo.rows, [['Jan', '$1,200', '8.3%']]);
  const dots = read({
    kind: 'scatter',
    x: 'gdp',
    series: ['life'],
    rows: [[7, 69, 1400, 'India']],
    size: 'people',
    text: 'country',
  });
  assert.deepEqual(dots.head, ['country', 'gdp', 'life', 'people']);
  assert.deepEqual(dots.rows, [['India', '7', '69', '1,400']]);
  const tiles = read({
    kind: 'treemap',
    x: 'item',
    rows: [
      ['Rent', 3, 'Home'],
      ['Milk', 1, ''],
    ],
    text: 'area',
  });
  assert.deepEqual(tiles.head.slice(0, 2), ['area', 'item']);
  assert.deepEqual(tiles.rows, [
    ['Home', 'Rent', '3 (75%)'],
    ['(blank)', 'Milk', '1 (25%)'],
  ]);
  const flows = read({
    kind: 'sankey',
    x: 'from',
    rows: [
      ['Pay', 5, 'Rent'],
      ['Pay', null, 'Food'],
    ],
    text: 'to',
  });
  assert.deepEqual(flows.head, ['from', 'to', 'n']);
  assert.deepEqual(flows.rows, [
    ['Pay', 'Rent', '5'],
    ['Pay', 'Food', '-'],
  ]);
  const slices = Array.from({ length: 9 }, (_, at) => [`s${at}`, at ? 1 : 92]) as [
    string,
    number,
  ][];
  assert.equal(read({ kind: 'pie', rows: slices }).rows.length, 9);
});

test('the table for files names the unit of its raw numbers', () => {
  const heads = (more: Partial<PythonChart>) => getChartTable(chart(more)).rawHead;
  assert.deepEqual(heads({ unit: 'k', series: ['Weekly stock'] }), ['group', 'Weekly stock (k)']);
  assert.deepEqual(heads({ unit: '$', series: ['Price ($)', 'Cost'] }), [
    'group',
    'Price ($)',
    'Cost ($)',
  ]);
  assert.deepEqual(heads({ kind: 'histogram', x: 'price', rows: [[0, 10, 4]], unit: '$' }), [
    'price, from ($)',
    'To below ($)',
    'n',
  ]);
  const [, count, lowest] = heads({ kind: 'box', unit: 'kg' });
  assert.deepEqual([count, lowest], ['Count', 'Minimum (kg)']);
});

test('a target on bars of shares is a percentage, whatever the unit', () => {
  const targets = [{ label: 'Goal', value: 65 }];
  assert.equal(
    createChartFormat(chart({ kind: 'stacked100', unit: '$', targets })).target(65),
    '65%'
  );
  assert.equal(createChartFormat(chart({ unit: '$', targets })).target(65), '$65');
});

test('money in thousands or millions reads as one amount', () => {
  const units = createUnitFormat('$k', [540, 12.5, -1200]);
  assert.deepEqual([540, 12.5, -1200].map(units.value), ['$540k', '$12.5k', '-$1,200k']);
  assert.deepEqual([0, 10_000].map(units.ticks([0, 10_000])), ['$0k', '$10,000k']);
  assert.equal(units.labels([12_340])(12_340), '12,340');
  assert.equal(units.title('Spend'), 'Spend');
  assert.equal(createUnitFormat('\u20ac bn').value(3.2), '\u20ac3.2bn');
  assert.equal(createUnitFormat('US$M').value(4), 'US$4M');
  // Nothing else that starts with a currency sign is taken for one.
  assert.equal(createUnitFormat('$/kg').value(4), '4 $/kg');
  assert.equal(createUnitFormat('$').value(4.5), '$4.50');
});

test('names of months, quarters, weeks and years are times, and others are not', () => {
  for (const names of [
    ['Jan', 'Feb', 'Mar'],
    ['January 2024', 'Sept 2024'],
    ["Q1 '24", 'Q2 2024', '2024-Q3'],
    ['Week 1', 'W12'],
    ['2019/20', 'FY21'],
  ]) {
    assert.equal(areTimeNames(names), true, names.join());
  }
  for (const names of [
    ['Jan', 'Total'],
    ['Store 1', 'Store 2'],
    ['1', '2'],
    ['Mark', 'April'],
    [''],
  ]) {
    assert.equal(areTimeNames(names), false, names.join());
  }
});

test('percentages that are parts of a whole get no second percentage', () => {
  const pie = (unit: string, last: number) =>
    getChartTable({
      kind: 'pie',
      title: '',
      x: 'x',
      series: ['n'],
      rows: [
        ['a', 60],
        ['b', last],
      ],
      unit,
    });
  const write = (table: ReturnType<typeof pie>) => table.format(60, 1, table.rows[0]);
  assert.equal(write(pie('%', 40)), '60%');
  assert.equal(write(pie('$', 40)), '$60 (60%)');
  assert.equal(write(pie('%', 90)), '60% (40%)');
});
