// Bundle with esbuild, swapping localforage for an in-memory store, then run node's test runner
// (see saved-videos.test.ts for the command).
import { setThreads } from './storage.test-helper';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { getDefaultThread, getSettingsForModel, type IThreads } from '@/store';
import { setSessionProviderKey } from '@/utils/byok-vault';
import {
  getThreads,
  getUserSettings,
  setActiveWorkspaceAccount,
  setUserSettings,
} from '@/utils/lforage';
import { getWebAccess, isWebSearchOn } from '@/utils/model-capabilities';
import { canRunPython, getRequestKeys } from '@/utils/request-keys';

beforeEach(() => setActiveWorkspaceAccount('account'));

const settingsOf = (modelProvider: string, model: string, modelConfig = {}) =>
  ({
    ...getDefaultThread().settings,
    model,
    modelProvider,
    modelType: 'text',
    modelConfig,
  }) as never;

test('search is on where the model has its own, and Firecrawl waits to be picked', () => {
  const on = (provider: Parameters<typeof getWebAccess>[0], model: string, config = {}) =>
    isWebSearchOn(config, getWebAccess(provider, model), 'normal');
  assert.equal(on('google', 'gemini-3.8-flash'), true);
  assert.equal(on('anthropic', 'claude-opus-5-5'), true);
  assert.equal(on('openai', 'gpt-5.2'), true);
  assert.equal(on('openrouter', 'some/model'), true);
  assert.equal(on('deepseek', 'deepseek-v4-pro'), true);
  assert.equal(on('mistral', 'mistral-large-latest'), false);
  assert.equal(on('ollama', 'qwen3'), false);
  assert.equal(on('ollama', 'qwen3', { searchWith: 'firecrawl' }), true);
  assert.equal(on('openai', 'gpt-5.2', { webSearch: false }), false);
  assert.equal(on('openai', 'gpt-5.2', { webSearch: false, searchWith: 'firecrawl' }), false);
});

test('the translator searches only when asked to', () => {
  const webAccess = getWebAccess('openai', 'gpt-5.2');
  assert.equal(isWebSearchOn({}, webAccess, 'grammar-corrector'), false);
  assert.equal(isWebSearchOn({ searchWith: 'firecrawl' }, webAccess, 'grammar-corrector'), false);
  assert.equal(isWebSearchOn({ webSearch: true }, webAccess, 'grammar-corrector'), true);
});

test('only a chat that picked Firecrawl asks for its key', () => {
  setSessionProviderKey('account', 'openai', 'test-not-a-real-key');
  setSessionProviderKey('account', 'mistral', 'test-not-a-real-key');
  const keys = (...args: Parameters<typeof settingsOf>) =>
    getRequestKeys('account', settingsOf(...args), true);
  assert.deepEqual(keys('openai', 'gpt-5.2'), ['openai']);
  assert.deepEqual(keys('mistral', 'mistral-large-latest'), ['mistral']);
  assert.deepEqual(keys('openai', 'gpt-5.2', { searchWith: 'firecrawl' }), ['openai', 'firecrawl']);
});

test('Gemini 2 runs Python only once search is off', () => {
  setSessionProviderKey('account', 'google', 'test-not-a-real-key');
  const runs = (model: string, config = {}) =>
    canRunPython('account', settingsOf('google', model, config), true);
  assert.equal(runs('gemini-2.5-flash'), false);
  assert.equal(runs('gemini-2.5-flash', { webSearch: false }), true);
  assert.equal(runs('gemini-3.8-flash'), true);
});

test('turned off, or handed to Firecrawl, it stays so on the next model', () => {
  const next = (modelConfig: object) =>
    getSettingsForModel(settingsOf('openai', 'gpt-5.2', modelConfig), 'next').modelConfig;
  assert.deepEqual(next({ webSearch: false }), { webSearch: false });
  assert.deepEqual(next({ searchWith: 'firecrawl' }), { searchWith: 'firecrawl' });
  // On goes back to the default, so a model without a search of its own doesn't ask for a key.
  assert.deepEqual(next({ webSearch: true }), {});
});

test('chats saved before search was on by default keep it as it was', async () => {
  const chat = (id: string, version: number, modelConfig: object) => {
    const thread = getDefaultThread({ modelConfig } as never);
    return { ...thread, id, metadata: { ...thread.metadata, version } };
  };
  await setThreads([
    chat('old', 4, {}),
    chat('old-on', 4, { webSearch: true }),
    chat('new', 5, {}),
  ] as unknown as IThreads);
  const read = async () => (await getThreads())!.map(({ settings }) => settings.modelConfig);
  assert.deepEqual(await read(), [{ webSearch: false }, { webSearch: true }, {}]);
  // Saved back and read again, nothing changes.
  await setThreads((await getThreads())!);
  assert.deepEqual(await read(), [{ webSearch: false }, { webSearch: true }, {}]);
});

test('defaults saved before get search on in new chats, unless they turned it off', async () => {
  const saved = async (modelConfig: object) => {
    await setUserSettings(settingsOf('openai', 'gpt-5.2', modelConfig));
    return (await getUserSettings())?.modelConfig;
  };
  assert.deepEqual(await saved({}), {});
  assert.deepEqual(await saved({ webSearch: false }), { webSearch: false });
});

test('DeepSeek Flash, once offered a search it ignores, does not turn to Firecrawl', async () => {
  const flash = (modelConfig: object) => settingsOf('deepseek', 'deepseek-flash', modelConfig);
  const thread = getDefaultThread(flash({ webSearch: true }));
  const picked = getDefaultThread(flash({ webSearch: true, searchWith: 'firecrawl' }));
  await setThreads(
    [thread, picked].map((chat) => ({
      ...chat,
      metadata: { ...chat.metadata, version: 4 },
    })) as IThreads
  );
  setSessionProviderKey('account', 'deepseek', 'test-not-a-real-key');
  assert.deepEqual(
    (await getThreads())!.map(({ settings }) => getRequestKeys('account', settings, true)),
    [['deepseek'], ['deepseek', 'firecrawl']]
  );
  await setUserSettings(flash({ webSearch: true }));
  assert.equal((await getUserSettings())?.modelConfig?.webSearch, undefined);
});
