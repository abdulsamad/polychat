// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PythonChart } from 'utils';
import {
  doTouch,
  getForecast,
  getHeatScale,
  getLegend,
  getNotes,
  getSharedTicks,
  getShownEdges,
  getTicks,
  getValueExtent,
  getValueTicks,
  placeDotNames,
  placeTargetLabels,
  placeTip,
} from './chart-marks';

const chart = (more: Partial<PythonChart>): PythonChart => ({
  kind: 'bar',
  title: '',
  x: 'x',
  series: ['a'],
  rows: [
    ['p', 100],
    ['q', 104],
  ],
  ...more,
});

test('ticks are round, cover the numbers and stay few, whatever the numbers', () => {
  assert.deepEqual(getTicks([0, 11]), [0, 2, 4, 6, 8, 10, 12]);
  assert.deepEqual(getTicks([-4300, 15_300]), [-5000, 0, 5000, 10_000, 15_000, 20_000]);
  assert.equal(getTicks([0, 418]).at(-1), 500);
  assert.deepEqual(getTicks([0, 0.3]), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(getTicks([0, 1], { isWhole: true }), [0, 1]);
  assert.ok(getTicks([2015, 2025], { isWhole: true }).every(Number.isInteger));
  assert.ok(getTicks([0, 100_000], { most: 4 }).length <= 5);
  assert.deepEqual(getTicks([5, 5]), [5]);
  for (const extent of [
    [-1e300, 1e300],
    [0, 1e-300],
    [1e15, 1e15 + 8],
    [0, 9e307],
  ]) {
    const ticks = getTicks(extent as [number, number]);
    assert.ok(ticks.length >= 1 && ticks.length < 9, `${extent}: ${ticks.length}`);
    assert.ok(ticks.every(Number.isFinite));
  }
});

test('bars start at 0, a line may not, and a target is always in view', () => {
  assert.deepEqual(getValueExtent(chart({})), [0, 104]);
  assert.deepEqual(getValueExtent(chart({ kind: 'line' })), [100, 104]);
  const targets = [{ label: 'Goal', value: 200 }];
  assert.deepEqual(getValueExtent(chart({ targets })), [0, 200]);
  assert.deepEqual(
    getValueExtent(chart({ kind: 'histogram', rows: [[0, 1, 4]], targets })),
    [0, 4]
  );
  const stacked = chart({
    kind: 'stacked',
    series: ['a', 'b'],
    rows: [
      ['p', 3, -2],
      ['q', 4, 5],
    ],
  });
  assert.deepEqual(getValueExtent(stacked), [-2, 9]);
  assert.deepEqual(getValueExtent(chart({ rows: [['p', null]] })), [0, 1]);
});

test('a heatmap diverges around 0 only when its numbers do', () => {
  const correlation = getHeatScale({
    series: ['a', 'b'],
    rows: [
      ['a', 1, 0.2],
      ['b', 0.2, 1],
    ],
  });
  assert.ok(correlation.isCorrelation && correlation.min === -1 && correlation.max === 1);
  const named = getHeatScale({
    series: ['0', '1'],
    rows: [
      [0, 1, 0.2],
      [1, 0.2, 1],
    ],
  });
  assert.ok(named.isCorrelation, 'columns named by numbers');
  const links = (value: number) =>
    getNotes(
      chart({
        kind: 'heatmap',
        series: ['a', 'b'],
        rows: [
          ['a', 1, value],
          ['b', value, 1],
        ],
      })
    ).length;
  // A table of p-values has the same shape.
  assert.deepEqual([links(-0.4), links(0.04)], [1, 0]);
  const uneven = [
    ['a', 1, 0.2],
    ['b', 0.9, 1],
  ] as [string, number, number][];
  assert.ok(!getHeatScale({ series: ['a', 'b'], rows: uneven }).isCorrelation);
  const counts = getHeatScale({
    series: ['a', 'b'],
    rows: [
      ['x', 10, 20],
      ['y', null, 30],
    ],
  });
  assert.ok(!counts.isDiverging && counts.hasGaps);
  assert.deepEqual([10, 20, 30].map(counts.at), [0, 0.5, 1]);
  const change = getHeatScale({
    series: ['a'],
    rows: [
      ['x', -2],
      ['y', 8],
    ],
  });
  assert.deepEqual([change.min, change.max, change.at(0), change.at(-2)], [-8, 8, 0, -0.25]);
  assert.equal(getHeatScale({ series: ['a'], rows: [['x', 5]] }).at(5), 0.5);
});

test('a range is named beside the line it belongs to', () => {
  const band = { of: 0, low: 'lo', high: 'hi' };
  const legend = getLegend(chart({ kind: 'line', series: ['a', 'b'], band }));
  assert.deepEqual(
    legend.map(({ label, color }) => [label, color]),
    [
      ['a', 'var(--plot-1)'],
      ['Range: lo to hi', 'var(--plot-1)'],
      ['b', 'var(--plot-2)'],
    ]
  );
  assert.deepEqual(getLegend(chart({})), []);
});

test('a forecast is dashed only when it is clear which line it is', () => {
  const band = { of: 1, low: 'Low', high: 'High' };
  const forecast = chart({
    kind: 'line',
    series: ['Actual', 'Forecast'],
    band,
    rows: [
      ['a', 1, null, null, null],
      ['b', 2, 2, 2, 2],
      ['c', null, 3, 2, 4],
      ['d', null, 4, 2, 6],
    ],
  });
  assert.equal(getForecast(forecast), 1);
  assert.deepEqual(
    getLegend(forecast).map(({ mark }) => mark),
    ['line', 'dashed', 'range']
  );
  const known = forecast.rows.map((row) => [row[0], 1, ...row.slice(2)] as typeof row);
  assert.equal(getForecast({ ...forecast, rows: known }), undefined);
  assert.equal(getForecast({ ...forecast, band: undefined }), undefined);
});

test('notes tell what a chart leaves unsaid', () => {
  const line = chart({
    kind: 'line',
    unit: '$',
    rows: [
      ['a', 98_200],
      ['b', 101_600],
    ],
  });
  assert.deepEqual(getNotes(line), ['The scale starts at $98K, not $0.']);
  const isQuiet = (more: Partial<PythonChart>) =>
    assert.deepEqual(getNotes({ ...line, ...more }), []);
  isQuiet({ kind: 'bar' });
  isQuiet({ unit: '°C' });
  isQuiet({ series: ['avg_temp'] });
  isQuiet({ yTitle: 'Pool pH' });
  isQuiet({
    rows: [
      ['a', 0],
      ['b', 101_600],
    ],
  });
  isQuiet({
    rows: [
      ['a', -100],
      ['b', -98],
    ],
  });

  for (const more of [{ unit: 'k' }, { unit: 'K' }, { title: 'Sales by temperature' }]) {
    assert.match(getNotes({ ...line, ...more })[0], /The scale starts at/);
  }
  const narrow = {
    rows: [
      ['a', 10_000_001],
      ['b', 10_000_009],
    ] as PythonChart['rows'],
  };
  assert.deepEqual(getNotes({ ...line, ...narrow }), ['The scale starts at $10,000,001, not $0.']);

  const box = chart({ kind: 'box', rows: [['a', 9, 0, 1, 2, 3, 4, 5, 6]] });
  assert.match(getNotes(box)[0], /middle half.*median\.$/);
  assert.match(getNotes({ ...box, outliers: [[0, 6]] })[0], /Dots are unusually/);

  const parts = chart({ kind: 'stacked', series: ['a', 'b'], rows: [['x', 1, null]] });
  assert.match(getNotes(parts)[0], /no total/);
  assert.deepEqual(getNotes({ ...parts, rows: [...parts.rows, ['y', 1, -1]] }), []);
  assert.match(getNotes(chart({}), { hidesNames: true })[0], /Not every name/);
});

test('shares are measured from 0 to 100, with fewer steps when there is little room', () => {
  assert.deepEqual(getValueTicks(chart({ kind: 'stacked100' })), [0, 25, 50, 75, 100]);
  assert.deepEqual(getValueTicks(chart({ kind: 'stacked100' }), 3), [0, 50, 100]);
});

test('a histogram names round edges', () => {
  const edges = (from: number, width: number, count: number) =>
    Array.from({ length: count + 1 }, (_, at) => from + at * width);
  const named = (all: number[], every: number) => getShownEdges(all, every).map((at) => all[at]);
  assert.deepEqual(named(edges(5, 5, 39), 9), [50, 100, 150, 200]);
  assert.deepEqual(named(edges(0, 10, 22), 4), [0, 40, 80, 120, 160, 200]);
  assert.deepEqual(named(edges(1, 1, 4), 1), [1, 2, 3, 4, 5]);
  assert.equal(named(edges(0.37, 0.37, 20), 5).length, 5);
});

test('names of targets never overlap', () => {
  const plot = { x: 40, y: 20, width: 300, height: 200 };
  const close = placeTargetLabels(
    [100, 102, 104].map((y) => ({ y, width: 60 })),
    plot
  );
  for (const [at, a] of close.entries()) {
    for (const b of close.slice(at + 1)) {
      assert.ok(Math.abs(a.x - b.x) >= 60 || Math.abs(a.y - b.y) >= 13);
    }
  }
});

test('numbers that differ only by what a sum leaves over count as one', () => {
  const noise = 0.1 + 0.2;
  const box = chart({ kind: 'box', rows: [['a', 4, 0.3, 0.3, 0.3, 0.3, noise, noise, noise]] });
  assert.deepEqual(getValueExtent(box), [0, noise]);
  assert.ok(getValueTicks(box).length > 2);
});

test('a target a histogram does not reach is told in a note', () => {
  const targets = [
    { label: 'Goal', value: 100 },
    { label: 'Mean', value: 2 },
  ];
  const counts = chart({ kind: 'histogram', unit: '$', rows: [[0, 3, 4]], targets });
  assert.deepEqual(getNotes(counts), ['Goal: $100 is beyond this chart.']);
});

test('a tip stays inside its chart', () => {
  const bounds = { x: 0, y: 0, width: 320, height: 200 };
  const tip = { width: 200, height: 120 };
  for (const x of [0, 150, 310]) {
    for (const isBeside of [true, false]) {
      const about = { x, y: 60, width: 10, height: 20 };
      const { left, top } = placeTip(about, tip, bounds, isBeside);
      assert.ok(left >= 0 && left + tip.width <= 320 && top >= 0 && top + tip.height <= 200);
    }
  }
});

test('two scales have 0 at the same height and as many steps', () => {
  for (const scales of [
    [
      [42_000, 71_200],
      [8.3, -3],
    ],
    [
      [1200, -800],
      [8, 12],
    ],
    [
      [5, 5],
      [0, 0],
    ],
    [[], [1]],
    [[-4], [3]],
    [[1e300, -1e300], [1e-300]],
    [[3, 1], [0.0004]],
  ]) {
    const [bars, lines] = getSharedTicks(scales);
    assert.equal(bars.length, lines.length);
    assert.equal(bars.indexOf(0), lines.indexOf(0));
    assert.ok(bars.includes(0) && bars.length >= 3 && bars.length <= 8, `${bars}`);
    [bars, lines].forEach((ticks, at) => {
      assert.ok(ticks.every(Number.isFinite));
      assert.equal(new Set(ticks).size, ticks.length);
      for (const value of scales[at]) {
        assert.ok(value >= ticks[0] && value <= ticks[ticks.length - 1], `${value} in ${ticks}`);
      }
    });
  }
  assert.ok(getSharedTicks([[10], [7]], 3)[0].length <= 4);
});

test('the legend of a combo says which unit goes with which, and a fall is hollow', () => {
  const combo = chart({
    kind: 'combo',
    series: ['Sales', 'Growth'],
    rows: [['Jan', 5, 6]],
    unit: '$',
    lines: { from: 1, unit: '%' },
  });
  assert.deepEqual(
    getLegend(combo).map(({ label, mark }) => [label, mark]),
    [
      ['Sales ($)', 'block'],
      ['Growth (%)', 'line'],
    ]
  );
  assert.match(getNotes(combo).join(' '), /scales of their own/);
  assert.deepEqual(getNotes({ ...combo, lines: { from: 1 } }), []);
  const steps = chart({
    kind: 'waterfall',
    rows: [
      ['a', 5],
      ['b', -2],
    ],
    totals: [0],
  });
  assert.deepEqual(
    getLegend(steps).map(({ label, mark }) => [label, mark]),
    [
      ['Total', 'block'],
      ['Decrease', 'hollow'],
    ]
  );
});

test('more groups than colors get no key and share one color', () => {
  const tiles = (groups: number) =>
    chart({
      kind: 'treemap',
      rows: Array.from({ length: groups }, (_, at) => [`t${at}`, 1, `g${at}`]),
      text: 'group',
    });
  assert.equal(new Set(getLegend(tiles(6)).map(({ color }) => color)).size, 6);
  assert.deepEqual(getLegend(tiles(7)), []);
});

test('what is not drawn is named', () => {
  const pie = chart({
    kind: 'pie',
    rows: [
      ['a', 5],
      ['b', 0],
      ['c', null],
    ],
  });
  assert.deepEqual(getNotes(pie), ['Not drawn: b (0), c (no value).']);
  const many = Array.from({ length: 5 }, (_, at) => [`z${at}`, 0]) as [string, number][];
  assert.deepEqual(getNotes(chart({ kind: 'treemap', rows: [['a', 5], ...many] })), [
    'Not drawn: z0 (0), z1 (0), z2 (0) and 2 more.',
  ]);
  const flow = chart({
    kind: 'sankey',
    rows: [
      ['a', 5, 'b'],
      ['a', 0, 'c'],
    ],
    text: 'to',
  });
  assert.deepEqual(getNotes(flow), ['Not drawn: a to c (0).']);
  const dots = chart({
    kind: 'scatter',
    rows: [
      [1, 2, 3],
      [1, 2, null],
      [null, 2, 3],
    ],
    size: 'n',
  });
  assert.match(getNotes(dots)[0], /^Not drawn: 2 rows with a missing value/);
});

test('the size of a dot is not measured on the axis', () => {
  const dots = chart({
    kind: 'scatter',
    rows: [
      [1, 2, 5000],
      [2, 3, 1],
    ],
    size: 'n',
  });
  assert.ok(Math.max(...getValueTicks(dots)) <= 4);
});

test('names of dots never overlap each other or another dot', () => {
  const plot = { x: 0, y: 0, width: 300, height: 200 };
  const dots = Array.from({ length: 14 }, (_, at) => ({
    x: 20 + ((at * 67) % 260),
    y: 20 + ((at * 41) % 160),
    radius: 4 + (at % 9),
    width: 40,
  }));
  const placed = placeDotNames(dots, plot).map(({ box }) => box);
  assert.ok(placed.length > 3 && placed.length < dots.length);
  for (const box of placed) {
    assert.ok(box.x >= 0 && box.x + box.width <= 300 && box.y >= 0 && box.y + box.height <= 200);
    assert.ok(!placed.some((other) => other !== box && doTouch(box, other)));
  }
});

test('with room for very few ticks, bars still fill most of the axis', () => {
  const extents: [number, number][] = [
    [-370, 5500],
    [-31_000, 42_000],
    [-13_500, 60_000],
    [-0.4, 0.9],
  ];
  for (const [min, max] of extents) {
    for (const most of [2, 3, 4, 9]) {
      const ticks = getTicks([min, max], { most });
      const [first, last] = [ticks[0], ticks[ticks.length - 1]];
      assert.ok(first <= min && last >= max && ticks.includes(0));
      assert.ok(ticks.length <= Math.max(3, most), `${most}: ${ticks}`);
      assert.ok((max - min) / (last - first) > 0.25, `${min} to ${max} in ${ticks}`);
    }
  }
  assert.deepEqual(getTicks([-370, 5500], { most: 2 }), [-10_000, 0, 10_000]);
});

test('a name never stands right beside another dot at its height', () => {
  const plot = { x: 0, y: 0, width: 300, height: 100 };
  // Both sides of the first dot's name would touch or come close to a neighbor.
  const row = [100, 150].map((x) => ({ x, y: 50, radius: 8, width: 24 }));
  for (const { at, box } of placeDotNames(row, plot)) {
    const other = row[1 - at];
    const isLevel = Math.abs(box.y + box.height / 2 - other.y) < other.radius + 6;
    const away = Math.max(box.x - other.x, other.x - box.x - box.width) - other.radius;
    assert.ok(!isLevel || away >= 12, `${at}: ${away}`);
  }
  assert.equal(placeDotNames([{ x: 100, y: 50, radius: 8, width: 24 }], plot)[0].box.x, 112);
});

test('lines of a combo differ by more than color', () => {
  const combo = chart({
    kind: 'combo',
    series: ['a', 'b', 'c', 'd'],
    rows: [['Jan', 5, 6, 7, 8]],
    lines: { from: 1 },
  });
  assert.deepEqual(
    getLegend(combo).map(({ mark }) => mark),
    ['block', 'line', 'dashed', 'dotted']
  );
});

test('a sankey says that what is missing ends there', () => {
  const flow = (last: number) =>
    chart({
      kind: 'sankey',
      rows: [
        ['a', 10, 'b'],
        ['b', last, 'c'],
      ],
      text: 'to',
    });
  assert.match(getNotes(flow(4)).join(), /the rest ends there/);
  assert.deepEqual(getNotes(flow(10)), []);
});
