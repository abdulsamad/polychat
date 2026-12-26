// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store';
import { DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE } from '@/utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import {
  canEditPrompt,
  canModelReadFiles,
  getRegenerableId,
  isPaidVideo,
} from '@/utils/message-actions';

const prompt = (id: string, requestState?: IMessage['metadata']['requestState'], content = id) =>
  ({
    id,
    role: 'user',
    type: 'text',
    content,
    metadata: { requestId: id, requestState },
  }) as IMessage;
const reply = (id: string, type: IMessage['type'] = 'text') =>
  ({ id, role: 'assistant', type, content: id, metadata: {} }) as IMessage;
const none = new Set<string>();

test('only the last message can be regenerated, whatever kind of reply it is', () => {
  assert.equal(getRegenerableId([prompt('a'), reply('a1'), prompt('b'), reply('b1')]), 'b1');
  assert.equal(getRegenerableId([prompt('a'), reply('a1', 'image_url')]), 'a1');
  assert.equal(getRegenerableId([prompt('a'), reply('a1'), prompt('b', 'failed')]), undefined);
  assert.equal(getRegenerableId([prompt('a', 'unsent'), reply('a1', 'video_url')]), undefined);
  assert.equal(getRegenerableId([]), undefined);
});

test('a sent prompt can be edited; a waiting or following one cannot', () => {
  assert.equal(canEditPrompt(prompt('a'), none, none), true);
  assert.equal(canEditPrompt(prompt('a', 'failed'), none, none), true);
  assert.equal(canEditPrompt(prompt('a', 'queued'), new Set(['a']), none), false);
  assert.equal(canEditPrompt(prompt('a', 'unsent'), none, new Set(['a'])), false);
  assert.equal(canEditPrompt(prompt('a', undefined, ' '), none, none), false);
  assert.equal(canEditPrompt(reply('a1'), none, none), false);
  assert.equal(canEditPrompt(undefined, none, none), false);
});

test('a video counts as paid for unless the provider gave up on it or never took it', () => {
  const video = (video_url: object) => ({ ...reply('v', 'video_url'), video_url }) as IMessage;
  assert.equal(isPaidVideo(video({ url: 'blob:x', status: 'ready' })), true);
  assert.equal(isPaidVideo(video({ url: '', status: 'failed', jobId: 'job' })), true);
  assert.equal(
    isPaidVideo(video({ url: '', status: 'failed', jobId: 'job', terminal: true })),
    false
  );
  assert.equal(isPaidVideo(video({ url: '', status: 'failed' })), false);
  assert.equal(isPaidVideo(reply('a')), false);
});

test('Word and PowerPoint files go to every text model, and an old .doc only to Gemini', () => {
  const canRead = (provider: string, mediaType: string, more: Partial<ModelOption> = {}) =>
    canModelReadFiles({ type: 'text', supportsFiles: true, provider, ...more } as ModelOption, [
      { mediaType },
    ]);
  for (const mediaType of [DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE]) {
    for (const provider of ['google', 'anthropic', 'openai', 'mistral', 'ollama']) {
      assert.equal(canRead(provider, mediaType), true);
      assert.equal(canRead(provider, mediaType, { supportsFiles: false }), true);
    }
    assert.equal(canRead('google', mediaType, { type: 'image' }), false);
  }
  assert.equal(canRead('google', 'application/msword'), true);
  assert.equal(canRead('anthropic', 'application/msword'), false);
  assert.equal(canRead('openai', 'application/msword'), false);
  for (const mediaType of ['application/pdf', 'text/plain', 'text/markdown', 'text/csv']) {
    assert.equal(canRead('anthropic', mediaType), true);
    assert.equal(canRead('openai', mediaType), true);
    assert.equal(canRead('ollama', mediaType, { supportsFiles: false }), false);
  }
});

test('a model that runs Python takes the files that code can open, and no others', () => {
  const canRead = (mediaType: string) =>
    canModelReadFiles({ type: 'text', provider: 'ollama' } as ModelOption, [{ mediaType }], true);
  assert.equal(canRead('application/pdf'), true);
  assert.equal(canRead('text/csv'), true);
  assert.equal(canRead('text/plain'), false);
  assert.equal(canRead('image/png'), false);

  // Python opens a PDF that is too large for the provider.
  const canOpen = (runsPython: boolean) =>
    canModelReadFiles(
      { type: 'text', provider: 'openai', supportsFiles: true } as ModelOption,
      [{ mediaType: 'application/pdf', size: 60_000_000 }],
      runsPython
    );
  assert.deepEqual([canOpen(true), canOpen(false)], [true, false]);
});
