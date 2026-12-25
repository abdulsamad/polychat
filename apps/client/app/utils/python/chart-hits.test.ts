// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getHits, type HitMark } from './chart-hits';

const size = { width: 300, height: 200 };
const toPoints = (path: string) =>
  path
    .slice(1, path.indexOf('Z'))
    .split('L')
    .map((point) => point.split(' ').map(Number));

/** Whether a point is in the polygon a path starts with. */
const isIn = (path: string, x: number, y: number) => {
  const points = toPoints(path);
  return points.reduce((inside, [ax, ay], at) => {
    const [bx, by] = points[(at + 1) % points.length];
    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
  }, false);
};
const dot = (x: number, y: number): HitMark => ({
  about: { x: x - 5, y: y - 5, width: 10, height: 10 },
});
const bubble = (x: number, y: number, radius: number): HitMark => ({
  about: { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 },
  outline: 'M0 0Z',
});

test('standing bars answer over the whole chart, with no gap between them', () => {
  const bars = [40, 120, 200].map((x) => ({ about: { x, y: 20, width: 80, height: 150 } }));
  assert.deepEqual(
    getHits(bars, size, 'band', true).map(({ path }) => path),
    ['M32 0H120V200H32Z', 'M120 0H200V200H120Z', 'M200 0H300V200H200Z']
  );
});

test('lying bars answer from edge to edge', () => {
  const bars = [{ about: { x: 90, y: 10, width: 200, height: 30 } }];
  assert.equal(getHits(bars, size, 'band', false)[0].path, 'M0 10H300V40H0Z');
});

test('a point on a line answers halfway to the next, in any order of points', () => {
  const points = [100, 40, 60].map((x) => ({ about: { x, y: 0, width: 0, height: 180 } }));
  assert.deepEqual(getHits(points, size, 'line', true), [
    { at: 1, path: 'M32 0H50V200H32Z' },
    { at: 2, path: 'M50 0H80V200H50Z' },
    { at: 0, path: 'M80 0H300V200H80Z' },
  ]);
});

test('the nearest dot answers, within reach', () => {
  const dots = Array.from({ length: 60 }, (_, at) => dot((at * 37) % 300, (at * 53) % 200));
  const hits = getHits(dots, size, 'point', false);
  for (let x = 3.3; x < 300; x += 11) {
    for (let y = 3.7; y < 200; y += 11) {
      const away = dots.map(({ about }) => Math.hypot(about.x + 5 - x, about.y + 5 - y));
      const found = hits.filter(({ path }) => isIn(path, x, y)).map(({ at }) => at);
      const nearest = away.indexOf(Math.min(...away));
      const [first, second] = away.toSorted((a, b) => a - b);
      // Areas are written to a tenth, so right between two dots either can answer.
      if (second - first < 0.4) continue;
      assert.ok(found.length <= 1);
      // A corner of its area is cut a little short of its reach.
      if (away[nearest] < 23.4) assert.deepEqual(found, [nearest]);
      if (away[nearest] > 24) assert.deepEqual(found, []);
    }
  }
});

test('of dots in one place, the first answers', () => {
  assert.deepEqual(
    getHits([dot(50, 50), dot(50, 50)], size, 'point', false).map(({ at }) => at),
    [0]
  );
});

test('a small bubble lies over a large one around it', () => {
  const hits = getHits([bubble(60, 60, 4), bubble(62, 60, 26)], size, 'point', false);
  assert.deepEqual(
    hits.map(({ at }) => at),
    [1, 0]
  );
  assert.ok(hits.every(({ path }) => path.includes('a')));
});

test('flows lie under the bars they join', () => {
  const shapes = [
    { about: { x: 0, y: 0, width: 1, height: 1 }, outline: 'M1' },
    { about: { x: 0, y: 0, width: 1, height: 1 }, outline: 'M2', isUnder: true },
  ];
  assert.deepEqual(
    getHits(shapes, size, 'shape', false).map(({ at }) => at),
    [1, 0]
  );
});
