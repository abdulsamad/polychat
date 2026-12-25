// Bundle with esbuild, then run node's test runner from the repository root, since the drawing code
// is read as text (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { PythonChart } from 'utils';
import { createUnitFormat } from './chart-format';

type Mark = { text: string; x: number; y: number } | { bar: number[] };
let marks: Mark[] = [];
/** Remembers what is written and where the bars are, and takes everything else a canvas does. */
const context = new Proxy<Record<string, unknown>>(
  {
    measureText: (text: string) => ({ width: text.length * 7 }),
    fillText: (text: string, x: number, y: number) => marks.push({ text, x, y }),
    roundRect: (...bar: number[]) => marks.push({ bar: bar.slice(0, 4) }),
    getImageData: () => ({ data: new Uint8ClampedArray() }),
  },
  { get: (known, name: string) => known[name] ?? (() => undefined) }
);
Object.assign(globalThis, {
  OffscreenCanvas: class {
    getContext = () => context;
  },
});
const source = readFileSync('apps/client/app/utils/python/chart-image.js', 'utf8');
const { drawChart, createUnit } = new Function(`${source}\nreturn { drawChart, createUnit };`)();

const draw = (chart: Partial<PythonChart>) => {
  marks = [];
  drawChart(JSON.stringify({ title: '', x: 'x', series: ['Sales'], ...chart }));
  return marks.flatMap((mark) => ('text' in mark ? [mark.text] : []));
};
const bars = (values: number[], chart: Partial<PythonChart> = {}) =>
  draw({ kind: 'bar', rows: values.map((value, at) => [`Row ${at}`, value]), ...chart });
const has = (texts: string[], ...expected: string[]) =>
  assert.deepEqual(
    expected.filter((text) => !texts.includes(text)),
    [],
    texts.join(' | ')
  );

test('numbers read as they do in the chart itself', () => {
  const cases: [unit: string, values: number[]][] = [
    ['$', [1234.5, 20.25, 30.299999999999997]],
    ['%', [99.999, 50, 0.3]],
    ['', [100.5, 12345, -0.004]],
    ['', [6.02e23, 5, 0]],
    ['', [2e-9, 1]],
    ['$k', [12340.4, 3]],
  ];
  for (const [unit, values] of cases) {
    const own = createUnit(unit).format(values, 'full');
    assert.deepEqual(values.map(own), values.map(createUnitFormat(unit, values).value));
  }
});

test('what sums leave in the last digits never shows', () => {
  has(bars([10.1 + 20.2, 30.3, 100 / 3], { unit: '$' }), '$30.30', '$33.33');
  has(bars([1, 2], { rows: [[0.1 + 0.2, 1]] }), '0.3');
});

test('a rounded number never reads as nothing, or as all of it', () => {
  has(bars([0.004, 12]), '0.004', '12');
  has(bars([99.999, 99.9], { unit: '%' }), '99.999%', '99.9%');
  const pie = (rows: PythonChart['rows'], unit?: string) => draw({ kind: 'pie', rows, unit });
  has(
    pie([
      ['a', 99_970],
      ['b', 30],
    ]),
    'a: 99,970, >99.9%',
    'b: 30, <0.1%'
  );
  // As given, though they add up to 99.5.
  has(
    pie(
      [
        ['a', 45.1],
        ['b', 30],
        ['c', 24.4],
      ],
      '%'
    ),
    'a: 45.1%',
    'b: 30%',
    'c: 24.4%'
  );
});

test('a target keeps the number it was given', () => {
  const targets = [
    { label: 'Goal', value: 100.5 },
    { label: 'Limit', value: 12_345 },
  ];
  has(bars([90, 20_000], { targets }), 'Goal: 100.5', 'Limit: 12,345');
});

test('a unit is left out only when the name has it as a word', () => {
  has(bars([1, 2], { series: ['Amount'], unit: 'm' }), 'Amount (m)');
  has(bars([1, 2], { series: ['Weight in kg'], unit: 'kg' }), 'Weight in kg');
});

test('only real dates are written as dates', () => {
  const named = (labels: string[]) => bars([], { rows: labels.map((label) => [label, 1]) });
  has(named(['4000-10', '4000-20']), '4000-10', '4000-20');
  has(named(['4000-10', '4000-11']), '4000-10', '4000-11');
  has(named(['2024-01', '2024-02']), 'Jan 2024', 'Feb 2024');
});

test('bars end where the axis says, whatever the numbers', () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const toNumber = (text: string) => {
    const [, number, , scale] = /^(-?[\d.,]+(E-?\d+)?)([KMBT]?)$/.exec(text) ?? [];
    const size = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[scale] ?? 1;
    return Number(number?.replaceAll(',', '')) * size;
  };
  for (const size of [1e-8, 0.01, 1, 100, 1e5, 1e9, 1e13, 1e20]) {
    for (let turn = 0; turn < 20; turn += 1) {
      const values = Array.from({ length: 5 }, () => (random() - (turn % 2) / 2) * size);
      bars(values);
      const shown = marks.flatMap((mark) => ('text' in mark ? [mark] : []));
      const ticks = shown.slice(
        0,
        shown.findIndex(({ x }) => x !== shown[0].x)
      );
      const [low, high] = [ticks[0], ticks[ticks.length - 1]];
      const [from, to] = [toNumber(low.text), toNumber(high.text)];
      const toValue = (y: number) => from + ((y - low.y + 4) / (high.y - low.y)) * (to - from);
      const drawn = marks.flatMap((mark) => ('bar' in mark ? [mark.bar] : []));
      assert.equal(drawn.length, values.length);
      values.forEach((value, at) => {
        const [, y, , height] = drawn[at];
        const off = Math.abs(toValue(value < 0 ? y + height : y) - value);
        assert.ok(off < (to - from) / 1000, `${value} drawn at ${toValue(y)}`);
      });
    }
  }
});
