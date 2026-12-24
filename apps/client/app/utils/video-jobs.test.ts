import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishVideoJob, isVideoJobActive } from './video-jobs';
import { getVideoDuration } from './video-settings';

test('checking an existing job never submits generation and releases its lock on abort', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Unexpected request');
  };
  const controller = new AbortController();
  try {
    const result = finishVideoJob(
      { id: 'saved-job', status: 'pending' },
      'user-key',
      controller.signal
    );
    assert.equal(isVideoJobActive('saved-job'), true);
    await assert.rejects(
      finishVideoJob({ id: 'saved-job', status: 'pending' }, 'user-key'),
      /already/
    );
    controller.abort();
    await assert.rejects(result, { name: 'AbortError' });
    assert.equal(isVideoJobActive('saved-job'), false);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('terminal provider failures retain their reason without another request', async () => {
  await assert.rejects(
    finishVideoJob(
      { id: 'failed-job', status: 'failed', error: 'Content policy restriction' },
      'user-key'
    ),
    (error: unknown) =>
      error instanceof Error &&
      'terminal' in error &&
      error.terminal === true &&
      /policy/.test(error.message)
  );
  assert.equal(isVideoJobActive('failed-job'), false);
});

test('completed saved jobs download existing content without a paid submission', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://openrouter.ai/api/v1/videos/completed-job/content?index=0');
    assert.notEqual(init?.method, 'POST');
    return new Response(new Blob(['mock video'], { type: 'video/mp4' }));
  };
  try {
    const result = await finishVideoJob(
      { id: 'completed-job', status: 'completed', usage: { cost: 0.25 } },
      'user-key'
    );
    assert.equal(result.jobId, 'completed-job');
    assert.equal(result.status, 'ready');
    assert.equal(result.cost, 0.25);
    assert.equal(calls, 1);
    URL.revokeObjectURL(result.url);
  } finally {
    globalThis.fetch = original;
  }
});

test('checking a saved job requires BYOK before taking a lock or making requests', async () => {
  await assert.rejects(
    finishVideoJob({ id: 'locked-job', status: 'pending' }, ''),
    /OpenRouter key/
  );
  assert.equal(isVideoJobActive('locked-job'), false);
});

/** Answers each request in turn, without the waits between them. */
const withAnswers = async (
  answers: (() => Response | Promise<Response>)[],
  run: (requests: { url: string; method?: string }[]) => Promise<void>
) => {
  const original = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };
  const requests: { url: string; method?: string }[] = [];
  globalThis.fetch = async (url, init) => {
    const answer = answers[requests.length];
    requests.push({ url: String(url), method: init?.method });
    if (!answer) throw new Error('Unexpected request');
    return answer();
  };
  globalThis.setTimeout = ((callback: () => void) =>
    original.setTimeout(callback, 0)) as typeof setTimeout;
  try {
    await run(requests);
  } finally {
    Object.assign(globalThis, original);
  }
};
const dropped = () => {
  throw new TypeError('Failed to fetch');
};
const timedOut = () => {
  throw new DOMException('The operation timed out.', 'TimeoutError');
};
const status =
  (value: string, id = 'job') =>
  () =>
    Response.json({ id, status: value });
const clip = () => new Response(new Blob(['mock video'], { type: 'video/mp4' }));

test('a dropped connection is waited out, and never submits another video', async () => {
  await withAnswers(
    [dropped, timedOut, status('in_progress'), dropped, status('completed'), dropped, clip],
    async (requests) => {
      const result = await finishVideoJob({ id: 'job', status: 'pending' }, 'user-key');
      assert.equal(result.status, 'ready');
      assert.equal(requests.length, 7);
      assert.ok(requests.every(({ method }) => method !== 'POST'));
      URL.revokeObjectURL(result.url);
    }
  );
});

test('a refused check ends at once', async () => {
  await withAnswers([() => new Response('', { status: 401 })], async (requests) => {
    await assert.rejects(finishVideoJob({ id: 'job', status: 'pending' }, 'user-key'), /key/);
    assert.equal(requests.length, 1);
  });
});

test('a download that keeps failing ends as one that can be checked again', async () => {
  await withAnswers([dropped, dropped, dropped, dropped], async (requests) => {
    await assert.rejects(
      finishVideoJob({ id: 'job', status: 'completed' }, 'user-key'),
      (error: unknown) =>
        error instanceof Error &&
        /free/.test(error.message) &&
        'terminal' in error &&
        error.terminal === false
    );
    assert.equal(requests.length, 4);
  });
  assert.equal(isVideoJobActive('job'), false);
});

test('an unsafe address from the provider fails without a request', async () => {
  await withAnswers([], async (requests) => {
    await assert.rejects(
      finishVideoJob(
        { id: 'job', status: 'pending', polling_url: 'https://example.com/api/v1/videos/job' },
        'user-key'
      ),
      /unsafe/
    );
    assert.equal(requests.length, 0);
  });
});

test('a length the model does not offer falls back to its first one', () => {
  const capabilities = { durations: [4, 5, 6] };
  assert.equal(getVideoDuration(5, capabilities), 5);
  assert.equal(getVideoDuration(-1, capabilities), 4);
  assert.equal(getVideoDuration(undefined, capabilities), 4);
  // Not listed yet, right after a reload: the choice stands unless it is no length at all.
  assert.equal(getVideoDuration(30), 30);
  assert.equal(getVideoDuration(-1), 4);
});
