import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getGeneratedImage, getGeneratedText } from './api-calls';
import { loadProviderCode, ProviderCodeError, waitForProviderCode } from './provider-code';

const text = {
  prompt: 'Hello',
  model: 'gpt-5.2',
  provider: 'openai',
  language: 'en',
  profile: 'normal',
  readsPdfs: false,
  apiKey: 'not-a-real-key',
  getToken: async () => assert.fail('An own key needs no sign-in'),
} as unknown as Parameters<typeof getGeneratedText>[0];

const image = {
  prompt: 'A cat',
  model: 'gpt-image-1',
  provider: 'openai',
  quality: 'standard',
  style: 'vivid',
  apiKey: 'not-a-real-key',
  getToken: text.getToken,
} as unknown as Parameters<typeof getGeneratedImage>[0];

test('code that cannot load is said to be that, not a bad key, and is tried again', async (t) => {
  const sent = t.mock.method(globalThis, 'fetch', async () => assert.fail('Nothing may be sent'));
  // Each request joins the load that is already on its way, so it sees that one fail.
  for (const ask of [() => getGeneratedText(text), () => getGeneratedImage(image)]) {
    const failing = loadProviderCode(() => Promise.reject(new Error('gone')));
    await Promise.all([assert.rejects(ask(), ProviderCodeError), assert.rejects(failing)]);
  }
  assert.equal(sent.mock.callCount(), 0);
  assert.ok((await loadProviderCode()).streamByokText);
});

test('Stop ends the wait for the code at once, and nothing is sent', async (t) => {
  await loadProviderCode();
  const sent = t.mock.method(globalThis, 'fetch', async () => assert.fail('Nothing may be sent'));
  const stop = new AbortController();
  stop.abort();
  await waitForProviderCode(stop.signal);
  await assert.rejects(getGeneratedText({ ...text, signal: stop.signal }), { name: 'AbortError' });
  await assert.rejects(getGeneratedImage({ ...image, signal: stop.signal }), {
    name: 'AbortError',
  });
  assert.equal(sent.mock.callCount(), 0);
});
