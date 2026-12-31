import { resetStorage } from './storage.test-helper';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  chatRequestSchema,
  findLanguage,
  getAssistantConfig,
  languages,
  supportedModels,
} from 'utils';

import { defaultConfig } from '@/store';
import { getLanguageTag } from '@/utils';
import { getConfig, setActiveWorkspaceAccount, setConfig } from '@/utils/storage';
import { getLanguageName, getVoiceSample } from '@/utils/voice-sample';

test('takes the region from the browser', () => {
  assert.equal(getLanguageTag('en', ['fr-FR', 'en-IN', 'en-US']), 'en-IN');
  assert.equal(getLanguageTag('pt', ['pt-PT']), 'pt-PT');
  assert.equal(getLanguageTag('zh-Hant', ['zh-CN', 'zh-HK']), 'zh-HK');
  assert.equal(getLanguageTag('es', ['es-419', 'es']), 'es-MX');
});

test('uses the usual region when the browser names none', () => {
  for (const tags of [[], ['en'], ['en-001'], ['de-DE'], ['en-US@posix', 'not a tag']])
    assert.equal(getLanguageTag('en', tags), 'en-US');
  assert.equal(getLanguageTag('zh-Hans', ['zh-TW']), 'zh-CN');
  assert.equal(getLanguageTag('zh-Hans', ['zh-Hans-HK']), 'zh-CN');
  for (const { code } of languages) assert.match(getLanguageTag(code, []), /^[a-z]{2,3}-[A-Z]{2}$/);
});

test('still reads the codes from before, with a region', async () => {
  const old = ['en-IN', 'en-US', 'en-UK', 'hi-IN', 'ur-IN', 'ar-EG', 'tr-TR'];
  const now = ['en', 'en', 'en', 'hi', 'ur', 'ar', 'tr'];
  assert.deepEqual(
    old.map((code) => findLanguage(code)?.code),
    now
  );
  assert.equal(findLanguage('xx'), undefined);

  await resetStorage();
  setActiveWorkspaceAccount('account-1');
  await setConfig({ ...defaultConfig, language: 'en-UK' as never });
  assert.equal((await getConfig())?.language, 'en');
});

test('a free chat may name any language of the list, old codes too', () => {
  const send = (language: string) =>
    chatRequestSchema.safeParse({ model: supportedModels[0].name, prompt: 'Hi', language }).data
      ?.language;
  for (const { code } of languages) assert.equal(send(code), code);
  assert.equal(send('en-IN'), 'en');
  assert.equal(send('Pirate'), undefined);
});

test('names the language to the model, without a region', () => {
  assert.match(getAssistantConfig('normal', 'en').prompt, /^.*Respond in English unless/s);
  assert.match(getAssistantConfig('normal', 'en-IN' as never).prompt, /Respond in English unless/);
  assert.match(getAssistantConfig('normal', 'zh-Hant').prompt, /Chinese \(Traditional\) unless/);
});

test('has a sentence to hear for every language', () => {
  for (const { code } of languages) {
    const tag = getLanguageTag(code, []);
    assert.notEqual(getVoiceSample(tag), getLanguageName(tag, tag), code);
  }
});
