// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store';
import { canEditPrompt, getRegenerableId } from '@/utils/message-actions';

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
