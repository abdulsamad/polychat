// Run with: pnpm test request-keys
import './storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultModel } from 'utils';

import {
  createVault,
  forgetSessionProviderKey,
  isProviderConfigured,
  lockSavedKeys,
  setSessionProviderKey,
} from '@/utils/byok-vault';
import { describeMissingKey, getMissingKeyProvider } from '@/utils/request-keys';

const settingsOf = (modelProvider: string, model: string, modelType?: string) =>
  ({ model, modelProvider, modelType }) as Parameters<typeof getMissingKeyProvider>[1];

const own = settingsOf('openai', 'gpt-5.2', 'text');

test('a key used without saving is missing once it is gone', async () => {
  // Until the saved keys are known it may only be locked.
  assert.equal(getMissingKeyProvider('session', own), undefined);
  await isProviderConfigured('session', 'openai');
  assert.equal(getMissingKeyProvider('session', own), 'openai');
  setSessionProviderKey('session', 'openai', 'test-not-a-real-key');
  assert.equal(getMissingKeyProvider('session', own), undefined);
  // Another provider's key doesn't help.
  assert.equal(
    getMissingKeyProvider('session', settingsOf('mistral', 'mistral-large-latest')),
    'mistral'
  );
  forgetSessionProviderKey('session', 'openai');
  assert.equal(getMissingKeyProvider('session', own), 'openai');
});

test('free text models need no key, pictures and videos always do', async () => {
  await isProviderConfigured('free', 'openai');
  assert.equal(
    getMissingKeyProvider('free', settingsOf('openrouter', defaultModel, 'text')),
    undefined
  );
  // Chats from before the type was saved.
  assert.equal(getMissingKeyProvider('free', settingsOf('openrouter', defaultModel)), undefined);
  assert.equal(
    getMissingKeyProvider('free', settingsOf('openai', 'gpt-image-2', 'image')),
    'openai'
  );
  assert.equal(
    getMissingKeyProvider('free', settingsOf('openrouter', 'some/video', 'video')),
    'openrouter'
  );
});

test('a key that is only locked is not missing', async () => {
  await createVault('locked', 'openai', 'test-not-a-real-key', {
    passphrase: 'correct horse battery',
  });
  lockSavedKeys();
  assert.equal(getMissingKeyProvider('locked', own), undefined);
  assert.equal(
    getMissingKeyProvider('locked', settingsOf('mistral', 'mistral-large-latest')),
    'mistral'
  );
});

test('it names what to add', () => {
  assert.equal(
    describeMissingKey('openai'),
    'Add your OpenAI key to use this model, or pick another one.'
  );
  assert.match(describeMissingKey('ollama'), /^Add your Ollama address /);
  // Picking another model doesn't help one on hold.
  assert.equal(
    describeMissingKey('openai', true),
    'The prompt on hold needs your OpenAI key. Add it, or cancel that prompt.'
  );
});

test('an old chat on a model no longer offered asks for the key of its maker', async () => {
  await isProviderConfigured('old', 'openai');
  for (const [model, provider] of [
    ['gemini-1.5-flash', 'google'],
    ['nano-banana-pro-preview', 'google'],
    ['gpt-4o-mini', 'openai'],
    ['dall-e-3', 'openai'],
    ['claude-sonnet-5', 'anthropic'],
    ['mistral-large-latest', 'mistral'],
    ['deepseek-chat', 'deepseek'],
    ['a-model-nobody-knows', 'openrouter'],
  ]) {
    const old = { model } as Parameters<typeof getMissingKeyProvider>[1];
    assert.equal(getMissingKeyProvider('old', old), provider, model);
  }
});
