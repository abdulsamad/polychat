// Run: pnpm test voice-input-language
import { resetCaches } from './caches.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultConfig, type IConfig } from '@/store';
import source from './speech-to-text/tinyasr/files.json';
import { checkPacks, downloadPack, findVoicePack } from './speech-to-text/tinyasr/packs';
import { AUTOMATIC } from './text-to-speech';
import {
  DETECT,
  getDetection,
  getHeardLanguages,
  getLanguageAfterDownload,
  getLanguageAfterRemoval,
  getListeningSuffix,
  getVoiceInputTag,
  isLanguageDetected,
} from './voice-input-language';

Object.defineProperty(globalThis, 'navigator', {
  value: { languages: [], mediaDevices: {} },
  configurable: true,
});

test('speech is in the language of the replies, unless another one is picked', () => {
  const replies = { ...defaultConfig, language: 'fr' as const };
  assert.equal(getVoiceInputTag(replies), 'fr-FR');
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'hi' }), 'hi-IN');
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'zh-Hant' }), 'zh-TW');
  // Nothing is downloaded to tell it with.
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: DETECT }), 'fr-FR');
  assert.equal(isLanguageDetected({ ...replies, voiceInputLanguage: DETECT }), false);
  assert.equal(getListeningSuffix({ ...replies, voiceInputLanguage: DETECT }), ' in French');
  // Saved by a version that knew more languages.
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'tlh' }), 'fr-FR');
});

/** As if the packs for these languages had been downloaded. */
const keepPacks = async (...tags: string[]) => {
  const stored = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
    },
    AudioWorkletNode: class {},
  });
  resetCaches();
  const cache = await caches.open('polychat-voice-input');
  const files = [
    source.speechDetector,
    source.languageDetector,
    ...tags.map((tag) => findVoicePack(tag)!.pack.file),
  ];
  for (const { sha256 } of files) {
    await cache.put(`/kept/polychat-voice-input/${sha256}`, new Response('x'));
  }
  await checkPacks();
};
const detectWith = (language: IConfig['language']) => ({
  ...defaultConfig,
  language,
  voiceInputLanguage: DETECT,
});
const getHeardCodes = (language: IConfig['language']) =>
  getHeardLanguages(detectWith(language))
    .map(({ code }) => code)
    .sort();

test('a language is not guessed at when it would be mistaken for that of the replies', async () => {
  await keepPacks('hi-IN');
  assert.deepEqual(getHeardCodes('hi'), ['hi']);
  assert.deepEqual(getDetection(detectWith('hi')), {
    findLanguage: true,
    exceptLanguages: ['mr-IN', 'ur-PK'],
  });
  assert.equal(getListeningSuffix(detectWith('hi')), ' in Hindi');
  // The replies say nothing about which of them is spoken.
  assert.deepEqual(getHeardCodes('en'), ['hi', 'mr', 'ur']);
  assert.deepEqual(getHeardCodes('fr'), ['hi', 'mr', 'ur']);
  assert.equal(getListeningSuffix(detectWith('fr')), '');

  await keepPacks('en-US', 'hi-IN');
  assert.deepEqual(getHeardCodes('hi'), ['en', 'hi', 'ru', 'uk']);
  assert.deepEqual(getHeardCodes('en'), ['en', 'hi', 'mr', 'ru', 'uk', 'ur']);
  assert.deepEqual(getHeardCodes('ru'), ['en', 'hi', 'mr', 'ru', 'ur']);

  await keepPacks('es-ES');
  assert.deepEqual(getHeardCodes('es'), ['es', 'it', 'pt']);

  for (const [own, tag, heard] of [
    ['id', 'id-ID', ['id']],
    ['ta', 'ta-IN', ['ta']],
    ['pa', 'pa-IN', ['pa']],
    ['cs', 'cs-CZ', ['cs']],
    ['sv', 'sv-SE', ['da', 'nl', 'sv']],
    ['zh-Hant', 'zh-TW', ['zh-Hant']],
  ] as const) {
    await keepPacks(tag);
    assert.deepEqual(getHeardCodes(own), heard);
  }
});

test('nothing is said to be listened for while the download it starts with is gone', async () => {
  await keepPacks('en-US', 'hi-IN');
  const cache = await caches.open('polychat-voice-input');
  const { sha256 } = findVoicePack('hi-IN')!.pack.file;
  await cache.delete(`/kept/polychat-voice-input/${sha256}`);
  await checkPacks();
  assert.deepEqual(getHeardCodes('hi'), []);
  assert.equal(getListeningSuffix(detectWith('hi')), '');
  assert.deepEqual(getHeardCodes('ru'), ['en', 'ru']);
});

test('a download turns detection on, unless that would lose what someone picked', async () => {
  const english = findVoicePack('en-US')!.pack;
  const hindi = findVoicePack('hi-IN')!.pack;
  await keepPacks('en-US', 'hi-IN');
  const after = (voiceInputLanguage: string, pack = english, wasChosen = false) =>
    getLanguageAfterDownload(
      { ...defaultConfig, language: 'hi', voiceInputLanguage },
      pack,
      wasChosen
    );
  assert.equal(after(AUTOMATIC, hindi), DETECT);
  assert.equal(after(AUTOMATIC, english), DETECT);
  assert.equal(after('en', english), 'en');
  assert.equal(after('en', hindi), DETECT);
  // Detection leaves it out, with replies in Hindi.
  assert.equal(after('ur', english), 'ur');
  // It only brings back what was gone.
  assert.equal(after(AUTOMATIC, hindi, true), AUTOMATIC);

  await keepPacks('en-US');
  // Nothing hears these here.
  assert.equal(after('fr', english), DETECT);
  // Now the browser does.
  Object.assign(window, { SpeechRecognition: class {} });
  assert.equal(after('ur', english), 'ur');
  assert.equal(after('fr', english), 'fr');
});

test('detection ends with the last pack, but not while another one is coming', async () => {
  const english = findVoicePack('en-US')!.pack;
  const hindi = findVoicePack('hi-IN')!.pack;
  await keepPacks('en-US', 'hi-IN');
  assert.equal(getLanguageAfterRemoval(detectWith('en'), english), DETECT);
  await keepPacks('en-US');
  assert.equal(getLanguageAfterRemoval(detectWith('en'), english), AUTOMATIC);
  const picked = { ...defaultConfig, voiceInputLanguage: 'fr' };
  assert.equal(getLanguageAfterRemoval(picked, english), 'fr');

  Object.assign(globalThis, { fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
  const done = downloadPack(hindi, async () => {});
  assert.equal(getLanguageAfterRemoval(detectWith('en'), english), DETECT);
  await done;
});
