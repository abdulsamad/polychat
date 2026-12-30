import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import { createLevelReader, measureMicrophone } from './mic-level';

const FRAME = 1 / 60;
const sound = (decibels: number) =>
  Float32Array.from({ length: 256 }, (_, index) => (index % 2 ? 1 : -1) * 10 ** (decibels / 20));

const readFor = (read: ReturnType<typeof createLevelReader>, decibels: number, seconds: number) => {
  let level = 0;
  for (let time = 0; time < seconds; time += FRAME) level = read(sound(decibels), FRAME);
  return level;
};

test('is zero in a silent or a quiet room', () => {
  assert.equal(readFor(createLevelReader(), -200, 1), 0);
  assert.equal(readFor(createLevelReader(), -55, 1), 0);
});

test('rises with the voice, up to one', () => {
  const read = createLevelReader();
  readFor(read, -60, 1);
  const soft = read(sound(-42), FRAME);
  const normal = read(sound(-32), FRAME);
  assert.ok(soft > 0 && soft < normal && normal < 1);
  assert.equal(read(sound(-5), FRAME), 1);
});

test('gets used to a steady noise, and still hears a voice over it', () => {
  const read = createLevelReader();
  readFor(read, -60, 1);
  assert.ok(read(sound(-44), FRAME) > 0);
  assert.equal(readFor(read, -44, 10), 0);
  assert.ok(read(sound(-24), FRAME) > 0.3);
});

test('a loud voice shows however long it goes on', () => {
  assert.ok(readFor(createLevelReader(), -18, 60) > 0.3);
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A desktop Chrome in which the microphone is allowed, and what became of it. */
const setBrowser = (AudioContext: unknown) => {
  const track = { isStopped: false, stop: () => (track.isStopped = true) };
  let open = () => {};
  const stream = new Promise((resolve) => {
    open = () => resolve({ getTracks: () => [track] });
  });
  const mediaDevices = { getUserMedia: mock.fn(() => stream) };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'Macintosh Chrome/140.0',
      permissions: { query: async () => ({ state: 'granted' }) },
      mediaDevices,
    },
  });
  Object.assign(globalThis, { window: { matchMedia: () => ({ matches: true }) }, AudioContext });
  return { track, mediaDevices, open: () => open() };
};

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'AudioContext');
  mock.restoreAll();
});

test('frees a microphone that opens only after the end', async () => {
  const browser = setBrowser(class {});
  const stop = measureMicrophone(() => assert.fail('nothing is measured'));
  await settle();
  assert.equal(browser.mediaDevices.getUserMedia.mock.callCount(), 1);
  stop();
  browser.open();
  await settle();
  assert.equal(browser.track.isStopped, true);
});

test('frees the microphone when its sound cannot be read', async () => {
  mock.method(console, 'warn', () => {});
  const browser = setBrowser(
    class {
      constructor() {
        throw new Error('No audio');
      }
    }
  );
  measureMicrophone(() => assert.fail('nothing is measured'));
  browser.open();
  await settle();
  assert.equal(browser.track.isStopped, true);
});
