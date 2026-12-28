import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createVideoTimer, finishVideoJob, isVideoJobActive, submitVideoJob } from './video-jobs';
import {
  getVideoDuration,
  getVideoPrice,
  getVideoSettings,
  getVideoShape,
  withPrice,
} from './video-settings';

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

test('a length the model does not offer falls back to its default', () => {
  const capabilities = { durations: [4, 5, 6] };
  assert.equal(getVideoDuration(5, capabilities), 5);
  assert.equal(getVideoDuration(-1, capabilities), 5);
  assert.equal(getVideoDuration(undefined, capabilities), 5);
  // Not listed yet, right after a reload: the choice stands unless it is no length at all.
  assert.equal(getVideoDuration(30), 30);
  assert.equal(getVideoDuration(-1), 5);
});

test('a clip is near 5 seconds, 720p and wide unless chosen, and only what the model offers', () => {
  const capabilities = {
    durations: [4, 6, 8],
    resolutions: ['1080p', '720p'],
    aspectRatios: ['9:16', '16:9'],
    generateAudio: true,
  };
  assert.deepEqual(getVideoSettings({}, capabilities), {
    duration: 4,
    resolution: '720p',
    aspectRatio: '16:9',
    generateAudio: true,
  });
  assert.deepEqual(
    getVideoSettings(
      { duration: 8, resolution: '1080p', aspectRatio: '9:16', generateAudio: false },
      capabilities
    ),
    { duration: 8, resolution: '1080p', aspectRatio: '9:16', generateAudio: false }
  );
  assert.equal(getVideoSettings({}, { resolutions: ['480p'] }).resolution, '480p');
});

test('the price before sending is never under what the clip should cost', () => {
  const settings = { duration: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: true };
  const price = (pricingSkus: Record<string, string>, files: { mediaType: string }[] = []) =>
    getVideoPrice(settings, { pricingSkus }, files);
  assert.equal(price({ duration_seconds_with_audio_720p: '0.1' }), 'about $0.50');
  assert.equal(price({ duration_seconds_720p: '0.1001' }), 'about $0.51');
  assert.equal(price({ duration_seconds_720p: '0.0001' }), 'about $0.01');
  assert.equal(
    price({
      text_to_video_duration_seconds_720p: '0.1',
      image_to_video_duration_seconds_720p: '0.2',
    }),
    'up to $1.00'
  );
  assert.equal(price({ video_tokens: '0.000001' }), undefined);
  assert.equal(price({ duration_seconds_720p: '0.1' }, [{ mediaType: 'video/mp4' }]), undefined);
  assert.equal(getVideoPrice(settings, undefined), undefined);
  assert.equal(withPrice('Retry', 'about $0.50'), 'Retry - about $0.50');
  assert.equal(withPrice('Retry'), 'Retry');
});

test('a shape is read from its ratio, and an unknown one is left out', () => {
  assert.deepEqual(getVideoShape('9:16'), { width: 9, height: 16 });
  assert.deepEqual(getVideoShape('auto'), {});
  assert.deepEqual(getVideoShape(), {});
});

const withSubmits = async (
  answers: Array<() => Response>,
  run: (keys: Array<string | null>) => Promise<unknown>
) => {
  const original = globalThis.fetch;
  const originalTimeout = globalThis.setTimeout;
  const keys: Array<string | null> = [];
  globalThis.fetch = async (_input, init) => {
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    return answers[keys.length - 1]();
  };
  globalThis.setTimeout = ((callback: () => void) =>
    originalTimeout(callback, 0)) as typeof setTimeout;
  try {
    await run(keys);
  } finally {
    globalThis.fetch = original;
    globalThis.setTimeout = originalTimeout;
  }
};
const lost = () => {
  throw new TypeError('Failed to fetch');
};
const answer =
  (body: object, status = 200) =>
  () =>
    Response.json(body, { status });

test('a request whose answer is lost is sent again under the same key', () =>
  withSubmits(
    [lost, answer({ error: { message: 'busy' } }, 409), answer({ id: 'job', status: 'pending' })],
    async (keys) => {
      assert.equal((await submitVideoJob({ prompt: 'x' }, 'key')).id, 'job');
      assert.equal(keys.length, 3);
      assert.ok(keys[0]);
      assert.equal(new Set(keys).size, 1);
    }
  ));

test('a request the provider is still taking is waited for, not given up on', () =>
  withSubmits(
    [
      lost,
      ...Array.from({ length: 8 }, () => answer({}, 409)),
      answer({ id: 'job', status: 'pending' }),
    ],
    async (keys) => {
      assert.equal((await submitVideoJob({}, 'key')).id, 'job');
      assert.equal(new Set(keys).size, 1);
    }
  ));

test('the same prompt asks under its own key again, and a changed request under another', () =>
  withSubmits(
    Array.from({ length: 3 }, () => answer({ id: 'job', status: 'pending' })),
    async (keys) => {
      await submitVideoJob({ prompt: 'x' }, 'key', undefined, 'prompt');
      await submitVideoJob({ prompt: 'x' }, 'key', undefined, 'prompt');
      await submitVideoJob({ prompt: 'y' }, 'key', undefined, 'prompt');
      assert.equal(keys[0], keys[1]);
      assert.notEqual(keys[0], keys[2]);
      assert.ok(keys[0]!.length <= 255);
    }
  ));

test('a video asked for in a chat carries the chat id', async () => {
  const original = globalThis.fetch;
  const sessions: (string | null)[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sessions.push(new Headers(init?.headers).get('x-session-id'));
    return Response.json({ id: 'job', status: 'pending' });
  }) as typeof fetch;
  try {
    await submitVideoJob({ prompt: 'x' }, 'key', undefined, 'prompt', 'chat-1');
    await submitVideoJob({ prompt: 'x' }, 'key');
    assert.deepEqual(sessions, ['chat-1', null]);
  } finally {
    globalThis.fetch = original;
  }
});

test('only a refusal has a status, since a lost answer leaves it open', async () => {
  const statusOf = (error: unknown) => (error as { status?: number }).status;
  await withSubmits([lost, answer({}, 429), answer({}, 429)], () =>
    assert.rejects(submitVideoJob({}, 'key'), (error) => statusOf(error) === undefined)
  );
  await withSubmits([answer({}, 429), answer({}, 429), answer({}, 429)], () =>
    assert.rejects(submitVideoJob({}, 'key'), (error) => statusOf(error) === 429)
  );
});

test('a refused request is not sent again, and one never answered says it may be billed', async () => {
  await withSubmits([answer({ error: { message: 'No' } }, 400)], async (keys) => {
    await assert.rejects(submitVideoJob({}, 'key'), /No/);
    assert.equal(keys.length, 1);
  });
  await withSubmits([lost, lost, lost], async () => {
    await assert.rejects(submitVideoJob({}, 'key'), /may still make and charge/);
  });
});

/** Runs the real checks against `answers`, with a clock on which only the waits take time. */
const timeVideo = async (
  answers: Parameters<typeof withAnswers>[0],
  { startedAgo = 0, isKnownStart = true, isReopened = false, wait = 30_000 } = {}
) => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  let totalMs: number | undefined;
  try {
    await withAnswers(
      answers.map((answer) => () => {
        now += wait;
        return answer();
      }),
      async () => {
        const job = { id: 'job', status: 'pending' as const };
        const timer = createVideoTimer(
          isKnownStart ? now - startedAgo : undefined,
          isReopened ? job : undefined
        );
        const { url } = await finishVideoJob(job, 'user-key', undefined, timer.note);
        URL.revokeObjectURL(url);
        totalMs = timer.getTotalMs();
      }
    );
  } finally {
    Date.now = realNow;
  }
  return totalMs;
};

test('a video is timed up to its end, without the download, when its checks saw it end', async () => {
  const making = status('in_progress');
  const done = status('completed');
  assert.equal(await timeVideo([making, making, done, clip]), 90_000);
  // One failed check is no gap to speak of.
  assert.equal(await timeVideo([making, dropped, done, clip]), 90_000);
  // Still being made when the chat was opened again.
  assert.equal(
    await timeVideo([making, done, clip], { startedAgo: 600_000, isReopened: true }),
    660_000
  );
});

test('a video has no time when nobody saw it end or its start is not known', async () => {
  const making = status('in_progress');
  const done = status('completed');
  // Offline, or asleep, while it was being made.
  assert.equal(await timeVideo([making, dropped, dropped, dropped, done, clip]), undefined);
  assert.equal(await timeVideo([making, done, clip], { wait: 300_000 }), undefined);
  // Done before the chat was opened again.
  assert.equal(await timeVideo([done, clip], { startedAgo: 600_000, isReopened: true }), undefined);
  // Sent again under its earlier key.
  assert.equal(await timeVideo([making, done, clip], { isKnownStart: false }), undefined);

  const answeredAtOnce = createVideoTimer(1);
  answeredAtOnce.note({ id: 'job', status: 'completed' }, false);
  answeredAtOnce.note({ id: 'job', status: 'completed' }, true);
  assert.equal(answeredAtOnce.getTotalMs(), undefined);
});
