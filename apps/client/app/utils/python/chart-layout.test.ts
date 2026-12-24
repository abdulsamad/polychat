// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PythonChart } from 'utils';
import { layOutParts, LINE, spread, squarify, type PartsLayout } from './chart-layout';
import { doTouch } from './chart-marks';
import { cleanSum, getRunningTotals, getSlices } from './chart-parts';

type Rows = PythonChart['rows'];

const chart = (kind: PythonChart['kind'], rows: Rows, text?: string): PythonChart => ({
  kind,
  title: '',
  x: 'x',
  series: ['n'],
  rows,
  ...(text !== undefined && { text }),
});
const measure = (text: string) => text.length * 6.5;
const widths = [236, 311, 700];

const getBoxes = ({ captions }: PartsLayout) =>
  captions.map(({ x, y, lines, anchor }) => {
    const width = Math.max(...lines.map(measure));
    const left = anchor === 'end' ? x - width : x;
    return { x: left, y: y - 10, width, height: lines.length * LINE - 2 };
  });
const checkWords = (layout: PartsLayout, width: number) => {
  const boxes = getBoxes(layout);
  boxes.forEach((box, at) => {
    const words = layout.captions[at].lines.join(' ');
    assert.ok(box.x >= -0.5 && box.x + box.width <= width + 0.5, `${words} leaves ${width}`);
    assert.ok(box.y >= -1 && box.y + box.height <= layout.height + 1, `${words} leaves the chart`);
    const other = boxes.findIndex((one, place) => place > at && doTouch(one, box));
    assert.equal(other, -1, `${words} touches ${layout.captions[other]?.lines.join(' ')}`);
  });
};

test('the areas of tiles follow their numbers and fill the room', () => {
  const values = [1450, 510, 300, 220, 150, 96, 48, 1];
  const boxes = squarify(values, { x: 0, y: 0, width: 300, height: 200 });
  const whole = values.reduce((a, b) => a + b);
  boxes.forEach(({ width, height }, at) =>
    assert.ok(Math.abs((width * height) / 60_000 - values[at] / whole) < 1e-9)
  );
  assert.ok(
    boxes.every(
      (box, at) =>
        !boxes.some(
          (one, place) =>
            place > at + 1 &&
            doTouch(
              { ...box, width: box.width - 1e-6, height: box.height - 1e-6 },
              { ...one, x: one.x + 1e-6, y: one.y + 1e-6 }
            )
        )
    )
  );
});

test('equal tiles stay equal in groups of any size', () => {
  const rows = Array.from({ length: 12 }, (_, at) => [
    `t${at}`,
    10,
    at < 9 ? 'Big' : 'Small',
  ]) as Rows;
  for (const width of widths) {
    const areas = layOutParts(chart('treemap', rows, 'group'), width, measure).shapes.map(
      ({ about }) => (about.width + 1.5) * (about.height + 1.5)
    );
    assert.ok(Math.max(...areas) / Math.min(...areas) < 1.05, `${width}: ${areas.map(Math.round)}`);
  }
});

test('a tile or group too small to see still gets a place', () => {
  const rows = [
    ['a', 1e300, 'g'],
    ['b', 1e-300, 'h'],
    ['c', 1, 'g'],
  ] as Rows;
  for (const text of ['group', undefined]) {
    const { shapes } = layOutParts(
      chart('treemap', text ? rows : rows.map((row) => row.slice(0, 2)), text),
      300,
      measure
    );
    assert.equal(shapes.length, 3);
    assert.ok(shapes.every(({ outline }) => !/NaN|Infinity/.test(outline)));
  }
});

test('things in a row keep their order and never overlap', () => {
  const items = [5, 0, 0, 30, 31].map((want) => ({ want, size: 10 }));
  const tops = spread(items, 2);
  assert.ok(tops.every((top, at) => !at || top >= tops[at - 1] + 12 - 1e-9));
  assert.deepEqual(
    spread(
      [
        { want: 0, size: 5 },
        { want: 50, size: 5 },
      ],
      2
    ),
    [0, 50]
  );
});

test('a pie joins only what is past six slices', () => {
  const join = (rows: Rows) =>
    getSlices(rows).map(({ rows: own, value, isJoined }) => [own.length, value, isJoined]);
  // Six fit however small they are, or a few failures among many passes would go missing.
  assert.deepEqual(
    join([
      ['Passed', 980],
      ['Failed', 14],
      ['Absent', 6],
      ['d', 0],
      ['e', null],
    ]),
    [
      [1, 980, false],
      [1, 14, false],
      [1, 6, false],
    ]
  );
  // A row that is already called Other never stands beside another Other.
  assert.deepEqual(
    join([['Other', 60], ...['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [name, 5])] as Rows).slice(
      -1
    ),
    [[2, 65, true]]
  );
  const many = Array.from({ length: 30 }, (_, at) => [`s${at}`, 30 - at]) as Rows;
  const slices = getSlices(many);
  assert.equal(slices.length, 6);
  assert.equal(
    slices.reduce((total, { value }) => total + value, 0),
    465
  );
  assert.deepEqual(
    slices.flatMap(({ rows }) => rows).sort((a, b) => a - b),
    [...many.keys()]
  );
});

test('the words of a pie and of flows stay inside and apart at any width', () => {
  const pies: Rows[] = [
    [['All of it', 5]],
    [
      ['Nearly all', 100_000],
      ['A', 3],
      ['B', 2],
    ],
    Array.from({ length: 6 }, (_, at) => [`Team ${at}`, 10]),
    [
      ['Wireless noise-cancelling headphones', 50],
      ['Tiny one', 2],
      ['Another', 2],
      ['b', 40],
    ],
  ];
  const wide = Array.from({ length: 40 }, (_, at) => [
    `Source ${at % 6}`,
    ((at * 37) % 50) + 1,
    `Place number ${at % 24}`,
  ]) as Rows;
  const flows: Rows[] = [
    [['Here', 5, 'There']],
    [
      ['Search', 5, 'Home page'],
      ['Home page', 4, 'Product page'],
      ['Product page', 3, 'Cart'],
      ['Cart', 2, 'Checkout'],
    ],
    wide,
    Array.from({ length: 13 }, (_, at) => ['Everything', at ? at : 1e6, `Tiny ${at}`]),
  ];
  for (const width of widths) {
    for (const rows of pies) checkWords(layOutParts(chart('pie', rows), width, measure), width);
    for (const rows of flows) {
      checkWords(layOutParts(chart('sankey', rows, 'to'), width, measure), width);
    }
  }
});

test('flows are as thick as their numbers, and a name that keeps some says so', () => {
  const rows: Rows = [
    ['Pay', 100, 'Budget'],
    ['Budget', 60, 'Rent'],
    ['Budget', 30, 'Food'],
  ];
  const { shapes } = layOutParts(chart('sankey', rows, 'to'), 600, measure);
  const get = (title: string) => shapes.find((shape) => shape.title === title)!;
  const thick = (title: string) => get(title).about.height;
  assert.ok(Math.abs(thick('Budget to Rent') / thick('Budget to Food') - 2) < 1e-9);
  assert.deepEqual(get('Budget').entries, [
    { label: 'Comes in', value: '100' },
    { label: 'Goes out', value: '90' },
    { label: 'Ends here', value: '10' },
  ]);
  assert.deepEqual(get('Pay').entries, [{ label: 'n', value: '100' }]);
});

test('a flow that skips a step goes around the bar it skips', () => {
  const rows: Rows = [
    ['Free', 900, 'Basic'],
    ['Basic', 400, 'Pro'],
    ['Pro', 250, 'Team'],
    ['Basic', 60, 'Team'],
    ['Free', 30, 'Team'],
  ];
  for (const width of widths) {
    const { shapes } = layOutParts(chart('sankey', rows, 'to'), width, measure);
    const bars = shapes
      .filter(({ isUnder }) => !isUnder)
      .map(({ about, title }) => ({ ...about, title }));
    const ends = (title: string) => title.split(' to ');
    for (const { title, outline } of shapes.filter(({ isUnder }) => isUnder)) {
      // The points of its upper edge, which it reaches at the edges of each column.
      const points = [
        ...outline.split('Z')[0].matchAll(/[ML ]?(-?[\d.e-]+) (-?[\d.e-]+)(?=[CLZ]|$)/g),
      ].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
      const [from, to] = ends(title).map((name) => bars.find((bar) => bar.title === name)!.x);
      for (const x of bars.map((bar) => bar.x).filter((x) => x > from && x < to)) {
        assert.ok(
          points.some((point) => Math.abs(point.x - x) < 0.01),
          `${title} skips ${x}`
        );
      }
      for (const bar of bars.filter((one) => !ends(title).includes(one.title))) {
        const inside = points.filter(
          ({ x, y }) =>
            x >= bar.x - 0.01 &&
            x <= bar.x + bar.width + 0.01 &&
            y > bar.y + 0.01 &&
            y < bar.y + bar.height - 0.01
        );
        assert.deepEqual(inside, [], `${title} runs through ${bar.title} at ${width}`);
      }
    }
  }
});

test('a share is of all that is in the bar the flow leaves', () => {
  const rows: Rows = [
    ['Visits', 100, 'Cart'],
    ['Cart', 40, 'Paid'],
  ];
  const flow = layOutParts(chart('sankey', rows, 'to'), 600, measure).shapes.find(
    ({ title }) => title === 'Cart to Paid'
  )!;
  assert.deepEqual(flow.entries[1], { label: 'Share of Cart', value: '40%' });
});

test('percentages are shown as they were given, without a share of their own', () => {
  const read = (kind: 'pie' | 'treemap', rows: Rows, unit = '%') =>
    layOutParts({ ...chart(kind, rows), unit }, 600, measure);
  const rows: Rows = [
    ['a', 60.4],
    ['b', 39.1],
  ];
  const pie = read('pie', rows);
  assert.deepEqual(pie.captions.flatMap(({ lines }) => lines.slice(-1)).sort(), ['39.1%', '60.4%']);
  assert.deepEqual(pie.shapes[0].entries, [{ label: 'n', value: '60.4%' }]);
  assert.equal(read('treemap', rows.slice(1)).shapes[0].entries.length, 1);
  assert.equal(read('pie', rows, '$').shapes[0].entries[1].value, '60.7%');
  // From elsewhere, a pie of percentages that don't add up says both.
  assert.equal(read('pie', [...rows, ['c', 45]]).shapes[0].entries.length, 2);
});

test('a group names itself with its total, and one that cannot needs a key', () => {
  const rows: Rows = [
    ['Coats', 60, 'Clothing'],
    ['Hats', 20, 'Clothing'],
    ['Boots', 20, 'Shoes'],
  ];
  const wide = layOutParts(chart('treemap', rows, 'group'), 600, measure);
  assert.deepEqual(
    wide.captions.filter(({ isStrong }) => isStrong).map(({ lines }) => lines[0]),
    ['Clothing 80', 'Shoes 20']
  );
  assert.deepEqual([wide.hasGroupNames, wide.hidesText], [true, false]);
  assert.deepEqual(wide.shapes[0].entries.at(-1), { label: 'All of Clothing', value: '80 (80%)' });
  const tight = layOutParts(
    chart('treemap', [...rows, ['Belt', 1, 'Accessories']], 'group'),
    236,
    measure
  );
  assert.deepEqual([tight.hasGroupNames, tight.hidesText], [false, true]);
});

test('words are cut at their end, and it is said that they are', () => {
  const rows: Rows = [
    ['Revenue', 10, 'Costs'],
    ['Costs', 9, 'Operating profit'],
    ['Operating profit', 5, 'Taxes'],
    ['Taxes', 4, 'State'],
  ];
  const { captions, hidesText } = layOutParts(chart('sankey', rows, 'to'), 180, measure);
  const cut = captions.flatMap(({ lines }) => lines).filter((line) => line.includes('...'));
  assert.ok(cut.length && cut.every((line) => line.endsWith('...')), cut.join());
  assert.equal(hidesText, true);
  assert.equal(layOutParts(chart('sankey', rows, 'to'), 700, measure).hidesText, false);
});

test('sums stay exact for amounts in trillions, and drop what adding leaves behind', () => {
  const rows = [
    ['Start', 1_234_567_890_123],
    ['Up', 111],
    ['Down', -5],
    ['End', 1_234_567_890_229],
  ] as Rows;
  assert.deepEqual(
    getRunningTotals(rows, [0, 3]),
    [1_234_567_890_123, 1_234_567_890_234, 1_234_567_890_229, 1_234_567_890_229]
  );
  assert.deepEqual(
    getRunningTotals([['a', 0.1], ['b', 0.2], ['c', -0.3]] as Rows), // prettier-ignore
    [0.1, 0.3, 0]
  );
  assert.equal(cleanSum(-12.34), -12.34);
  assert.equal(cleanSum(0), 0);
});

test('a slice that is nearly all of a pie is drawn in arcs that end elsewhere', () => {
  const values = [[100_000_000, 1], [5]];
  for (const amounts of values) {
    const rows = amounts.map((value, at) => [`s${at}`, value]) as Rows;
    const [{ outline }] = layOutParts(chart('pie', rows), 311, measure).shapes;
    const points = [...outline.matchAll(/(-?[\d.]+) (-?[\d.]+)(?=[A-Z]|$)/g)];
    // After the center and the line to the edge, each point ends an arc.
    points.slice(2).forEach(([, x, y], at) => {
      const [, fromX, fromY] = points[at + 1];
      assert.ok(Math.hypot(Number(x) - Number(fromX), Number(y) - Number(fromY)) > 1, outline);
    });
  }
});

test('tiles keep their proportions when there are many groups', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let poor = 0;
  for (let run = 0; run < 200; run += 1) {
    const rows = Array.from({ length: 24 }, (_, at) => [
      `tile ${at};`,
      Math.round(10 ** (1 + random() * 2.5)),
      `g${at % 6}`,
    ]) as Rows;
    const { shapes } = layOutParts(chart('treemap', rows, 'group'), 276, measure);
    const areas = shapes.map(({ about }) => (about.width + 1.5) * (about.height + 1.5));
    const values = shapes.map(({ title }) => rows.find(([name]) => title.includes(`${name}`))![1]);
    const scale = areas.reduce((a, c) => a + c) / values.reduce<number>((a, c) => a + Number(c), 0);
    areas.forEach((area, at) => {
      if (area < 300) return;
      if (Math.abs(area / (Number(values[at]) * scale) - 1) > 0.3) poor += 1;
    });
  }
  assert.equal(poor, 0);
});
