/**
 * Reads a reply stream so that Stop, or a provider that goes quiet, always ends the wait. A
 * stream's own response to an abort can't be relied on: one that never answers again held the
 * reply open with Stop doing nothing until the page reloaded. So each read is raced against the
 * request's abort signal and an idle limit.
 */

/** Longer than any quiet spell a working reply has (a slow image tool, a long silent think). */
export const REPLY_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export const REPLY_IDLE_MESSAGE = 'The reply stopped arriving. Try again.';

/** The next part, or why there is none: the reply was stopped, or nothing came for too long. */
export type ReplyRead<T> = ReadableStreamReadResult<T> | { stopped: 'aborted' | 'idle' };

export const readReplyPart = <T>(
  reader: ReadableStreamDefaultReader<T>,
  { signal, idleMs = REPLY_IDLE_TIMEOUT_MS }: { signal?: AbortSignal; idleMs?: number } = {}
): Promise<ReplyRead<T>> => {
  if (signal?.aborted) return Promise.resolve({ stopped: 'aborted' });

  return new Promise((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      settle();
      resolve({ stopped: 'aborted' });
    };
    const timer = setTimeout(() => {
      settle();
      resolve({ stopped: 'idle' });
    }, idleMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    // A read still pending after a stop or the idle limit ends when the caller cancels the reader.
    reader.read().then(
      (result) => {
        settle();
        resolve(result);
      },
      (error: unknown) => {
        settle();
        reject(error);
      }
    );
  });
};
