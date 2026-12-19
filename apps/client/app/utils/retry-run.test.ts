// Bundle with esbuild, then run node's test runner (see chat-queue.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { IMessage } from '@/store';
import { getRetryRun } from '@/utils/retry-run';

const prompt = (id: string, requestState?: IMessage['metadata']['requestState']) =>
  ({ id, role: 'user', content: id, metadata: { requestId: id, requestState } }) as IMessage;
const reply = (id: string) => ({ id, role: 'assistant', content: id, metadata: {} }) as IMessage;
const run = (messages: IMessage[], queued: string[] = []) => {
  const { retryableMessage, unsentAfter } = getRetryRun(messages, new Set(queued));
  return [retryableMessage?.id, unsentAfter.map(({ id }) => id)];
};

test('a failed or cut-off last prompt is retried alone', () => {
  assert.deepEqual(run([prompt('a'), reply('a1'), prompt('b', 'failed')]), ['b', []]);
  assert.deepEqual(run([prompt('a'), reply('a1'), prompt('b', 'interrupted'), reply('b1')]), [
    'b',
    [],
  ]);
  assert.deepEqual(run([prompt('a'), reply('a1')]), [undefined, []]);
});

test('prompts a closed page never sent go from the first, or the cut-off one before them', () => {
  assert.deepEqual(run([prompt('a'), reply('a1'), prompt('b', 'unsent'), prompt('c', 'unsent')]), [
    'b',
    ['c'],
  ]);
  assert.deepEqual(
    run([prompt('a', 'interrupted'), reply('a1'), prompt('b', 'unsent'), prompt('c', 'unsent')]),
    ['a', ['b', 'c']]
  );
});

test('prompts still waiting in the queue are left out', () => {
  assert.deepEqual(
    run([prompt('a', 'interrupted'), prompt('b', 'unsent'), prompt('q', 'queued')], ['q']),
    ['a', ['b']]
  );
});
