import { toast } from 'sonner';

import { cn } from '@/utils';
import type { CompareColumnState } from '@/hooks/useCompareRun';
import { getAnswerOutcome, getRankableColumns } from '@/utils/compare-metrics';
import { Button } from '@/components/ui/button';

interface CompareRunVerdictsProps {
  winner?: string | null;
  /** The run is open to votes, whatever its answers are. */
  canJudge: boolean;
  isRunning: boolean;
  columns: readonly CompareColumnState[];
  isMediaPruned?: boolean;
  /** Says why a vote can't be cast, where a toast can't be read, such as under a dialog. */
  onBlocked?: (reason: string) => void;
  onVote: (choice: 'tie' | 'none') => void;
}

const getBlocker = (choice: 'tie' | 'none', rankable: number, isMediaGone: boolean) => {
  if (!rankable) {
    return isMediaGone
      ? 'The pictures or videos of this comparison are gone, so there is nothing to vote on.'
      : 'No answer here is complete, so there is nothing to vote on.';
  }
  return choice === 'tie' && rankable < 2
    ? 'A tie needs at least two complete answers.'
    : undefined;
};

/**
 * A segmented group keeps the run-level verdicts visually apart from the per-answer Best buttons;
 * the pressed segment lifts onto the background like a thumb.
 */
const CompareRunVerdicts = ({
  winner,
  canJudge,
  isRunning,
  columns,
  isMediaPruned,
  onBlocked = (reason) => toast(reason, { id: 'not-ranked' }),
  onVote,
}: CompareRunVerdictsProps) => {
  const rankable = getRankableColumns({ columns, isMediaPruned }).length;
  const isMediaGone = columns.some((column) => getAnswerOutcome(column) === 'complete');
  return (
    <div
      role="group"
      aria-label="Other votes"
      className={cn(
        'flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5 transition-opacity duration-200',
        (!canJudge || isRunning || !rankable) && 'opacity-60'
      )}>
      {(['tie', 'none'] as const).map((choice) => {
        const isPressed = winner === choice;
        const isDisabled = !canJudge || isRunning;
        const blocker = isDisabled ? undefined : getBlocker(choice, rankable, isMediaGone);
        return (
          <Button
            key={choice}
            type="button"
            size="sm"
            variant="ghost"
            className={cn(
              'h-8 rounded-full px-3.5 text-muted-foreground hover:bg-background/60 hover:text-foreground disabled:opacity-100',
              blocker && rankable > 0 && 'opacity-60',
              isPressed &&
                'bg-background text-foreground shadow-sm hover:bg-background dark:bg-accent dark:text-accent-foreground dark:hover:bg-accent'
            )}
            // Tie and none judge every complete answer, so they wait for the whole run.
            disabled={isDisabled}
            aria-disabled={blocker ? true : undefined}
            aria-description={blocker}
            title={blocker}
            aria-pressed={isPressed}
            aria-label={choice === 'tie' ? 'Vote tie' : 'Vote none of the answers'}
            onClick={() => (blocker ? onBlocked(blocker) : onVote(choice))}>
            {choice === 'tie' ? 'Tie' : 'None'}
          </Button>
        );
      })}
    </div>
  );
};

export default CompareRunVerdicts;
