import { askInReply, REPLY_QUESTION_WAIT_MS } from '../reply-question';

export const MORE_RUNS_WAIT_MS = REPLY_QUESTION_WAIT_MS;

export interface MoreRunsQuestion {
  threadId: string;
  answer: (areAllowed: boolean) => void;
}

/** Waits for the person to allow more runs. No answer in time, or Stop, counts as a no. */
export const askForMoreRuns = (
  show: (answer?: MoreRunsQuestion['answer']) => void,
  options?: { signal?: AbortSignal; waitMs?: number }
) => askInReply(show, false, options);
