import type { ChatJob, ThreadId } from '@/store';

let active: { threadId: ThreadId; controller: AbortController } | null = null;
const discardedSignals = new WeakSet<AbortSignal>();

export const registerActiveStream = (threadId: ThreadId, controller: AbortController) => {
  active = { threadId, controller };
};

export const clearActiveStream = (controller: AbortController) => {
  if (active?.controller === controller) active = null;
};

export const abortThreadStream = (threadId: ThreadId) => {
  if (active?.threadId === threadId) active.controller.abort();
};

/** Ends the chat's reply without it counting as stopped or failed: the chat's queue goes on. */
export const discardThreadStream = (threadId: ThreadId) => {
  if (active?.threadId !== threadId) return;
  discardedSignals.add(active.controller.signal);
  active.controller.abort();
};

export const abortAllStreams = () => {
  if (active) {
    discardedSignals.add(active.controller.signal);
    active.controller.abort();
  }
  active = null;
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
