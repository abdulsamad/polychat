/**
 * How long a reply waits for an answer. It holds one of the few places for replies meanwhile, and
 * it must stay under REPLY_IDLE_TIMEOUT_MS, or the reply would end as one that stopped arriving.
 */
export const MORE_RUNS_WAIT_MS = 3 * 60_000;

export interface MoreRunsQuestion {
  threadId: string;
  answer: (areAllowed: boolean) => void;
}

/**
 * Waits for the person to allow more runs. No answer in time, or Stop, counts as a no. `show` gets
 * the function that answers, then nothing once the question is over.
 */
export const askForMoreRuns = (
  show: (answer?: MoreRunsQuestion['answer']) => void,
  { signal, waitMs = MORE_RUNS_WAIT_MS }: { signal?: AbortSignal; waitMs?: number } = {}
) =>
  new Promise<boolean>((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const answer = (areAllowed: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', refuse);
      show();
      resolve(areAllowed);
    };
    const refuse = () => answer(false);
    const timer = setTimeout(refuse, waitMs);
    signal?.addEventListener('abort', refuse, { once: true });
    show(answer);
  });
