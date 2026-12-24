import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchVideoApi, parseVideoJob, resolveVideoApiUrl, VideoApiError } from '../src/video';

test('relative video URLs resolve to OpenRouter and unsafe credential destinations are rejected', () => {
  assert.equal(
    resolveVideoApiUrl('/api/v1/videos/job-1'),
    'https://openrouter.ai/api/v1/videos/job-1'
  );
  for (const url of [
    'https://example.com/api/v1/videos/job',
    '//example.com/api/v1/videos/job',
    'http://openrouter.ai/api/v1/videos/job',
    'https://user:pass@openrouter.ai/api/v1/videos/job',
    '/api/v1/chat/completions',
    '/api/v1/videos/../../keys',
  ]) {
    assert.throws(() => resolveVideoApiUrl(url));
  }
});

test('video requests fail before fetch without BYOK or with an unsafe URL', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Unexpected request');
  };
  try {
    await assert.rejects(fetchVideoApi('/api/v1/videos', ''), /BYOK/);
    await assert.rejects(
      fetchVideoApi('https://example.com/api/v1/videos/job', 'user-key'),
      /unsafe/
    );
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('authenticated video requests reject redirects and preserve actionable error status', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/videos/job');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer user-key');
    assert.equal(
      headers.get('HTTP-Referer'),
      'https://polychat.abdulsamad.dev',
      'credits PolyChat'
    );
    assert.equal(headers.get('X-OpenRouter-Title'), 'PolyChat');
    assert.equal(init?.redirect, 'error');
    return new Response('{}', { status: 402 });
  };
  try {
    await assert.rejects(
      fetchVideoApi('/api/v1/videos/job', 'user-key'),
      (error: unknown) =>
        error instanceof VideoApiError && error.status === 402 && /credits/.test(error.message)
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('a refused video says why, and only a 401 blames the key', async () => {
  const original = globalThis.fetch;
  const reply = (status: number, body: unknown) => {
    globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
  };
  try {
    reply(403, {
      error: {
        message: 'Your request was flagged by the provider.',
        metadata: { reasons: ['self-harm'] },
      },
    });
    await assert.rejects(
      fetchVideoApi('/api/v1/videos', 'user-key'),
      (error: unknown) =>
        error instanceof VideoApiError &&
        error.status === 403 &&
        error.message ===
          'OpenRouter refused this video: Your request was flagged by the provider. (self-harm)'
    );
    reply(400, { error: { message: 'Storage is off for this project.', code: 400 } });
    await assert.rejects(
      fetchVideoApi('/api/v1/videos', 'user-key'),
      /OpenRouter refused this video: Storage is off for this project\./
    );
    reply(400, 'not json');
    await assert.rejects(fetchVideoApi('/api/v1/videos', 'user-key'), /error \(400\)/);
    reply(403, 'not json');
    await assert.rejects(fetchVideoApi('/api/v1/videos', 'user-key'), /content filter may have/);
    reply(401, { error: { message: 'No auth credentials found' } });
    await assert.rejects(fetchVideoApi('/api/v1/videos', 'user-key'), /could not authorize/);
  } finally {
    globalThis.fetch = original;
  }
});

test('malformed job responses are rejected before polling', () => {
  for (const value of [
    null,
    {},
    { id: 'job', status: 'unknown' },
    { id: 'job', status: 'completed', unsigned_urls: [123] },
  ]) {
    assert.throws(() => parseVideoJob(value));
  }
  assert.equal(parseVideoJob({ id: 'job', status: 'pending' }).id, 'job');
});
