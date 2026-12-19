// Bundle with esbuild, then run node's test runner:
//   esbuild apps/client/app/utils/reply-stream.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/reply-stream.test.mjs
//   node --test /tmp/reply-stream.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readReplyPart } from './reply-stream';

/** A stream that sends `parts`, then says nothing more and never closes, like a stalled reply. */
const stalledStream = (parts: string[] = []) =>
  new ReadableStream<string>({
    start(controller) {
      parts.forEach((part) => controller.enqueue(part));
    },
  });

test('passes parts through and reports the end of the stream', async () => {
  const reader = new ReadableStream<string>({
    start(controller) {
      controller.enqueue('Hello');
      controller.close();
    },
  }).getReader();

  assert.deepEqual(await readReplyPart(reader), { value: 'Hello', done: false });
  assert.deepEqual(await readReplyPart(reader), { value: undefined, done: true });
});

test('ends a stalled read when the reply is stopped', async () => {
  const controller = new AbortController();
  const reader = stalledStream(['Partial']).getReader();

  assert.deepEqual(await readReplyPart(reader, { signal: controller.signal }), {
    value: 'Partial',
    done: false,
  });
  const next = readReplyPart(reader, { signal: controller.signal });
  controller.abort();
  assert.deepEqual(await next, { stopped: 'aborted' });
});

test('does not wait for a stream when the reply was already stopped', async () => {
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(
    await readReplyPart(stalledStream().getReader(), { signal: controller.signal }),
    {
      stopped: 'aborted',
    }
  );
});

test('ends a read when nothing arrives within the idle limit', async () => {
  assert.deepEqual(await readReplyPart(stalledStream().getReader(), { idleMs: 20 }), {
    stopped: 'idle',
  });
});

test('passes stream errors on', async () => {
  const reader = new ReadableStream<string>({
    start(controller) {
      controller.error(new Error('provider failed'));
    },
  }).getReader();

  await assert.rejects(readReplyPart(reader), /provider failed/);
});

test('a finished read stops listening, so a later stop or the idle limit changes nothing', async () => {
  const controller = new AbortController();
  const reader = stalledStream(['One']).getReader();

  // The default idle limit is minutes long: had its timer been left running, this test would not end.
  assert.deepEqual(await readReplyPart(reader, { signal: controller.signal }), {
    value: 'One',
    done: false,
  });
  controller.abort();
});
