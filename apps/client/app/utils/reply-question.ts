/**
 * How long a reply waits for an answer. It holds one of the few places for replies meanwhile, and
 * it must stay under REPLY_IDLE_TIMEOUT_MS, or the reply would end as one that stopped arriving.
 */
export const REPLY_QUESTION_WAIT_MS = 3 * 60_000;

/**
 * Asks the person something in the middle of a reply. No answer in time, or Stop, gives `otherwise`.
 * `show` gets the function that answers, then nothing once the question is over.
 */
export const askInReply = <T>(
  show: (answer?: (value: T) => void) => void,
  otherwise: T,
  { signal, waitMs = REPLY_QUESTION_WAIT_MS }: { signal?: AbortSignal; waitMs?: number } = {}
) =>
  new Promise<T>((resolve) => {
    if (signal?.aborted) {
      resolve(otherwise);
      return;
    }
    const answer = (value: T) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', giveUp);
      show();
      resolve(value);
    };
    const giveUp = () => answer(otherwise);
    const timer = setTimeout(giveUp, waitMs);
    signal?.addEventListener('abort', giveUp, { once: true });
    show(answer);
  });
