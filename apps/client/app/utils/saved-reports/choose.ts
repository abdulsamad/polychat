import type { PythonRun } from 'utils';

import { CLEARED_NOTE } from '@/utils/python/results';

/** Python that ran, whether a model ran it or a person pressed Run. */
export type FinishedRun = Pick<PythonRun, 'code' | 'status' | 'output' | 'error' | 'charts'>;

/** Python never got to run it, so it changed nothing. */
const neverRan = ({ status, error = '' }: FinishedRun) =>
  status === 'unavailable' || /^(?:SyntaxError|IndentationError|TabError)\b/m.test(error);
/** Python was closed during it, and everything made until then went with it. */
const wasCleared = ({ status, error }: FinishedRun) =>
  status === 'stopped' || status === 'running' || Boolean(error?.trimEnd().endsWith(CLEARED_NOTE));

/**
 * The runs a report may need, in order: all that worked, and those that ended in an error before
 * one that worked. Python then says which of the failed ones can go (pick-steps.py).
 */
export const getCandidates = (runs: readonly FinishedRun[]) => {
  const last = runs.findLastIndex(({ status }) => status === 'done');
  const cleared = runs.slice(0, last + 1).findLastIndex(wasCleared);
  return runs
    .slice(0, last + 1)
    .filter((run, at) => run.status === 'done' || (at > cleared && !neverRan(run)));
};
