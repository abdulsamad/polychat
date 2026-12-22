// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/scroll-glide.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/scroll-glide.test.mjs
//   node --test /tmp/scroll-glide.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { glideStep, startGlide } from './scroll-glide';

const VIEWPORT = 600;

/** Time to settle, checking that every frame moves forward and none passes the target. */
const settle = (distance: number, frame: number) => {
  let glide = startGlide(0, distance);
  let time = 0;
  while (glide.position !== distance) {
    const next = glideStep(glide, distance, frame, VIEWPORT);
    assert.ok(next.position > glide.position && next.position <= distance);
    glide = next;
    time += frame;
    assert.ok(time < 3000, 'never settles');
  }
  assert.equal(glide.velocity, 0);
  return time;
};

test('a new line settles in under a second', () => {
  const time = settle(28, 1000 / 60);
  assert.ok(time > 600 && time < 1000, `${time}ms`);
});

test('it starts softly instead of at full speed', () => {
  const first = glideStep(startGlide(0, 28), 28, 16, VIEWPORT);
  const second = glideStep(first, 28, 16, VIEWPORT);
  assert.ok(first.position < 0.5);
  assert.ok(second.position - first.position > first.position);
});

test('lines that keep coming blend into one steady movement', () => {
  let glide = startGlide(0, 28);
  let slowest = Infinity;
  let fastest = 0;
  for (let time = 0; time < 6000; time += 16) {
    const target = 28 * (1 + Math.floor(time / 400));
    const next = glideStep(glide, target, 16, VIEWPORT);
    if (time > 2000) {
      slowest = Math.min(slowest, next.position - glide.position);
      fastest = Math.max(fastest, next.position - glide.position);
    }
    glide = next;
  }
  assert.ok(slowest > 0.4 && fastest < 1.8, `${slowest} to ${fastest}px a frame`);
});

test('the glide takes about the same time at any frame rate', () => {
  assert.ok(Math.abs(settle(100, 1000 / 60) - settle(100, 1000 / 120)) < 60);
});

test('it catches up faster from further behind', () => {
  assert.ok(settle(200, 16) < settle(28, 16) * 1.3);
});

test('a long way skips to half a viewport from the end', () => {
  assert.ok(
    glideStep(startGlide(0, 10_000), 10_000, 16, VIEWPORT).position >= 10_000 - VIEWPORT / 2
  );
  assert.ok(settle(10_000, 16) < 1500);
});

test('a stalled frame does not leap', () => {
  assert.deepEqual(
    glideStep(startGlide(0, 100), 100, 5000, VIEWPORT),
    glideStep(startGlide(0, 100), 100, 64, VIEWPORT)
  );
});

test('content that got shorter ends the glide at the new end', () => {
  const glide = glideStep({ ...startGlide(100, 100), velocity: 1 }, 60, 16, VIEWPORT);
  assert.equal(glide.position, 60);
  assert.equal(glide.velocity, 0);
});

test('a fast reply keeps its newest lines in view', () => {
  for (const linesPerSecond of [5, 10, 20]) {
    let glide = startGlide(0, 28);
    let behind = 0;
    let steps = 0;
    for (let time = 0; time < 8000; time += 16) {
      const target = 28 * (1 + Math.floor((time * linesPerSecond) / 1000));
      glide = glideStep(glide, target, 16, VIEWPORT);
      if (time < 3000) continue;
      behind += target - glide.position;
      steps += 1;
    }
    assert.ok(behind / steps < 50, `${linesPerSecond} lines: ${behind / steps}px behind`);
  }
});

test('one big block does not make the glide abrupt', () => {
  let glide = startGlide(0, 0);
  let fastest = 0;
  for (let time = 0; time < 1000; time += 16) {
    const next = glideStep(glide, 140, 16, VIEWPORT);
    fastest = Math.max(fastest, next.position - glide.position);
    glide = next;
  }
  assert.ok(fastest < 14, `${fastest}px in a frame`);
});
