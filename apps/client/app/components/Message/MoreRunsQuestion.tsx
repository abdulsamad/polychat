import { useId } from 'react';
import { useAtomValue } from 'jotai';

import { Button } from '@/components/ui/button';
import { moreRunsQuestionsAtom, threadAtom } from '@/store';
import { MORE_RUNS_WAIT_MS } from '@/utils/python/more-runs';

/** Asked in the reply itself, which goes on from where it is with all it has read so far. */
const MoreRunsQuestion = ({ runs, more }: { runs: number; more: number }) => {
  const openThreadId = useAtomValue(threadAtom)?.id;
  const answer = useAtomValue(moreRunsQuestionsAtom).find(
    ({ threadId }) => threadId === openThreadId
  )?.answer;
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex w-full max-w-[48rem] min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card p-3 text-sm text-foreground">
      <div role="status" className="flex min-w-0 flex-col gap-1">
        <p id={titleId} className="font-medium">
          Python has run {runs} times and isn&apos;t finished
        </p>
        <p className="text-xs text-muted-foreground">
          Allow up to {more} more runs? Each one sends the model another request, which can add to
          the cost. Without an answer in {MORE_RUNS_WAIT_MS / 60_000} minutes, the reply finishes
          with what it has.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          className="h-9 pointer-coarse:h-11"
          disabled={!answer}
          onClick={() => answer?.(true)}>
          Continue
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 pointer-coarse:h-11"
          disabled={!answer}
          onClick={() => answer?.(false)}>
          Finish now
        </Button>
      </div>
    </section>
  );
};

export default MoreRunsQuestion;
