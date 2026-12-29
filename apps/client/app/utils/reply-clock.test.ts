import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createReplyClock, createReplyTime } from './reply-clock';

const setUp = () => {
  let now = 0;
  const clock = createReplyClock(() => now);
  return { clock, at: (ms: number) => (now = ms) };
};

test('each moment counts to what the model was doing, and the rest is waiting', () => {
  const { clock, at } = setUp();
  at(100);
  clock.enter('thinking');
  at(400);
  clock.enter('waiting');
  at(450);
  clock.enter('writing');
  at(650);
  // Said again with every word.
  clock.enter('writing');
  at(1000);
  clock.enter('tools');
  at(3000);
  clock.enter('waiting');
  at(3500);
  clock.enter('writing');
  at(4000);
  assert.deepEqual(clock.read(), { thinkingMs: 300, toolsMs: 2000, writingMs: 1050 });
  // Asked again, it has only what came since.
  at(4100);
  assert.equal(clock.read().writingMs, 1150);
});

test('a step has only its own thinking and writing', () => {
  const { clock, at } = setUp();
  clock.enter('writing');
  at(500);
  assert.deepEqual(clock.endStep(), { thinkingMs: 0, writingMs: 500 });
  clock.enter('thinking');
  at(700);
  clock.enter('writing');
  at(1000);
  assert.deepEqual(clock.endStep(), { thinkingMs: 200, writingMs: 300 });
});

test('thinking that is said to end late does not stop a tool', () => {
  const { clock, at } = setUp();
  clock.enter('thinking');
  at(100);
  clock.enter('tools');
  clock.endThinking();
  at(900);
  assert.deepEqual(clock.read(), { thinkingMs: 100, toolsMs: 800, writingMs: 0 });
});

test('a reply that never began was all waiting', () => {
  const { clock, at } = setUp();
  at(900);
  assert.deepEqual(clock.read(), { thinkingMs: 0, toolsMs: 0, writingMs: 0 });
});

test('reading it again and again changes nothing', () => {
  const run = (isRead: boolean) => {
    const { clock, at } = setUp();
    clock.enter('thinking');
    for (let ms = 0; ms <= 900; ms += 100) {
      at(ms);
      if (ms === 300) clock.enter('writing');
      if (isRead) clock.read();
    }
    return [clock.endStep(), clock.read()];
  };
  assert.deepEqual(run(true), run(false));
});

test("a reply's time stands still while it waits, also when waits overlap", () => {
  let now = 1000;
  const time = createReplyTime(() => now);
  now = 1500;
  const endFirst = time.pause();
  now = 2000;
  assert.equal(time.getElapsedMs(), 500);
  const endSecond = time.pause();
  now = 3000;
  endFirst();
  endFirst();
  assert.equal(time.getElapsedMs(), 500);
  now = 4000;
  endSecond();
  now = 4200;
  assert.equal(time.getElapsedMs(), 700);
});
