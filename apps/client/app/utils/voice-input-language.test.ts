// Run: pnpm test voice-input-language
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultConfig } from '@/store';
import { DETECT, getVoiceInputTag, isLanguageDetected } from './voice-input-language';

test('speech is in the language of the replies, unless another one is picked', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: [] }, configurable: true });
  const replies = { ...defaultConfig, language: 'fr' as const };
  assert.equal(getVoiceInputTag(replies), 'fr-FR');
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'hi' }), 'hi-IN');
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'zh-Hant' }), 'zh-TW');
  // Nothing is downloaded to tell it with.
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: DETECT }), 'fr-FR');
  assert.equal(isLanguageDetected({ ...replies, voiceInputLanguage: DETECT }), false);
  // Saved by a version that knew more languages.
  assert.equal(getVoiceInputTag({ ...replies, voiceInputLanguage: 'tlh' }), 'fr-FR');
});
