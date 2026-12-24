// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PythonChart } from 'utils';
import { pythonChartSchema, pythonRunSchema } from './results';

type Rows = PythonChart['rows'];

const isTaken = (chart: object) =>
  pythonChartSchema.safeParse({ title: '', x: 'x', series: ['n'], ...chart }).success;
const repeat = (count: number, row: (at: number) => unknown[]) =>
  Array.from({ length: count }, (_, at) => row(at));

test('charts saved before the newer kinds are still read', () => {
  assert.ok(isTaken({ kind: 'bar', rows: [['a', 1]] }));
  assert.ok(isTaken({ kind: 'scatter', rows: [[1, 2]] }));
  assert.ok(!isTaken({ kind: 'bar', rows: [['a', 1, 'text']] }));
});

test('a combo needs bars and lines, few of each, and no target on two scales', () => {
  const combo = { kind: 'combo', series: ['a', 'b'], rows: [['x', 1, 2]], lines: { from: 1 } };
  assert.ok(isTaken(combo));
  assert.ok(isTaken({ ...combo, targets: [{ label: 'Goal', value: 1 }] }));
  for (const wrong of [
    { lines: undefined },
    { lines: { from: 0 } },
    { lines: { from: 2 } },
    { lines: { from: 1, unit: '%' }, targets: [{ label: 'Goal', value: 1 }] },
    { rows: [['x', 1]] },
    { rows: repeat(61, (at) => [at, 1, 2]) },
    { kind: 'bar' },
    { series: ['a', 'b', 'c', 'd', 'e'], rows: [['x', 1, 2, 3, 4, 5]], lines: { from: 1 } },
  ]) {
    assert.ok(!isTaken({ ...combo, ...wrong }), JSON.stringify(wrong));
  }
});

test('a waterfall is taken only when its totals are the sums of its steps', () => {
  const rows = [
    ['Start', 0.1],
    ['Up', 0.2],
    ['End', 0.3],
  ];
  const steps = { kind: 'waterfall', rows, totals: [0, 2] };
  assert.ok(isTaken(steps));
  assert.ok(isTaken({ ...steps, totals: [] }));
  for (const wrong of [
    { totals: undefined },
    { totals: [3] },
    { totals: [-1] },
    { rows: [...rows.slice(0, 2), ['End', 0.31]] },
    {
      rows: [
        ['Start', 1],
        ['Up', null],
        ['End', 1],
      ],
    },
    {
      rows: [
        ['Start', 9e299],
        ['Up', 9e299],
      ],
      totals: [],
    },
    { rows: repeat(41, (at) => [at, 1]), totals: [] },
    { series: ['a', 'b'], rows: [['Start', 1, 2]], totals: [] },
    { kind: 'bar' },
  ]) {
    assert.ok(!isTaken({ ...steps, ...wrong }), JSON.stringify(wrong));
  }
});

test('the size of dots is never negative, and only a scatter has one', () => {
  const dots = { kind: 'scatter', rows: [[1, 2, 3, 'a']], size: 'n', text: 'name' };
  assert.ok(isTaken(dots));
  assert.ok(isTaken({ ...dots, rows: [[1, 2, null, '']] }));
  for (const wrong of [
    { rows: [[1, 2, -3, 'a']] },
    { rows: [[1, 2, 3]] },
    { rows: [[1, 2, 3, null]] },
    { size: undefined },
    { kind: 'line' },
    { rows: repeat(201, () => [1, 2, 3, 'a']) },
  ]) {
    assert.ok(!isTaken({ ...dots, ...wrong }), JSON.stringify(wrong));
  }
});

test('parts of a whole are never negative, all zero or too many', () => {
  for (const kind of ['pie', 'treemap']) {
    assert.ok(
      isTaken({
        kind,
        rows: [
          ['a', 3],
          ['b', null],
          ['c', 0],
        ],
      })
    );
    assert.ok(
      !isTaken({
        kind,
        rows: [
          ['a', 3],
          ['b', -1],
        ],
      })
    );
    assert.ok(
      !isTaken({
        kind,
        rows: [
          ['a', 0],
          ['b', null],
        ],
      })
    );
    assert.ok(!isTaken({ kind, rows: [['a', '3']] }));
    assert.ok(!isTaken({ kind, rows: repeat(101, (at) => [at, 1]) }));
    assert.ok(!isTaken({ kind, rows: [['a', 3]], targets: [{ label: 'Goal', value: 1 }] }));
  }
  assert.ok(!isTaken({ kind: 'pie', rows: repeat(31, (at) => [at, 1]) }));
  assert.ok(!isTaken({ kind: 'pie', rows: [['a', 3, 'g']], text: 'group' }));
  const grouped = (groups: number) => ({
    kind: 'treemap',
    rows: repeat(groups, (at) => [at, 1, `g${at}`]),
    text: 'group',
  });
  assert.ok(isTaken(grouped(12)));
  assert.ok(!isTaken(grouped(13)));
});

test('flows that go round in a loop are refused, whatever their size', () => {
  const flows = (rows: Rows) => isTaken({ kind: 'sankey', rows, text: 'to' });
  assert.ok(
    flows([
      ['a', 1, 'b'],
      ['b', 1, 'c'],
      ['a', 1, 'c'],
    ])
  );
  assert.ok(
    !flows([
      ['a', 1, 'b'],
      ['b', 1, 'a'],
    ])
  );
  assert.ok(!flows([['a', 1, 'a']]));
  assert.ok(
    !flows([
      ['a', 1, 'b'],
      ['b', 0, 'c'],
      ['c', 1, 'b'],
    ])
  );
  assert.ok(!flows([['a', -1, 'b']]));
  assert.ok(!flows(repeat(5, (at) => [`n${at}`, 1, `n${at + 1}`]) as Rows));
  assert.ok(!flows(repeat(31, (at) => ['a', 1, `n${at}`]) as Rows));
  assert.ok(!flows(repeat(41, (at) => [`a${at % 5}`, 1, `b${at % 9}`]) as Rows));
  assert.ok(!isTaken({ kind: 'sankey', rows: [['a', 1]] }));
});

test('a run whose chart this version does not know keeps its code and output', () => {
  const run = { id: 'r', code: 'show_chart(d)', status: 'done', output: 'ok' };
  const charts = [{ kind: 'funnel', title: '', x: 'x', series: ['n'], rows: [['a', 1]] }];
  assert.deepEqual(pythonRunSchema.parse({ ...run, charts }), { ...run, charts: undefined });
});
