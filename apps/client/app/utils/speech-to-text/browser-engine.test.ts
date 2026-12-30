import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { browserSpeechEngine } from './browser-engine';

let userAgent = '';
let startError: Error | undefined;
let recognition: FakeRecognition;

class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = false;
  starts = 0;
  isAborted = false;
  isActive = false;
  /** Safari may never answer. */
  isSilent = false;
  onresult?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onend?: () => void;

  constructor() {
    recognition = this;
  }
  start() {
    if (startError) throw startError;
    if (this.isActive) throw new Error('InvalidStateError');
    this.isActive = true;
    this.starts += 1;
  }
  end() {
    this.isActive = false;
    this.onend?.();
  }
  stop() {
    if (!this.isSilent) this.end();
  }
  abort() {
    this.isAborted = true;
    if (!this.isSilent) this.end();
  }
  /** Every phrase of the round so far, as browsers send them. */
  hear(...phrases: string[]) {
    this.onresult?.({
      results: phrases.map((transcript) => Object.assign([{ transcript }], { isFinal: true })),
    });
  }
  fail(error: string) {
    this.onerror?.({ error, message: '' });
    if (!this.isSilent) this.end();
  }
}

beforeEach(() => {
  userAgent = 'Macintosh Chrome';
  startError = undefined;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ userAgent }),
  });
  Object.assign(globalThis, { window: { webkitSpeechRecognition: FakeRecognition } });
  mock.method(console, 'error', () => {});
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  mock.restoreAll();
});

test('is supported only where the browser has recognition', () => {
  assert.equal(browserSpeechEngine.isSupported('en-US'), true);
  Object.assign(globalThis, { window: {} });
  assert.equal(browserSpeechEngine.isSupported('en-US'), false);
  Reflect.deleteProperty(globalThis, 'window');
  assert.equal(browserSpeechEngine.isSupported('en-US'), false);
});

test('gives everything that was said until stop, each phrase once', async () => {
  const session = browserSpeechEngine.listen('en-GB');
  recognition.hear('hello');
  recognition.hear('hello', ' how are you');
  session.stop();
  assert.equal(recognition.lang, 'en-GB');
  assert.deepEqual(await session.result, { text: 'hello how are you', problem: undefined });
});

test('goes on listening when the browser ends a round at a pause', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.hear('first part');
  recognition.end();
  assert.equal(recognition.starts, 2);
  recognition.hear('second part');
  session.stop();
  assert.equal((await session.result).text, 'first part second part');
  assert.equal(recognition.starts, 2);
});

test('a silent round ends it and keeps what was said before', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.hear('a note');
  recognition.end();
  recognition.fail('no-speech');
  assert.deepEqual(await session.result, { text: 'a note', problem: undefined });
});

test('says so when nothing was heard', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.fail('no-speech');
  assert.deepEqual(await session.result, { text: '', problem: 'nothing-heard' });
});

test('an error ends it, says why and keeps what was said', async () => {
  for (const [error, problem] of [
    ['not-allowed', 'blocked'],
    ['service-not-allowed', 'turned-off'],
    ['audio-capture', 'no-microphone'],
    ['language-not-supported', 'language'],
    ['network', 'unreachable'],
    ['something-new', 'failed'],
  ]) {
    const session = browserSpeechEngine.listen('en-US');
    recognition.hear('half a');
    recognition.fail(error);
    assert.deepEqual(await session.result, { text: 'half a', problem }, error);
    assert.equal(recognition.starts, 1, error);
  }
});

test('a start the browser refuses is a problem, not an exception', async () => {
  startError = new Error('InvalidStateError');
  assert.deepEqual(await browserSpeechEngine.listen('en-US').result, {
    text: '',
    problem: 'failed',
  });
});

test('what was said survives a restart the browser refuses', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.hear('kept');
  startError = new Error('NotAllowedError');
  recognition.end();
  assert.deepEqual(await session.result, { text: 'kept', problem: undefined });
});

test('an error settles it when the browser sends no end, as Safari does', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.isSilent = true;
  recognition.fail('not-allowed');
  assert.deepEqual(await session.result, { text: '', problem: 'blocked' });
});

test('stop settles it when the browser never answers', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const session = browserSpeechEngine.listen('en-US');
  recognition.hear('kept');
  recognition.isSilent = true;
  session.stop();
  mock.timers.runAll();
  assert.deepEqual(await session.result, { text: 'kept', problem: undefined });
  assert.equal(recognition.isAborted, true);
  mock.timers.reset();
});

test('another tab taking the microphone ends it without a restart', async () => {
  const session = browserSpeechEngine.listen('en-US');
  recognition.hear('so far');
  recognition.fail('aborted');
  assert.deepEqual(await session.result, { text: 'so far', problem: undefined });
  assert.equal(recognition.starts, 1);
});

test('on Android each phrase is a round, and a few quiet ones are let pass', async () => {
  userAgent = 'Linux; Android 16; Chrome';
  const session = browserSpeechEngine.listen('en-US');
  assert.equal(recognition.continuous, false);
  recognition.hear('one');
  recognition.end();
  recognition.fail('no-speech');
  recognition.fail('no-speech');
  recognition.hear('two');
  recognition.end();
  for (let round = 0; round < 3; round += 1) recognition.fail('no-speech');
  assert.equal((await session.result).text, 'one two');
  assert.equal(recognition.starts, 7);
});

test('until a pause: more words start the wait again, then it ends by itself', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const heard: string[] = [];
  const session = browserSpeechEngine.listen('en-US', {
    untilPause: true,
    onText: (text) => heard.push(text),
  });
  assert.equal(recognition.interimResults, true);
  // Longer than a pause, but nothing was said yet.
  mock.timers.tick(10_000);
  assert.equal(recognition.isActive, true);
  recognition.hear('what is');
  mock.timers.tick(1400);
  recognition.hear('what is the time');
  mock.timers.tick(1400);
  assert.equal(recognition.isActive, true);
  mock.timers.tick(200);
  assert.deepEqual(await session.result, { text: 'what is the time', problem: undefined });
  assert.deepEqual(heard, ['what is', 'what is the time']);
  mock.timers.reset();
});

test('until a pause: a round the browser ends early goes on, and silence ends it all', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const session = browserSpeechEngine.listen('en-US', { untilPause: true });
  recognition.fail('no-speech');
  recognition.fail('no-speech');
  assert.equal(recognition.starts, 3);
  mock.timers.tick(30_000);
  assert.deepEqual(await session.result, { text: '', problem: 'nothing-heard' });
  mock.timers.reset();
});

test('until a pause: words already heard are not held up by a browser that never answers', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const session = browserSpeechEngine.listen('en-US', { untilPause: true });
  recognition.hear('hello');
  recognition.stop = () => {};
  mock.timers.tick(1500);
  mock.timers.tick(2000);
  assert.deepEqual(await session.result, { text: 'hello', problem: undefined });
  mock.timers.reset();
});

test('shows the words that come in where the voice cannot be measured, and nothing after the end', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const levels: number[] = [];
    const session = browserSpeechEngine.listen('en-US', { onLevel: (level) => levels.push(level) });
    recognition.hear('hello');
    assert.ok(levels.at(-1)! > 0);
    mock.timers.tick(1000);
    assert.equal(levels.at(-1), 0);
    recognition.hear('hello', 'there');
    session.stop();
    assert.equal(levels.at(-1), 0);
    const count = levels.length;
    mock.timers.tick(1000);
    assert.equal(levels.length, count);
    assert.equal((await session.result).text, 'hello there');
  } finally {
    mock.timers.reset();
  }
});
