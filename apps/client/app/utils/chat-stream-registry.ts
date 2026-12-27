import type { ChatJob, ThreadId } from '@/store';

/**
 * Starts each prompt once, however often it is given the active ones: they change whenever any
 * chat's reply starts or ends, and sending one again would be billed again.
 */
export const createJobStarter = () => {
  const started = new WeakSet<ChatJob>();
  return (jobs: readonly ChatJob[], start: (job: ChatJob) => void) =>
    jobs.forEach((job) => {
      if (started.has(job)) return;
      started.add(job);
      start(job);
    });
};

/** By chat: each has one reply at a time. */
const active = new Map<ThreadId, AbortController>();
const discardedSignals = new WeakSet<AbortSignal>();

export const registerActiveStream = (threadId: ThreadId, controller: AbortController) => {
  active.set(threadId, controller);
};

export const clearActiveStream = (threadId: ThreadId, controller: AbortController) => {
  // The chat may have a newer reply by now.
  if (active.get(threadId) === controller) active.delete(threadId);
};

export const abortThreadStream = (threadId: ThreadId) => active.get(threadId)?.abort();

/** Ends the chat's reply without it counting as stopped or failed: the chat's queue goes on. */
export const discardThreadStream = (threadId: ThreadId) => {
  const controller = active.get(threadId);
  if (!controller) return;
  discardedSignals.add(controller.signal);
  controller.abort();
};

export const abortAllStreams = () => {
  [...active.keys()].forEach(discardThreadStream);
  active.clear();
};

export const isDiscardedStream = (signal?: AbortSignal) =>
  Boolean(signal && discardedSignals.has(signal));

/**
 * How a request stopped before it was sent ends: nothing was charged and no answer will come, so a
 * video's placeholder goes. The prompt keeps its key, by which an earlier try may have a video.
 */
export const endUnsentRequest = (
  { threadId, assistantMessageId, videoKey }: ChatJob,
  signal: AbortSignal | undefined,
  removeMessage: (message: { threadId: ThreadId; id: string }) => void
) => {
  if (!isDiscardedStream(signal)) removeMessage({ threadId, id: assistantMessageId });
  return { status: 'cancelled' as const, videoKey };
};
