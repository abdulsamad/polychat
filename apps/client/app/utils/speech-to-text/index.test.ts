// Run: pnpm test speech-to-text/index
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { speechEngine } from '.';

let recognition: FakeRecognition;
let felt: unknown[] = [];
let notes: number[] = [];
let userAgent = '';

class FakeRecognition {
  onaudiostart?: () => void;
  onresult?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onend?: () => void;
  constructor() {
    recognition = this;
  }
  start() {}
  stop() {
    this.onend?.();
  }
  hear(transcript: string) {
    this.onresult?.({ results: [[{ transcript }]] });
  }
}
class FakeNode {
  gain = { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} };
  onended?: () => void;
  constructor(_context: unknown, { frequency }: { frequency?: number }) {
    if (frequency) notes.push(frequency);
  }
  connect = (next: unknown) => next;
  start() {}
  stop() {
    setImmediate(() => this.onended?.());
  }
}

Object.assign(globalThis, {
  window: { SpeechRecognition: FakeRecognition },
  AudioContext: class {
    currentTime = 0;
    resume = async () => {};
    suspend = async () => {};
  },
  OscillatorNode: FakeNode,
  GainNode: FakeNode,
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  get: () => ({ userAgent, vibrate: (pattern: unknown) => felt.push(pattern) }),
});

const settle = () => new Promise((resolve) => setImmediate(resolve));
beforeEach(() => {
  felt = [];
  notes = [];
  userAgent = 'Chrome';
});

test("the browser's own recognition sounds as the microphone goes on and off, once each", async () => {
  const session = speechEngine.listen('en-US');
  await settle();
  assert.deepEqual(notes, []);
  recognition.onaudiostart?.();
  recognition.hear('Hello');
  // The browser ends a round at a pause and starts another.
  recognition.onend?.();
  recognition.onaudiostart?.();
  await settle();
  assert.equal(notes.length, 2);
  assert.ok(notes[1] > notes[0]);
  session.stop();
  assert.equal((await session.result).text, 'Hello');
  await settle();
  assert.equal(notes.length, 4);
  assert.ok(notes[3] < notes[2]);
  assert.deepEqual(felt, [20, 20]);
});

test('a failure feels different, and saying nothing is none', async () => {
  const quiet = speechEngine.listen('en-US');
  quiet.stop();
  await quiet.result;
  assert.deepEqual(felt, []);
  const blocked = speechEngine.listen('en-US');
  recognition.onerror?.({ error: 'not-allowed', message: '' });
  await blocked.result;
  await settle();
  assert.deepEqual(felt, [[40, 70, 40]]);
  assert.deepEqual(notes, []);
});

test("Android's own sound for the browser's recognition is not doubled", async () => {
  userAgent = 'Mozilla/5.0 (Linux; Android 16) Chrome';
  const session = speechEngine.listen('en-US');
  recognition.onaudiostart?.();
  recognition.hear('Hello');
  session.stop();
  assert.equal((await session.result).text, 'Hello');
  await settle();
  assert.deepEqual(notes, []);
  assert.deepEqual(felt, []);
});
