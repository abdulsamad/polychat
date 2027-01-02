import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  ScissorsIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  UnplugIcon,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/utils';
import { outcomeLabels, type AnswerOutcome } from '@/utils/compare-metrics';

const AMBER = 'text-amber-700 dark:text-amber-400';

const outcomeLooks: Record<AnswerOutcome, { Icon: LucideIcon; tone: string }> = {
  complete: { Icon: CircleCheckIcon, tone: 'text-muted-foreground' },
  'cut-off': { Icon: ScissorsIcon, tone: AMBER },
  filtered: { Icon: ShieldAlertIcon, tone: AMBER },
  'ended-early': { Icon: UnplugIcon, tone: AMBER },
  stopped: { Icon: CircleSlashIcon, tone: 'text-muted-foreground' },
  failed: { Icon: CircleAlertIcon, tone: 'text-destructive' },
  empty: { Icon: CircleDashedIcon, tone: AMBER },
  'no-python': { Icon: TriangleAlertIcon, tone: AMBER },
};

interface OutcomeMarkProps {
  outcome: AnswerOutcome;
  /** In place of the word. */
  label?: string;
  className?: string;
  iconClassName?: string;
  /** For the word, such as `sr-only` where the icon has to do. */
  labelClassName?: string;
}

/** How an answer ended, as an icon and a word, so that it never rests on color alone. */
const OutcomeMark = ({
  outcome,
  label = outcomeLabels[outcome],
  className,
  iconClassName,
  labelClassName,
}: OutcomeMarkProps) => {
  const { Icon, tone } = outcomeLooks[outcome];
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1', tone, className)} title={label}>
      <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', iconClassName)} />
      <span className={cn('whitespace-nowrap', labelClassName)}>{label}</span>
    </span>
  );
};

export default OutcomeMark;
