import { VideoApiError, type MovieTake } from 'utils';

import { enqueuePersistence } from '@/store';
import { getGeneratedVideo } from './api-calls';
import { getProviderKey } from './byok-vault';
import {
  getActiveWorkspaceAccount,
  getMovieBlob,
  getMovieTakes,
  saveMovieBlob,
  saveMovieTakes,
} from './lforage';
import { downscaleImage, generateMovieImage, toReferenceAttachment } from './movie-openrouter';
import { finishVideoJob, isVideoJobActive } from './video-jobs';

/*
 * Movie Maker renders run here, outside any component, so they keep going while the user moves
 * around the app. Every state change is written to the story's takes document first; screens
 * re-read it when notified. The job id is saved as soon as OpenRouter accepts a video, so a reload
 * resumes polling instead of paying for another render.
 */

export interface MovieRenderReference {
  assetId: string;
  blobKey: string;
  name: string;
}

interface RenderJob {
  takeId: string;
  storyId: string;
  accountId: string;
  kind: 'video' | 'image' | 'resume';
  model: string;
  prompt: string;
  settings: MovieTake['settings'];
  references: MovieRenderReference[];
  jobId?: string;
  controller: AbortController;
}

const MAX_CONCURRENT_RENDERS = 2;
const queue: RenderJob[] = [];
const running = new Map<string, RenderJob>();
const listeners = new Set<(storyId: string) => void>();

class WorkspaceChangedError extends Error {}

export const subscribeMovieRuns = (listener: (storyId: string) => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const notify = (storyId: string) => listeners.forEach((listener) => listener(storyId));

/** 'queued' waits for a free slot; 'running' is submitting, polling or downloading. */
export const getRenderState = (takeId: string): 'queued' | 'running' | undefined =>
  running.has(takeId)
    ? 'running'
    : queue.some((job) => job.takeId === takeId)
      ? 'queued'
      : undefined;

const writeTake = (job: RenderJob, change: (take: MovieTake) => MovieTake, blob?: Blob) =>
  enqueuePersistence(async () => {
    if (getActiveWorkspaceAccount() !== job.accountId) throw new WorkspaceChangedError();
    const takes = await getMovieTakes(job.storyId);
    const current = takes.find(({ id }) => id === job.takeId);
    if (!current || current.deletedAt) return;
    let blobKey: string | undefined;
    if (blob) {
      blobKey = crypto.randomUUID();
      await saveMovieBlob(blobKey, blob);
    }
    const next = change(current);
    await saveMovieTakes(
      job.storyId,
      takes.map((take) =>
        take.id === job.takeId ? { ...next, ...(blobKey ? { mediaBlobKey: blobKey } : {}) } : take
      )
    );
  }).then(() => notify(job.storyId));

const loadReferences = async (job: RenderJob) =>
  Promise.all(
    job.references.map(async ({ assetId, blobKey, name }) => {
      const blob = await getMovieBlob(blobKey);
      if (!blob)
        throw new VideoApiError(`The reference image "${name}" is missing from this device.`);
      return toReferenceAttachment(blob, name, assetId);
    })
  );

const execute = async (job: RenderJob) => {
  const { signal } = job.controller;
  const guard = () => {
    if (getActiveWorkspaceAccount() !== job.accountId) job.controller.abort();
  };
  try {
    const apiKey = getProviderKey(job.accountId, 'openrouter') ?? '';
    if (!apiKey) throw new VideoApiError('Unlock or add your OpenRouter BYOK key in Settings.');

    if (job.kind === 'image') {
      const references = await loadReferences(job);
      const { blob, cost } = await generateMovieImage({
        apiKey,
        model: job.model,
        prompt: job.prompt,
        aspectRatio: job.settings.aspectRatio,
        references,
        seed: job.settings.seed,
        signal,
      });
      const thumbnail = await downscaleImage(blob, 480, 0.78).catch(() => undefined);
      await writeTake(
        job,
        (take) => ({
          ...take,
          status: 'ready',
          completedAt: Date.now(),
          ...(thumbnail ? { thumbnail } : {}),
          ...(cost !== undefined ? { actualCost: cost } : {}),
          error: undefined,
        }),
        blob
      );
      return;
    }

    const onProgress = (job_: { id: string }) => {
      guard();
      if (!job.jobId) {
        job.jobId = job_.id;
        void writeTake(job, (take) => ({ ...take, jobId: job_.id, status: 'generating' })).catch(
          () => undefined
        );
      }
    };
    let result: { url: string; thumbnail?: string; jobId?: string; cost?: number };
    if (job.kind === 'resume' && job.jobId) {
      result = await finishVideoJob(
        { id: job.jobId, status: 'pending' },
        apiKey,
        signal,
        onProgress
      );
    } else {
      const references = await loadReferences(job);
      const response = await getGeneratedVideo({
        prompt: job.prompt,
        model: job.model,
        provider: 'openrouter',
        apiKey,
        modelConfig: {
          duration: job.settings.durationSec,
          resolution: job.settings.resolution,
          aspectRatio: job.settings.aspectRatio,
          generateAudio: job.settings.generateAudio,
          ...(job.settings.seed !== undefined ? { seed: job.settings.seed } : {}),
        },
        inputReferences: references,
        signal,
        onJob: onProgress,
      });
      if (!('url' in response)) throw new VideoApiError(response.err, response.status);
      result = response;
    }
    const blob = await (await fetch(result.url)).blob();
    URL.revokeObjectURL(result.url);
    await writeTake(
      job,
      (take) => ({
        ...take,
        status: 'ready',
        completedAt: Date.now(),
        ...(result.jobId ? { jobId: result.jobId } : {}),
        ...(result.thumbnail ? { thumbnail: result.thumbnail } : {}),
        ...(typeof result.cost === 'number' ? { actualCost: result.cost } : {}),
        error: undefined,
      }),
      blob
    );
  } catch (error) {
    if (error instanceof WorkspaceChangedError || getActiveWorkspaceAccount() !== job.accountId)
      return;
    const message = error instanceof Error && error.message ? error.message : 'The render failed.';
    const terminal = !(error instanceof VideoApiError) || error.terminal || !job.jobId;
    await writeTake(job, (take) => {
      if (signal.aborted)
        return {
          ...take,
          status: 'cancelled',
          error: job.jobId
            ? 'Stopped checking. OpenRouter may still finish and bill this render.'
            : 'Stopped before OpenRouter accepted the render.',
        };
      // A job that OpenRouter accepted can still be checked later, so it stays resumable.
      return terminal
        ? { ...take, status: 'failed', error: message }
        : { ...take, status: 'generating', error: message };
    }).catch(() => undefined);
  }
};

const pump = () => {
  while (running.size < MAX_CONCURRENT_RENDERS && queue.length) {
    const job = queue.shift()!;
    running.set(job.takeId, job);
    notify(job.storyId);
    void execute(job).finally(() => {
      running.delete(job.takeId);
      notify(job.storyId);
      pump();
    });
  }
};

const enqueue = (job: Omit<RenderJob, 'controller'>) => {
  if (getRenderState(job.takeId)) return;
  queue.push({ ...job, controller: new AbortController() });
  notify(job.storyId);
  pump();
};

/** Starts a saved take. The take must already be stored with status "submitting". */
export const startMovieRender = (
  take: MovieTake,
  {
    storyId,
    accountId,
    references,
  }: { storyId: string; accountId: string; references: MovieRenderReference[] }
) =>
  enqueue({
    takeId: take.id,
    storyId,
    accountId,
    kind: take.tier === 'preview' ? 'image' : 'video',
    model: take.model,
    prompt: take.assembledPrompt,
    settings: take.settings,
    references,
  });

/** Stops a queued or running render. A job OpenRouter already accepted may still be billed. */
export const cancelMovieRender = (takeId: string) => {
  const index = queue.findIndex((job) => job.takeId === takeId);
  if (index !== -1) {
    const [job] = queue.splice(index, 1);
    void writeTake(job, (take) => ({
      ...take,
      status: 'cancelled',
      error: 'Removed from the queue before it started.',
    }))
      .catch(() => undefined)
      .finally(() => notify(job.storyId));
    return;
  }
  running.get(takeId)?.controller.abort();
};

/**
 * Picks up takes left behind by a reload: accepted video jobs resume polling, which costs nothing.
 * Takes that never got a job id cannot be recovered and are marked failed.
 */
export const resumeMovieTakes = (
  takes: readonly MovieTake[],
  { storyId, accountId }: { storyId: string; accountId: string }
) => {
  for (const take of takes) {
    if (take.deletedAt || getRenderState(take.id)) continue;
    const isStuck = take.status === 'submitting' || take.status === 'generating';
    if (!isStuck) continue;
    if (take.tier !== 'preview' && take.status === 'generating' && take.jobId) {
      if (isVideoJobActive(take.jobId) || take.error) continue;
      enqueue({
        takeId: take.id,
        storyId,
        accountId,
        kind: 'resume',
        model: take.model,
        prompt: take.assembledPrompt,
        settings: take.settings,
        references: [],
        jobId: take.jobId,
      });
      continue;
    }
    void writeTake({ takeId: take.id, storyId, accountId } as RenderJob, (current) => ({
      ...current,
      status: 'failed',
      error:
        'The page closed before OpenRouter confirmed this render. Check your OpenRouter activity before rendering again.',
    })).catch(() => undefined);
  }
};

/** Checks an accepted job again on request, for example after a timeout. */
export const checkMovieTakeAgain = (
  take: MovieTake,
  { storyId, accountId }: { storyId: string; accountId: string }
) => {
  if (!take.jobId || take.tier === 'preview' || isVideoJobActive(take.jobId)) return;
  enqueue({
    takeId: take.id,
    storyId,
    accountId,
    kind: 'resume',
    model: take.model,
    prompt: take.assembledPrompt,
    settings: take.settings,
    references: [],
    jobId: take.jobId,
  });
};
