// Run: pnpm test tinyasr
import { resetCaches, stores } from '../../caches.test-helper';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { speechEngine } from '..';
import { deviceSpeechEngine } from './engine';
import source from './files.json';
import {
  checkPacks,
  downloadPack,
  findVoicePack,
  getPacksState,
  removePack,
  stopPackDownload,
  voicePacks,
} from './packs';
import { closeRecognizer, tryPack } from './recognizer';
import type { SpeechReply, SpeechRequest } from './worker';

/** The real files are large, so small ones stand in for them, listed with their own hashes. */
const standIns = new Map<string, string>();
const standIn = (file: { name: string; size: number; sha256: string; mirror?: unknown }) => {
  const content = `content of ${file.name}`;
  standIns.set(file.name, content);
  file.size = content.length;
  file.sha256 = createHash('sha256').update(content).digest('hex');
  delete file.mirror;
};
[
  source.engine,
  source.speechDetector,
  source.languageDetector,
  ...source.packs.map(({ file }) => file),
].forEach(standIn);

const english = findVoicePack('en-US')!.pack;
const hindi = findVoicePack('hi-IN')!.pack;
let isOnline = true;
const stored = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    SpeechRecognition: class {
      start() {
        browserStarts += 1;
      }
    },
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
  },
});
let soundAsked: unknown[] = [];
let browserStarts = 0;
let canLoad = true;
let isAsking = false;
let microphoneError: string | undefined;
let worker: FakeWorker;
let microphone: { port: { onmessage?: (event: unknown) => void } };
let track: {
  stop: () => void;
  isOn: boolean;
  addEventListener: (name: string, end: () => void) => void;
};
let unplug: () => void;

class FakeWorker {
  onmessage?: (event: { data: SpeechReply }) => void;
  onerror?: (event: { message: string }) => void;
  asked: SpeechRequest[] = [];
  isOver = false;
  constructor() {
    worker = this;
  }
  postMessage(request: SpeechRequest) {
    this.asked.push(request);
    if (request.type === 'load' && canLoad) this.say({ type: 'loaded' });
  }
  say(data: SpeechReply) {
    if (!this.isOver) this.onmessage?.({ data });
  }
  terminate() {
    this.isOver = true;
  }
}
class FakeContext {
  state = 'running';
  audioWorklet = { addModule: async () => {} };
  createMediaStreamSource = () => ({ connect: () => {} });
  close = async () => {};
  resume = async () => {};
  suspend = async () => {};
}
class FakeNode {
  port = {};
  constructor() {
    microphone = this;
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const untilTrue = async (check: () => boolean) => {
  while (!check()) await settle();
};
const speak = () => microphone.port.onmessage?.({ data: new Float32Array(640).fill(0.2) });
const startListening = async (options = {}) => {
  const session = deviceSpeechEngine.listen('en-US', options);
  await untilTrue(() => Boolean(microphone && worker?.asked.some(({ type }) => type === 'start')));
  const id = worker.asked
    .flatMap((request) => (request.type === 'start' ? request.id : []))
    .at(-1)!;
  return { ...session, id };
};
const getAsked = () => worker.asked.map(({ type }) => type);

beforeEach(async () => {
  resetCaches();
  stored.clear();
  isOnline = true;
  soundAsked = [];
  browserStarts = 0;
  canLoad = true;
  isAsking = false;
  microphoneError = undefined;
  worker = undefined as never;
  microphone = undefined as never;
  track = {
    isOn: true,
    stop: () => (track.isOn = false),
    addEventListener: (_name, end) => (unplug = end),
  };
  Object.assign(globalThis, {
    Worker: FakeWorker,
    AudioContext: FakeContext,
    AudioWorkletNode: FakeNode,
    fetch: async (address: string) => {
      if (!isOnline) throw new TypeError('Failed to fetch');
      return new Response(standIns.get(address.split('/').pop()!));
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async ({ audio }: MediaStreamConstraints) => {
          soundAsked.push(audio);
          if (isAsking) return new Promise(() => {});
          if (microphoneError) throw new DOMException('', microphoneError);
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    },
  });
  mock.method(console, 'error', () => {});
  await checkPacks();
});
afterEach(() => {
  closeRecognizer();
  mock.restoreAll();
  mock.timers.reset();
});

const addEnglish = () => downloadPack(english, async () => {});

test('every pack comes from a fixed version, and a language is in one pack only', () => {
  const codes = voicePacks.flatMap(({ languages }) => Object.keys(languages));
  assert.equal(new Set(codes).size, codes.length);
  assert.match(source.huggingFaceRevision, /^[0-9a-f]{40}$/);
  assert.match(source.gitHubRevision, /^[0-9a-f]{40}$/);
});

test('a language finds its pack, whatever its region', () => {
  const getCode = (tag: string) => findVoicePack(tag)?.code;
  assert.equal(getCode('en-IN'), 'en');
  assert.equal(getCode('zh-TW'), 'zh-Hant');
  assert.equal(getCode('zh-CN'), 'zh-Hans');
  assert.equal(getCode('nb-NO'), 'no-Bokmål');
  assert.equal(getCode('sw-TZ'), undefined);
});

test('it is there once its pack is downloaded, until it is removed', async () => {
  assert.equal(deviceSpeechEngine.isSupported('en-US'), false);
  await addEnglish();
  assert.equal(deviceSpeechEngine.isSupported('en-US'), true);
  assert.equal(deviceSpeechEngine.isSupported('hi-IN'), false);
  await downloadPack(hindi, async () => {});
  await removePack(english);
  assert.equal(deviceSpeechEngine.isSupported('en-US'), false);
  assert.equal(deviceSpeechEngine.isSupported('hi-IN'), true);
  await removePack(hindi);
  assert.equal(stores.get('polychat-voice-input')?.size, 0);
});

test('a pack that cannot be downloaded or run says why, and is not kept', async () => {
  isOnline = false;
  await addEnglish();
  assert.equal(getPacksState().problem?.kind, 'unreachable');
  isOnline = true;
  await downloadPack(english, () => Promise.reject(new Error('No memory')));
  assert.equal(getPacksState().problem?.kind, 'cannot-run');
  assert.equal(getPacksState().download, undefined);
  assert.equal(deviceSpeechEngine.isSupported('en-US'), false);
});

test('speech becomes text, and stopping gives the last words', async () => {
  await addEnglish();
  const texts: string[] = [];
  const levels: number[] = [];
  const { result, stop, id } = await startListening({
    onText: (text: string) => texts.push(text),
    onLevel: (level: number) => levels.push(level),
  });
  speak();
  await untilTrue(() => getAsked().includes('hear'));
  worker.say({ type: 'heard', id, text: 'Hello', seconds: 0.5 });
  worker.say({ type: 'heard', id, text: 'Hello', seconds: 0.6 });
  stop();
  assert.equal(track.isOn, false);
  await untilTrue(() => getAsked().includes('finish'));
  worker.say({ type: 'finished', id, text: 'Hello there.' });
  assert.deepEqual(await result, { text: 'Hello there.', problem: undefined });
  assert.deepEqual(texts, ['Hello']);
  assert.ok(levels[0] > 0);
  assert.equal(levels.at(-1), 0);
});

test('a pause ends it only when asked to, measured in the sound', async () => {
  await addEnglish();
  const talk = await startListening({ untilPause: true });
  worker.say({ type: 'heard', id: talk.id, text: '', seconds: 20 });
  worker.say({ type: 'heard', id: talk.id, text: 'Hello', seconds: 21 });
  worker.say({ type: 'heard', id: talk.id, text: 'Hello', seconds: 22.4 });
  assert.equal(track.isOn, true);
  worker.say({ type: 'heard', id: talk.id, text: 'Hello', seconds: 22.5 });
  assert.equal(track.isOn, false);
  worker.say({ type: 'finished', id: talk.id, text: 'Hello.' });
  assert.equal((await talk.result).text, 'Hello.');

  track.isOn = true;
  const dictation = await startListening();
  worker.say({ type: 'heard', id: dictation.id, text: 'Hello', seconds: 1 });
  worker.say({ type: 'heard', id: dictation.id, text: 'Hello', seconds: 60 });
  assert.equal(track.isOn, true);
  worker.say({ type: 'heard', id: dictation.id, text: 'Hello', seconds: 61 });
  assert.equal(track.isOn, false);
});

test('silence is told apart from a failure', async () => {
  await addEnglish();
  const { result, stop, id } = await startListening();
  stop();
  worker.say({ type: 'finished', id, text: '' });
  assert.deepEqual(await result, { text: '', problem: 'nothing-heard' });
});

test('a failure keeps the words heard before it, and the next try starts afresh', async () => {
  await addEnglish();
  const { result, id } = await startListening();
  const broken = worker;
  worker.say({ type: 'heard', id, text: 'Hello', seconds: 1 });
  worker.say({ type: 'failed', reason: 'Out of memory' });
  assert.deepEqual(await result, { text: 'Hello', problem: 'failed' });
  assert.equal(track.isOn, false);
  await startListening().then(() => untilTrue(() => worker !== broken));
  assert.equal(broken.isOver, true);
});

test('a microphone that is blocked, missing or unplugged ends it', async () => {
  await addEnglish();
  microphoneError = 'NotAllowedError';
  assert.equal((await deviceSpeechEngine.listen('en-US').result).problem, 'blocked');
  microphoneError = 'NotFoundError';
  assert.equal((await deviceSpeechEngine.listen('en-US').result).problem, 'no-microphone');
  microphoneError = undefined;
  const { result, id } = await startListening();
  await untilTrue(() => Boolean(unplug));
  worker.say({ type: 'heard', id, text: 'Hello', seconds: 1 });
  unplug();
  worker.say({ type: 'finished', id, text: 'Hello.' });
  assert.equal((await result).text, 'Hello.');
});

test('a model that never answers does not hold voice input up', async () => {
  await addEnglish();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { result, stop, id } = await startListening();
  worker.say({ type: 'heard', id, text: 'Hello', seconds: 1 });
  stop();
  mock.timers.tick(19_000);
  worker.say({ type: 'heard', id, text: 'Hello you', seconds: 2 });
  mock.timers.tick(19_000);
  assert.equal(worker.isOver, false);
  mock.timers.tick(1_000);
  assert.deepEqual(await result, { text: 'Hello you', problem: undefined });
  assert.equal(worker.isOver, true);
});

test('a pack the chats pushed out is not downloaded again unasked', async () => {
  await addEnglish();
  stores.clear();
  const { problem } = await deviceSpeechEngine.listen('en-US').result;
  assert.equal(problem, 'download-gone');
  // Nor does the browser's own recognition get the voice instead, also after a failed download.
  assert.equal(speechEngine.isSupported('en-US'), true);
  isOnline = false;
  await addEnglish();
  assert.equal((await speechEngine.listen('en-US').result).problem, 'download-gone');
  assert.equal(browserStarts, 0);
  await removePack(english);
  assert.equal(deviceSpeechEngine.isSupported('en-US'), false);
  void speechEngine.listen('en-US').result;
  assert.equal(browserStarts, 1);
});

test('a chosen pack is used before the page has looked at what is here', async () => {
  stored.set('voice-packs-chosen', JSON.stringify([english.file.name]));
  assert.equal(getPacksState().kept.size, 0);
  assert.equal((await speechEngine.listen('en-US').result).problem, 'download-gone');
  assert.equal(browserStarts, 0);
});

test('trying a new pack out leaves the one in use alone', async () => {
  await addEnglish();
  const { result, stop, id } = await startListening();
  const used = worker;
  await downloadPack(hindi, tryPack);
  assert.equal(getPacksState().problem, undefined);
  assert.notEqual(worker, used);
  assert.equal(worker.isOver, true);
  assert.equal(used.isOver, false);
  stop();
  used.say({ type: 'finished', id, text: 'Hello.' });
  assert.equal((await result).text, 'Hello.');
});

test('a stop while a pack is tried out ends it, and nothing of it stays', async () => {
  canLoad = false;
  const done = downloadPack(english, tryPack);
  await untilTrue(() => Boolean(worker));
  stopPackDownload();
  await done;
  assert.equal(worker.isOver, true);
  assert.equal(getPacksState().download, undefined);
  assert.equal(getPacksState().problem, undefined);
  assert.equal(deviceSpeechEngine.isSupported('en-US'), false);
  assert.equal(stores.get('polychat-voice-input')?.size, 0);
});

test('removing a pack leaves what a download shares with it', async () => {
  await addEnglish();
  await downloadPack(hindi, () => removePack(english));
  assert.equal(getPacksState().problem, undefined);
  assert.equal(stores.get('polychat-voice-input')?.size, 4);
  assert.deepEqual([...getPacksState().kept], [hindi.file.name]);
});

test('a microphone nobody answers for is not waited for without end', async () => {
  await addEnglish();
  isAsking = true;
  mock.timers.enable({ apis: ['setTimeout'] });
  const { result } = deviceSpeechEngine.listen('en-US', { untilPause: true });
  mock.timers.tick(30_000);
  assert.deepEqual(await result, { text: '', problem: 'nothing-heard' });
});

test('the sound is raw, unless the microphone gives none that way', async () => {
  await addEnglish();
  await startListening();
  await untilTrue(() => soundAsked.length === 1);
  assert.equal((soundAsked[0] as MediaTrackConstraints).noiseSuppression, false);
  const hear = (level: number, seconds: number) =>
    microphone.port.onmessage?.({ data: new Float32Array(16_000 * seconds).fill(level) });
  hear(0, 1);
  assert.equal(soundAsked.length, 1);
  hear(0, 1);
  await untilTrue(() => soundAsked.length === 2);
  assert.equal(soundAsked[1], true);
  hear(0, 5);
  assert.equal(soundAsked.length, 2);
  closeRecognizer();

  await startListening();
  await untilTrue(() => soundAsked.length === 3);
  hear(0.2, 1);
  hear(0, 5);
  assert.equal(soundAsked.length, 3);
});

const getRequest = <T extends SpeechRequest['type']>(type: T) =>
  worker.asked.filter((request) => request.type === type).at(-1) as Extract<
    SpeechRequest,
    { type: T }
  >;
const hearSeconds = (seconds: number) => {
  for (let at = 0; at < seconds * 25; at += 1) speak();
};
const answerGuess = async (code: string, share: number, seconds = 1) => {
  await untilTrue(() => getAsked().at(-1) === 'guess' || getAsked().includes('guess'));
  worker.say({ type: 'guessed', id: getRequest('guess').id, guess: { seconds, code, share } });
  await settle();
};

test('a language with another pack takes over, and hears all of it again', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  const texts: string[] = [];
  const talk = await startListening({
    findLanguage: true,
    untilPause: true,
    onText: (text: string) => texts.push(text),
  });
  const first = worker;
  await untilTrue(() => Boolean(microphone));
  hearSeconds(1);
  worker.say({ type: 'heard', id: talk.id, text: 'Mujay', seconds: 1 });
  await untilTrue(() => getAsked().includes('guess'));
  const { codes } = getRequest('guess');
  assert.deepEqual([...codes].sort(), ['en', 'hi', 'mr', 'ru', 'uk', 'ur']);
  assert.equal(codes[0], 'en');
  await answerGuess('hi', 0.95);

  await untilTrue(() => worker !== first && getAsked().includes('hear'));
  assert.equal(first.isOver, true);
  assert.equal(track.isOn, true);
  const start = getRequest('start');
  assert.equal(start.language, 'hi');
  const replayed = worker.asked.reduce(
    (sum, request) => sum + (request.type === 'hear' ? request.samples.length : 0),
    0
  );
  assert.equal(replayed, 16_000);
  // The words of the first model stay until there are better ones, and are no pause.
  worker.say({ type: 'heard', id: start.id, text: '', seconds: 5 });
  assert.equal(track.isOn, true);
  worker.say({ type: 'heard', id: start.id, text: 'मुझे', seconds: 5.1 });
  assert.deepEqual(texts, ['Mujay', 'मुझे']);
  talk.stop();
  await answerGuess('hi', 0.95);
  await untilTrue(() => getAsked().includes('finish'));
  worker.say({ type: 'finished', id: start.id, text: 'मुझे एक' });
  assert.equal((await talk.result).text, 'मुझे एक');

  // The next one starts with the language that was spoken.
  closeRecognizer();
  worker = undefined as never;
  await startListening({ findLanguage: true });
  assert.equal(getRequest('start').language, 'hi');
});

test('an unsure guess changes nothing, and one language alone is never guessed at', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  closeRecognizer();
  await startListening();
  const plain = worker;
  await untilTrue(() => Boolean(microphone));
  hearSeconds(1);
  await untilTrue(() => getAsked().includes('hear'));
  assert.equal(
    plain.asked.some(({ type }) => type === 'guess'),
    false
  );
  closeRecognizer();
  worker = undefined as never;

  // The one that was spoken last is no way around it.
  await startListening({ findLanguage: true, exceptLanguages: ['hi-IN', 'ur-PK'] });
  assert.equal(getRequest('start').language, 'en');
  hearSeconds(1);
  await untilTrue(() => getAsked().includes('guess'));
  assert.deepEqual([...getRequest('guess').codes].sort(), ['en', 'mr', 'ru', 'uk']);
  closeRecognizer();
  worker = undefined as never;

  const talk = await startListening({ findLanguage: true });
  const { language } = getRequest('start');
  const used = worker;
  hearSeconds(1);
  await answerGuess(language === 'hi' ? 'en' : 'hi', 0.7);
  talk.stop();
  await untilTrue(() => worker.asked.filter(({ type }) => type === 'guess').length === 2);
  await answerGuess(language === 'hi' ? 'en' : 'hi', 0.5);
  await untilTrue(() => getAsked().includes('finish'));
  assert.equal(worker, used);
  const text = language === 'hi' ? 'नमस्ते' : 'Hello';
  worker.say({ type: 'finished', id: talk.id, text });
  assert.equal((await talk.result).text, text);
});

test('another language does not take over while the pack to start with is gone', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  closeRecognizer();
  worker = undefined as never;
  const talk = await startListening({ findLanguage: true });
  hearSeconds(1);
  await answerGuess('hi', 0.95);
  talk.stop();
  closeRecognizer();

  stores.get('polychat-voice-input')?.forEach((_, url, store) => {
    if (url.includes(english.file.sha256)) store.delete(url);
  });
  await checkPacks();
  const { result } = deviceSpeechEngine.listen('en-US', { findLanguage: true });
  assert.equal((await result).problem, 'download-gone');
});

test('English that was taken for Hindi is written by the English model in the end', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  closeRecognizer();
  const listen = async (written: string) => {
    worker = undefined as never;
    const talk = await startListening({ findLanguage: true });
    hearSeconds(0.9);
    talk.stop();
    await answerGuess('hi', 0.9);
    await untilTrue(() => getAsked().includes('finish') && getRequest('start').language === 'hi');
    const hindiWorker = worker;
    worker.say({ type: 'finished', id: getRequest('start').id, text: written });
    return { result: talk.result, hindiWorker };
  };

  const { result, hindiWorker } = await listen('Play two easy codes for 8,000 now');
  await untilTrue(() => worker !== hindiWorker && getAsked().includes('finish'));
  assert.equal(getRequest('start').language, 'en');
  worker.say({ type: 'finished', id: getRequest('start').id, text: 'Play two easy chords.' });
  assert.equal((await result).text, 'Play two easy chords.');

  closeRecognizer();
  const mixed = await listen('Please meeting cancel कर दो');
  assert.equal((await mixed.result).text, 'Please meeting cancel कर दो');
});

test('it tells when the microphone is really on, and when it is off again', async () => {
  await addEnglish();
  const told: boolean[] = [];
  const onMicrophone = (isOn: boolean) => told.push(isOn);
  const { stop } = await startListening({ onMicrophone });
  await untilTrue(() => Boolean(microphone.port.onmessage));
  assert.deepEqual(told, []);
  speak();
  speak();
  assert.deepEqual(told, [true]);
  stop();
  assert.deepEqual(told, [true, false]);

  microphoneError = 'NotAllowedError';
  await deviceSpeechEngine.listen('en-US', { onMicrophone }).result;
  assert.deepEqual(told, [true, false]);
});

test('a new recording ends the one before it, which then leaves the model alone', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  closeRecognizer();
  worker = undefined as never;
  const old = await startListening({ findLanguage: true });
  const oldLanguage = getRequest('start').language;
  hearSeconds(0.9);
  worker.say({ type: 'heard', id: old.id, text: 'Some words', seconds: 0.9 });
  old.stop();
  await untilTrue(() => getAsked().includes('guess'));
  const used = worker;

  const next = deviceSpeechEngine.listen('en-US', { findLanguage: true });
  assert.deepEqual(await old.result, { text: 'Some words', problem: undefined });
  await untilTrue(() => used.asked.filter(({ type }) => type === 'start').length === 2);
  // The answer that would have changed the language comes too late.
  await answerGuess(oldLanguage === 'hi' ? 'en' : 'hi', 0.9);
  await settle();
  assert.equal(worker, used);
  assert.equal(used.isOver, false);
  assert.equal(getAsked().includes('finish'), false);
  next.stop();
  await untilTrue(() => used.asked.filter(({ type }) => type === 'guess').length === 2);
  await answerGuess('en', 0);
  await untilTrue(() => getAsked().includes('finish'));
  const { id } = getRequest('start');
  assert.notEqual(id, old.id);
  used.say({ type: 'finished', id, text: 'नमस्ते' });
  assert.equal((await next.result).text, 'नमस्ते');
});

test('words that were shown stay when the model that takes over hears none', async () => {
  await addEnglish();
  await downloadPack(hindi, async () => {});
  closeRecognizer();
  worker = undefined as never;
  const talk = await startListening({ findLanguage: true });
  const first = worker;
  const other = getRequest('start').language === 'hi' ? 'en' : 'hi';
  hearSeconds(0.9);
  first.say({ type: 'heard', id: talk.id, text: 'Some words', seconds: 0.9 });
  talk.stop();
  await answerGuess(other, 0.9);
  await untilTrue(() => worker !== first && getAsked().includes('finish'));
  worker.say({ type: 'finished', id: getRequest('start').id, text: '' });
  assert.deepEqual(await talk.result, { text: 'Some words', problem: undefined });
});

test('a browser that can no longer run packs does not listen by itself instead', async () => {
  await addEnglish();
  Reflect.deleteProperty(globalThis, 'AudioWorkletNode');
  const { result } = speechEngine.listen('en-US');
  assert.equal((await result).problem, 'download-gone');
  assert.equal(browserStarts, 0);
});

test('no tone while a microphone gives nothing, but once it was opened again', async () => {
  await addEnglish();
  const told: boolean[] = [];
  const { stop } = await startListening({ onMicrophone: (isOn: boolean) => told.push(isOn) });
  await untilTrue(() => Boolean(microphone.port.onmessage));
  for (let piece = 0; piece < 49; piece += 1) {
    microphone.port.onmessage?.({ data: new Float32Array(640) });
  }
  assert.deepEqual(told, []);
  microphone.port.onmessage?.({ data: new Float32Array(640) });
  await untilTrue(() => told.length > 0);
  assert.equal(soundAsked.length, 2);
  stop();
  assert.deepEqual(told, [true, false]);
});
