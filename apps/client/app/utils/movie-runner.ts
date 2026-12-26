import { VideoApiError, type MovieAsset, type MovieReferenceRole, type MovieTake } from 'utils';

import { getGeneratedVideo } from './api-calls';
import { getProviderKey } from './byok-vault';
import {
  getActiveWorkspaceAccount,
  getMovieBlob,
  getMovieTakes,
  getMovieWorld,
  saveMovieBlob,
  saveMovieTakes,
  saveMovieWorld,
} from './storage';
import { analyzeTakeMedia } from './movie-analysis';
import { downscaleImage, generateMovieImage, toReferenceAttachment } from './movie-openrouter';
import { enqueueMovieWrite } from './movie-writes';
import { finishVideoJob, isVideoJobActive } from './video-jobs';

/*
 * Movie Maker renders run here, outside any component, so they keep going while the user moves
 * around the app. Every state change is written to the story's takes document first; screens
 * re-read it when notified. The job id is saved as soon as OpenRouter accepts a video, so a reload
 * resumes polling instead of paying for another render. Finished videos are then analyzed on the
 * device: frames for continuity, a contact sheet and the free checks.
 */

export interface MovieRenderReference {
  assetId: string;
  blobKey: string;
  name: string;
  role: MovieReferenceRole;
}

/** Where a take lives. */
export interface MovieRenderScope {
  storyId: string;
  universeId: string;
  accountId: string;
}

interface RenderJob extends MovieRenderScope {
  takeId: string;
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

const writeTake = (
  scope: MovieRenderScope & { takeId: string },
  change: (take: MovieTake) => MovieTake,
  blob?: Blob
) =>
  enqueueMovieWrite(async () => {
    if (getActiveWorkspaceAccount() !== scope.accountId) throw new WorkspaceChangedError();
    const takes = await getMovieTakes(scope.storyId);
    const current = takes.find(({ id }) => id === scope.takeId);
    if (!current || current.deletedAt) return;
    let blobKey: string | undefined;
    if (blob) {
      blobKey = crypto.randomUUID();
      await saveMovieBlob(blobKey, blob);
    }
    const next = change(current);
    await saveMovieTakes(
      scope.storyId,
      takes.map((take) =>
        take.id === scope.takeId ? { ...next, ...(blobKey ? { mediaBlobKey: blobKey } : {}) } : take
      )
    );
  }).then(() => notify(scope.storyId));

const loadReferences = async (references: readonly MovieRenderReference[]) =>
  Promise.all(
    references.map(async ({ assetId, blobKey, name }) => {
      const blob = await getMovieBlob(blobKey);
      if (!blob)
        throw new VideoApiError(`The reference image "${name}" is missing from this device.`);
      return toReferenceAttachment(blob, name, assetId);
    })
  );

/* Analysis: one take at a time, so phones are never asked to decode two videos at once. */

const analysisQueue: Array<MovieRenderScope & { takeId: string }> = [];
let analyzing = false;

const analyze = async (scope: MovieRenderScope & { takeId: string }) => {
  const take = (await getMovieTakes(scope.storyId)).find(({ id }) => id === scope.takeId);
  if (!take?.mediaBlobKey || take.deletedAt || take.tier === 'preview' || take.checks?.technical)
    return;
  const blob = await getMovieBlob(take.mediaBlobKey);
  if (!blob) return;
  const analysis = await analyzeTakeMedia(blob, take.settings);
  await enqueueMovieWrite(async () => {
    if (getActiveWorkspaceAccount() !== scope.accountId) throw new WorkspaceChangedError();
    const takes = await getMovieTakes(scope.storyId);
    const current = takes.find(({ id }) => id === scope.takeId);
    if (!current || current.deletedAt) return;
    const now = Date.now();
    const frame = (position: 'first' | 'last', blobKey: string): MovieAsset => {
      const id = crypto.randomUUID();
      return {
        id,
        universeId: scope.universeId,
        lineageId: id,
        version: 1,
        kind: 'image',
        origin: 'frame',
        name: `${position === 'first' ? 'First' : 'Last'} frame of a ${current.tier} take`,
        description: '',
        tags: ['frame', position],
        blobKey,
        mediaType: 'image/jpeg',
        width: analysis.frameSize.width,
        height: analysis.frameSize.height,
        createdAt: now,
      };
    };
    const [firstKey, lastKey, sheetKey] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];
    await saveMovieBlob(firstKey, analysis.firstFrame);
    await saveMovieBlob(lastKey, analysis.lastFrame);
    await saveMovieBlob(sheetKey, analysis.contactSheet);
    const first = frame('first', firstKey);
    const last = frame('last', lastKey);
    const world = await getMovieWorld(scope.universeId);
    await saveMovieWorld(scope.universeId, { ...world, assets: [...world.assets, first, last] });
    await saveMovieTakes(
      scope.storyId,
      takes.map((entry) =>
        entry.id === scope.takeId
          ? {
              ...entry,
              firstFrameAssetId: first.id,
              lastFrameAssetId: last.id,
              contactSheetBlobKey: sheetKey,
              checks: { ...entry.checks, ...analysis.checks },
            }
          : entry
      )
    );
  });
  notify(scope.storyId);
};

const pumpAnalysis = async () => {
  if (analyzing) return;
  analyzing = true;
  try {
    while (analysisQueue.length) {
      const next = analysisQueue.shift()!;
      await analyze(next).catch((error) => {
        if (!(error instanceof WorkspaceChangedError))
          console.warn('A take could not be analyzed', error);
      });
    }
  } finally {
    analyzing = false;
  }
};

const queueAnalysis = (scope: MovieRenderScope & { takeId: string }) => {
  if (!scope.universeId || !scope.storyId) return;
  if (analysisQueue.some(({ takeId }) => takeId === scope.takeId)) return;
  analysisQueue.push(scope);
  void pumpAnalysis();
};

/** Analyzes finished video takes that have no frames or checks yet, such as older takes. */
export const analyzeMissingTakes = (takes: readonly MovieTake[], scope: MovieRenderScope) => {
  for (const take of takes)
    if (
      take.status === 'ready' &&
      take.tier !== 'preview' &&
      take.mediaBlobKey &&
      !take.deletedAt &&
      !take.checks?.technical
    )
      queueAnalysis({ ...scope, takeId: take.id });
};

const execute = async (job: RenderJob) => {
  const { signal } = job.controller;
  const guard = () => {
    if (getActiveWorkspaceAccount() !== job.accountId) job.controller.abort();
  };
  // Set once the request leaves the device: stopping after that may still be billed.
  let sent = false;
  const markSent = () => {
    sent = true;
    void writeTake(job, (take) => ({ ...take, sentAt: Date.now() })).catch(() => undefined);
  };
  try {
    const apiKey = getProviderKey(job.accountId, 'openrouter') ?? '';
    if (!apiKey) throw new VideoApiError('Unlock or add your OpenRouter BYOK key in Settings.');
    // A take deleted while it waited, with its story or universe, is never sent.
    if (job.kind !== 'resume') {
      const stored = (await getMovieTakes(job.storyId)).find(({ id }) => id === job.takeId);
      if (!stored || stored.deletedAt) return;
    }

    if (job.kind === 'image') {
      const references = await loadReferences(job.references);
      signal.throwIfAborted();
      markSent();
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
      // An exact first frame goes in `frame_images`; everything else is a reference image.
      const frames = job.references.filter(({ role }) => role === 'first-frame');
      const [references, frameAttachments] = await Promise.all([
        loadReferences(job.references.filter(({ role }) => role !== 'first-frame')),
        loadReferences(frames),
      ]);
      signal.throwIfAborted();
      markSent();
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
        frameImages: frameAttachments.map(({ dataUrl }) => ({
          frameType: 'first_frame' as const,
          dataUrl,
        })),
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
    queueAnalysis(job);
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
            : sent
              ? 'Stopped after the request was sent. OpenRouter may still bill this render.'
              : 'Stopped before the request was sent.',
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

const resumeJob = (take: MovieTake, scope: MovieRenderScope) =>
  enqueue({
    ...scope,
    takeId: take.id,
    kind: 'resume',
    model: take.model,
    prompt: take.assembledPrompt,
    settings: take.settings,
    references: [],
    jobId: take.jobId,
  });

/** Starts a saved take. The take must already be stored with status "submitting". */
export const startMovieRender = (
  take: MovieTake,
  { references, ...scope }: MovieRenderScope & { references: MovieRenderReference[] }
) =>
  enqueue({
    ...scope,
    takeId: take.id,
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
 * Stops every queued or running render of a story, a universe, or all of them, before they are
 * deleted. Queued renders are dropped without being sent; running ones are aborted.
 */
export const cancelMovieRenders = (scope: { storyId?: string; universeId?: string } = {}) => {
  const matches = (job: RenderJob) =>
    (!scope.storyId || job.storyId === scope.storyId) &&
    (!scope.universeId || job.universeId === scope.universeId);
  for (const job of queue.filter(matches)) cancelMovieRender(job.takeId);
  for (const job of running.values()) if (matches(job)) job.controller.abort();
};

/**
 * Picks up takes left behind by a reload: accepted video jobs resume polling, which costs nothing.
 * Takes that never got a job id cannot be recovered and are marked failed.
 */
export const resumeMovieTakes = (takes: readonly MovieTake[], scope: MovieRenderScope) => {
  for (const take of takes) {
    if (take.deletedAt || getRenderState(take.id)) continue;
    const isStuck = take.status === 'submitting' || take.status === 'generating';
    if (!isStuck) continue;
    if (take.tier !== 'preview' && take.status === 'generating' && take.jobId) {
      if (isVideoJobActive(take.jobId) || take.error) continue;
      resumeJob(take, scope);
      continue;
    }
    void writeTake({ ...scope, takeId: take.id }, (current) => ({
      ...current,
      status: 'failed',
      error:
        'The page closed before OpenRouter confirmed this render. Check your OpenRouter activity before rendering again.',
    })).catch(() => undefined);
  }
  analyzeMissingTakes(takes, scope);
};

/** Checks an accepted job again on request, for example after a timeout. */
export const checkMovieTakeAgain = (take: MovieTake, scope: MovieRenderScope) => {
  if (!take.jobId || take.tier === 'preview' || isVideoJobActive(take.jobId)) return;
  resumeJob(take, scope);
};
