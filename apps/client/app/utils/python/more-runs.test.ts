// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPLY_IDLE_TIMEOUT_MS } from '../reply-stream';
import { askForMoreRuns, MORE_RUNS_WAIT_MS, type MoreRunsQuestion } from './more-runs';

type Answer = MoreRunsQuestion['answer'] | undefined;

test('an answer ends the question', async () => {
  for (const areAllowed of [true, false]) {
    const shown: Answer[] = [];
    const asked = askForMoreRuns((answer) => shown.push(answer));
    shown[0]?.(areAllowed);
    assert.equal(await asked, areAllowed);
    assert.equal(shown.length, 2);
    assert.equal(shown[1], undefined);
  }
});

test('no answer in time is a no, before the reply would count as stopped', async () => {
  const shown: Answer[] = [];
  assert.equal(await askForMoreRuns((answer) => shown.push(answer), { waitMs: 5 }), false);
  assert.equal(shown.at(-1), undefined);
  assert.ok(MORE_RUNS_WAIT_MS < REPLY_IDLE_TIMEOUT_MS);
});

test('Stop ends the question, and a stopped reply never asks', async () => {
  const controller = new AbortController();
  const shown: Answer[] = [];
  const show = (answer: Answer) => shown.push(answer);
  const asked = askForMoreRuns(show, { signal: controller.signal });
  controller.abort();
  assert.equal(await asked, false);
  assert.equal(shown.length, 2);
  assert.equal(await askForMoreRuns(show, { signal: controller.signal }), false);
  assert.equal(shown.length, 2);
});
