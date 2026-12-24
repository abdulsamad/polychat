// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store';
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

test('Word files go only to Gemini, the one provider that accepts them', () => {
  const canRead = (provider: string, mediaType: string) =>
    canModelReadFiles({ type: 'text', supportsFiles: true, provider } as ModelOption, [
      { mediaType },
    ]);
  for (const word of [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]) {
    assert.equal(canRead('google', word), true);
    assert.equal(canRead('anthropic', word), false);
    assert.equal(canRead('openai', word), false);
  }
  for (const mediaType of ['application/pdf', 'text/plain', 'text/markdown', 'text/csv']) {
    assert.equal(canRead('anthropic', mediaType), true);
    assert.equal(canRead('openai', mediaType), true);
  }
});
