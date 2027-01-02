import { TrophyIcon } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/utils';
import { Button } from '@/components/ui/button';

interface CompareVoteButtonProps {
  /** The display label, so a blind run's accessible name never leaks the model. */
  label: string;
  isWinner: boolean;
  disabled: boolean;
  /** Why this answer can't win. The button then stays pressable, to say so. */
  blocker?: string;
  /** Says why, where a toast can't be read, such as under a dialog. */
  onBlocked?: (reason: string) => void;
  onVote: () => void;
}

/** Votes one result as the best in the run. */
const CompareVoteButton = ({
  label,
  isWinner,
  disabled,
  blocker,
  onBlocked = (reason) => toast(reason, { id: 'not-ranked' }),
  onVote,
}: CompareVoteButtonProps) => (
  <Button
    type="button"
    size="sm"
    variant={isWinner ? 'default' : 'outline'}
    className={cn(
      'h-9 shrink-0 rounded-full px-3.5 @max-[17.5rem]:px-3',
      blocker && 'opacity-50 active:scale-100'
    )}
    disabled={disabled && !blocker}
    aria-disabled={blocker ? true : undefined}
    aria-description={blocker}
    title={blocker}
    aria-pressed={isWinner}
    aria-label={`Vote ${label} as the best answer`}
    onClick={blocker ? () => onBlocked(blocker) : onVote}>
    <TrophyIcon className={cn('size-3.5', isWinner && 'fill-current')} />
    <span>Best{isWinner && <span className="@max-[17.5rem]:sr-only"> answer</span>}</span>
  </Button>
);

export default CompareVoteButton;
