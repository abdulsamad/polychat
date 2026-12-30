import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { browserVoiceEngine } from './browser-engine';
import { AUTOMATIC, findVoice, getVoicesFor } from './voices';

const voice = (name: string, lang: string, more: Partial<SpeechSynthesisVoice> = {}) =>
  ({ name, lang, voiceURI: name, localService: true, default: false, ...more }) as const;

/** Part of what Chrome lists on a Mac, in its order. */
const macVoices = [
  voice('Samantha', 'en-US'),
  voice('Eddy (English (United States))', 'en-US'),
  voice('Eddy (Spanish (Spain))', 'es-ES'),
  voice('Mónica', 'es-ES'),
  voice('Paulina', 'es-MX'),
  voice('Lekha', 'hi-IN'),
  voice('Majed', 'ar-001'),
  voice('Rishi', 'en-IN'),
];

let voices: SpeechSynthesisVoice[];
let spoken: FakeUtterance[];
let cancels: number;
let speakError: Error | undefined;

class FakeUtterance {
  lang = '';
  rate = 0;
  pitch = 0;
  voice?: SpeechSynthesisVoice;
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  constructor(readonly text: string) {}
}

const options = { language: 'en-IN', voice: AUTOMATIC, speed: 1, pitch: 1 };
const names = () => browserVoiceEngine.getVoices().map(({ name }) => name);
const getAutomatic = (language: string) =>
  findVoice(browserVoiceEngine.getVoices(), language, AUTOMATIC)?.name;

beforeEach(() => {
  voices = macVoices;
  spoken = [];
  cancels = 0;
  speakError = undefined;
  mock.method(console, 'warn', () => {});
  const speechSynthesis = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    cancel: () => (cancels += 1),
    resume: () => {},
    speak: (utterance: FakeUtterance) => {
      if (speakError) throw speakError;
      spoken.push(utterance);
    },
  });
  Object.assign(globalThis, {
    window: { speechSynthesis },
    SpeechSynthesisUtterance: FakeUtterance,
  });
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  Reflect.deleteProperty(globalThis, 'window');
});

test('is supported only where the browser can speak, and never throws elsewhere', async () => {
  assert.equal(browserVoiceEngine.isSupported(), true);
  Reflect.deleteProperty(globalThis, 'window');
  assert.equal(browserVoiceEngine.isSupported(), false);
  assert.deepEqual(browserVoiceEngine.getVoices(), []);
  browserVoiceEngine.onVoicesChange(() => {})();
  browserVoiceEngine.allowLater();
  assert.equal(await browserVoiceEngine.start(options).prepare('hello')(), 'failed');
});

test('picks the region first, and no robotic voice while there is another', () => {
  assert.equal(getAutomatic('en-IN'), 'Rishi');
  assert.equal(getAutomatic('en-US'), 'Samantha');
  assert.equal(getAutomatic('es-ES'), 'Mónica');
  assert.equal(getAutomatic('ar-EG'), 'Majed');
  assert.equal(getAutomatic('ur-IN'), undefined);
  voices = [...macVoices, voice('Google UK English Female', 'en-GB', { localService: false })];
  assert.equal(getAutomatic('en-GB'), 'Google UK English Female');
});

test('lists names without their language, tags as they should be, and no voice twice', () => {
  voices = [
    voice('Samantha', 'en-US', { voiceURI: 'com.apple.voice.super-compact.en-US.Samantha' }),
    voice('Samantha', 'en-US', { voiceURI: 'com.apple.voice.enhanced.en-US.Samantha' }),
    voice('Eddy (English (United States))', 'en-US'),
    voice('Eddy (English (United Kingdom))', 'en-GB'),
    voice('Microsoft Ravi - English (India)', 'en_IN', { localService: false }),
  ];
  assert.deepEqual(names(), ['Samantha', 'Microsoft Ravi', 'Eddy', 'Eddy']);
  const [samantha, ravi] = browserVoiceEngine.getVoices();
  assert.equal(samantha.id, 'com.apple.voice.enhanced.en-US.Samantha');
  assert.deepEqual([ravi.language, ravi.isOnline], ['en-IN', true]);
  assert.deepEqual(
    browserVoiceEngine.getVoices().map(({ isNovelty }) => Boolean(isNovelty)),
    [false, false, true, true]
  );
  // Picked before its better quality was downloaded.
  const picked = 'com.apple.voice.super-compact.en-US.Samantha';
  assert.equal(findVoice(browserVoiceEngine.getVoices(), 'en-IN', picked)?.id, samantha.id);
});

test('finds voices whose tag has an older name of the language', () => {
  voices = [
    voice('Carmit', 'iw_IL'),
    voice('Damayanti', 'in_ID'),
    voice('Rosa', 'tl_PH'),
    voice('Nora', 'no_NO'),
    voice('Sinji', 'zh-HK'),
    voice('Tingting', 'cmn-CN'),
    voice('Odd', ''),
  ];
  assert.deepEqual(['he-IL', 'id-ID', 'fil-PH', 'nb-NO', 'zh-CN'].map(getAutomatic), [
    'Carmit',
    'Damayanti',
    'Rosa',
    'Nora',
    'Tingting',
  ]);
});

test('a picked voice is used only for its language', () => {
  const listed = browserVoiceEngine.getVoices();
  assert.equal(findVoice(listed, 'es-ES', 'Paulina')?.name, 'Paulina');
  assert.equal(findVoice(listed, 'hi-IN', 'Paulina')?.name, 'Lekha');
  assert.equal(findVoice(listed, 'en-IN', 'gone')?.name, 'Rishi');
  assert.equal(findVoice(listed, 'ur-IN', 'Paulina'), undefined);
  const any = { id: 'nova', name: 'Nova', isOnline: true };
  assert.deepEqual(
    getVoicesFor([...listed, any], 'hi-IN').map(({ id }) => id),
    ['Lekha', 'nova']
  );
});

test('tells when the browser finds its voices', () => {
  let changes = 0;
  const stop = browserVoiceEngine.onVoicesChange(() => (changes += 1));
  window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
  stop();
  window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
  assert.equal(changes, 1);
});

test('says a part with the voice, speed and pitch asked for', async () => {
  const output = browserVoiceEngine.start({
    language: 'es-ES',
    voice: 'Paulina',
    speed: 1.5,
    pitch: 0.8,
  });
  const say = output.prepare('hola');
  assert.equal(spoken.length, 0);
  const result = say();
  const [{ text, lang, rate, pitch, voice: used }] = spoken;
  assert.deepEqual([text, lang, rate, pitch, used?.name], ['hola', 'es-ES', 1.5, 0.8, 'Paulina']);
  spoken[0].onend?.();
  assert.equal(await result, 'said');
});

test('leaves the voice to the browser when none speaks the language', () => {
  const output = browserVoiceEngine.start({ ...options, language: 'ur-IN' });
  void output.prepare('hello')();
  assert.equal(spoken[0].voice, undefined);
  assert.equal(spoken[0].lang, 'ur-IN');
  output.stop();
});

test('an error is a result, not an exception', async () => {
  const output = browserVoiceEngine.start(options);
  for (const [error, expected] of [
    ['canceled', 'cut-off'],
    ['interrupted', 'cut-off'],
    ['not-allowed', 'blocked'],
    ['network', 'unreachable'],
    ['synthesis-failed', 'failed'],
  ]) {
    const result = output.prepare('hello')();
    spoken.at(-1)?.onerror?.({ error });
    assert.equal(await result, expected, error);
  }
  speakError = new Error('refused');
  assert.equal(await output.prepare('hello')(), 'failed');
});

test('goes on when the browser never says it is done, later for a slow voice', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let result: string | undefined;
  const output = browserVoiceEngine.start({ ...options, speed: 0.5 });
  void output
    .prepare('0123456789')()
    .then((how) => (result = how));
  mock.timers.tick(7_900);
  await Promise.resolve();
  assert.equal(result, undefined);
  const before = cancels;
  mock.timers.tick(200);
  await Promise.resolve();
  assert.equal(result, 'said');
  // It may be talking still, and next the microphone may open.
  assert.equal(cancels, before + 1);
});

test('stop settles what is being said, and nothing is said after it', async () => {
  const output = browserVoiceEngine.start(options);
  const result = output.prepare('one')();
  const next = output.prepare('two');
  const before = cancels;
  output.stop();
  assert.equal(await result, 'cut-off');
  assert.equal(cancels, before + 1);
  assert.equal(await next(), 'cut-off');
  assert.equal(spoken.length, 1);

  // Once all is said there is nothing to silence but the end of its sound.
  const last = browserVoiceEngine.start(options);
  const done = last.prepare('three')();
  spoken[1].onend?.();
  await done;
  const after = cancels;
  last.stop();
  assert.equal(cancels, after);
});
