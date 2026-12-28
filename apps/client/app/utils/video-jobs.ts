import {
  fetchVideoApi,
  openRouterSession,
  parseVideoJob,
  resolveVideoApiUrl,
  VideoApiError,
  type VideoJob,
} from 'utils';

const activeJobs = new Set<string>();
export const isVideoJobActive = (id: string) => activeJobs.has(id);

const waitForPoll = (milliseconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      reject(new DOMException('Stopped checking video generation.', 'AbortError'));
    };
    const timeout = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', abort, { once: true });
  });

/** A dropped connection, a slow answer or a busy service: worth asking again, unlike a refusal. */
const isPassingFailure = (error: unknown) =>
  error instanceof VideoApiError
    ? error.status === 429 || (error.status ?? 0) >= 500
    : error instanceof TypeError ||
      (error instanceof DOMException && error.name === 'TimeoutError');

const SUBMIT_ATTEMPTS = 3;
/** How long the provider may still be taking a request it has. */
const SUBMIT_IN_PROGRESS_MS = 15 * 60 * 1000;
export const VIDEO_REQUEST_LOST =
  'The connection to the provider was lost. It may still make and charge for this video.';

const toHash = async (text: string) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * Asks for a video. A connection lost after sending doesn't say whether the provider took it, so
 * it is sent again under the same key, which returns that video's job instead of billing another.
 * The same `requestKey` does so for a day, for as long as the request itself is the same.
 */
export const submitVideoJob = async (
  request: object,
  apiKey: string,
  signal?: AbortSignal,
  requestKey: string = crypto.randomUUID(),
  sessionId?: string
) => {
  const body = JSON.stringify(request);
  const init = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...openRouterSession(sessionId),
      // One key is refused for two different requests.
      'Idempotency-Key': `${requestKey}-${await toHash(body)}`,
    },
    body,
    signal,
  };
  const startedAt = Date.now();
  let failures = 0;
  let mayBeTaken = false;
  for (;;) {
    let isBeingTaken = false;
    try {
      return parseVideoJob(await (await fetchVideoApi('/api/v1/videos', apiKey, init)).json());
    } catch (error) {
      signal?.throwIfAborted();
      const status = error instanceof VideoApiError ? error.status : undefined;
      isBeingTaken = status === 409;
      if (!isPassingFailure(error) && !isBeingTaken) throw error;
      mayBeTaken ||= status !== 429;
      const givesUp = isBeingTaken
        ? Date.now() - startedAt > SUBMIT_IN_PROGRESS_MS
        : ++failures >= SUBMIT_ATTEMPTS;
      // Without a status: whether there is a video isn't known.
      if (givesUp) throw mayBeTaken ? new VideoApiError(VIDEO_REQUEST_LOST) : error;
    }
    await waitForPoll(isBeingTaken ? 5000 : failures * 2000, signal);
  }
};

const DOWNLOAD_ATTEMPTS = 4;

const downloadVideo = async (url: string, apiKey: string, signal?: AbortSignal) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetchVideoApi(url, apiKey, { signal });
      return { blob: await response.blob(), url: response.url || url };
    } catch (error) {
      signal?.throwIfAborted();
      if (!isPassingFailure(error)) throw error;
      if (attempt >= DOWNLOAD_ATTEMPTS)
        throw new VideoApiError(
          "Your video is ready, but it couldn't be downloaded. Checking it again is free."
        );
    }
    await waitForPoll(attempt * 2000, signal);
  }
};

/** The clip's first picture and its shape, so its player can be laid out before it loads. */
const createVideoThumbnail = async (blob: Blob) => {
  const video = document.createElement('video');
  const objectUrl = URL.createObjectURL(blob);
  video.preload = 'metadata';
  video.muted = true;
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Video thumbnail timed out.')), 5000);
      video.onloadeddata = () => {
        clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Video thumbnail could not be created'));
      };
    });
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 360;
    const scale = Math.min(1, 640 / width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { thumbnail: canvas.toDataURL('image/jpeg', 0.78), width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.removeAttribute('src');
    video.load();
  }
};

/** Checks are at most 30 seconds apart, so this allows for one that failed. */
const SEEN_ENDING_MS = 90_000;

/**
 * Times a video, for as long as its checks saw it end. One that was done before they asked, or
 * while the device slept or was offline, finished at a time nobody knows, and so did one without a
 * known start. `initialJob` is one put together here, not the provider's answer.
 */
export const createVideoTimer = (startedAt?: number, initialJob?: VideoJob) => {
  let lastJob = initialJob;
  let seenMakingAt: number | undefined;
  let totalMs: number | undefined;
  return {
    note: (job: VideoJob, isDone: boolean) => {
      const now = Date.now();
      if (isDone) {
        if (startedAt && seenMakingAt !== undefined && now - seenMakingAt <= SEEN_ENDING_MS) {
          totalMs = Math.max(0, now - startedAt);
        }
      } else if (job !== lastJob && job.status !== 'completed') {
        // A check that failed passes the same job again, which says nothing new.
        lastJob = job;
        seenMakingAt = now;
      }
    },
    getTotalMs: () => totalMs,
  };
};

export const finishVideoJob = async (
  initialJob: VideoJob,
  apiKey: string,
  signal?: AbortSignal,
  onProgress?: (job: VideoJob, downloading: boolean) => void
) => {
  if (!apiKey.trim()) throw new VideoApiError('Unlock or add your OpenRouter key in Settings.');
  if (activeJobs.has(initialJob.id))
    throw new VideoApiError('This video is already being checked.');
  activeJobs.add(initialJob.id);
  try {
    let job = initialJob;
    const deadline = Date.now() + 15 * 60 * 1000;
    // Resolved first: an unsafe address must fail here, not be asked again until the deadline.
    const pollingUrl = resolveVideoApiUrl(
      job.polling_url || `/api/v1/videos/${encodeURIComponent(job.id)}`
    );
    let interval = 3000;
    while (job.status !== 'completed') {
      signal?.throwIfAborted();
      if (['failed', 'cancelled', 'expired'].includes(job.status)) {
        const message = typeof job.error === 'string' ? job.error : job.error?.message;
        throw new VideoApiError(message || `Video generation ${job.status}.`, undefined, true);
      }
      onProgress?.(job, false);
      if (Date.now() >= deadline) {
        throw new VideoApiError('The video is taking longer than expected. Check it again later.');
      }
      await waitForPoll(interval, signal);
      try {
        const response = await fetchVideoApi(pollingUrl, apiKey, { signal });
        const nextJob = parseVideoJob(await response.json());
        if (nextJob.id !== initialJob.id)
          throw new VideoApiError('The video service returned a different job.');
        job = nextJob;
      } catch (error) {
        signal?.throwIfAborted();
        if (!isPassingFailure(error)) throw error;
      }
      interval = Math.min(30000, interval * 1.5);
    }
    onProgress?.(job, true);
    const { blob, url: sourceUrl } = await downloadVideo(
      resolveVideoApiUrl(
        job.unsigned_urls?.[0] || `/api/v1/videos/${encodeURIComponent(job.id)}/content?index=0`
      ),
      apiKey,
      signal
    );
    if (!blob.type.startsWith('video/') || !blob.size)
      throw new VideoApiError('The video service returned invalid video content.');
    const preview = await createVideoThumbnail(blob).catch(() => undefined);
    signal?.throwIfAborted();
    return {
      ...preview,
      url: URL.createObjectURL(blob),
      sourceUrl,
      jobId: job.id,
      mediaType: blob.type,
      size: blob.size,
      status: 'ready' as const,
      ...(typeof job.usage?.cost === 'number' && Number.isFinite(job.usage.cost)
        ? { cost: job.usage.cost }
        : {}),
    };
  } finally {
    activeJobs.delete(initialJob.id);
  }
};
