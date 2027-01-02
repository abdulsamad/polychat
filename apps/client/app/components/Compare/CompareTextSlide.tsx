import { memo } from 'react';
import { AlertCircleIcon } from 'lucide-react';

import { cn } from '@/utils';
import {
  AnswerActions,
  AnswerBody,
  AnswerMetrics,
  AnswerNotes,
  AnswerSkeleton,
  AnswerStatus,
  AnswerStopButton,
  describeVariant,
  getDisplayLabel,
  type CompareAnswerProps,
} from '@/components/Compare/CompareAnswer';
import ViewerIdentity from '@/components/Compare/ViewerIdentity';

interface CompareTextSlideProps extends CompareAnswerProps {
  index: number;
  /** Side by side, where each answer has its own name above it. */
  isGrid: boolean;
  /** Drawn: it is or was near the screen. */
  isOpened: boolean;
  isVisible: boolean;
  /** Why the last press on this answer was refused. */
  refusal?: string;
  /** Why its last retry changed nothing. */
  retryProblem?: string;
  onBlocked: (columnId: string, reason: string) => void;
  /** Focus or a press landed in this answer. Side by side only. */
  onActive?: (index: number) => void;
}

/** Text stays at a width that reads well, while tables and code may be wider. */
const READING_WIDTH =
  '[&>*]:mx-auto [&>*]:w-full [&>*:not(.message)]:max-w-[38rem] [&>.message]:max-w-[56rem] [&_.message>*]:mx-auto [&_.message>*]:max-w-[38rem] [&_.message>:is(div,figure,section)]:max-w-none';
/** At its end, a wide table would otherwise hand the swipe on, and the next answer would come. */
const KEEPS_SWIPES =
  '[&_.overflow-auto]:overscroll-x-contain [&_.overflow-x-auto]:overscroll-x-contain';

/** One text answer in the full screen view. */
const CompareTextSlide = ({
  index,
  isGrid,
  isOpened,
  isVisible,
  refusal,
  retryProblem,
  onBlocked,
  onActive,
  ...answer
}: CompareTextSlideProps) => {
  const { column, blindLetter, isIdentityHidden, isUnvotable, isWinner } = answer;
  const label = getDisplayLabel(answer);

  return (
    <section
      data-slide={index}
      data-column={column.id}
      data-answer
      aria-label={label}
      aria-busy={column.status === 'waiting' || column.status === 'streaming'}
      onFocusCapture={() => onActive?.(index)}
      className={cn(
        'flex min-h-0 flex-col',
        isGrid
          ? 'min-w-[clamp(34rem,calc(50%-var(--answer-inset)),48rem)] flex-1 overflow-hidden rounded-2xl border bg-card/80 shadow-sm'
          : 'w-full min-w-0 shrink-0 snap-start snap-always',
        isGrid && isWinner && 'border-primary/70 shadow-[0_0_0_1px_hsl(var(--primary)/0.45)]'
      )}>
      {isGrid && (
        <div className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border/70 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <ViewerIdentity
              column={column}
              label={label}
              isBlind={Boolean(blindLetter)}
              isHidden={isIdentityHidden}
              isUnvotable={isUnvotable}
              isWinner={isWinner}
              variant={describeVariant(column)}
            />
          </div>
          <AnswerStatus column={column} isIdentityHidden={isIdentityHidden} isMedia={false} />
          <AnswerStopButton column={column} label={label} onStop={answer.onStop} />
        </div>
      )}
      <div
        // The name is what code blocks look for to scroll the answer they are in.
        data-slot="scroll-area-viewport"
        data-answer-scroller
        role="group"
        aria-label={`${label} answer`}
        tabIndex={0}
        className={cn(
          // Positioned, or what is absolute in an answer would make the whole row scroll down.
          'relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto [overflow-anchor:none] focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset',
          KEEPS_SWIPES
        )}>
        <div
          className={cn(
            'flex min-w-0 flex-col gap-3 px-2 py-3 lg:gap-4 lg:py-5',
            // Clears the buttons for the previous and next answer.
            !isGrid && 'md:px-16',
            READING_WIDTH
          )}>
          {isOpened ? (
            <>
              <AnswerBody {...answer} isHeld={!isVisible} />
              <div className="@container border-t border-border/70 px-2 pt-2.5 pb-1">
                <AnswerMetrics {...answer} className="@xl:grid-cols-6" />
              </div>
            </>
          ) : (
            <AnswerSkeleton />
          )}
        </div>
      </div>
      <div
        className={cn(
          'shrink-0 border-t border-border/70 px-3 py-2',
          isGrid ? 'sm:px-4' : 'md:px-16'
        )}>
        <div className="mx-auto flex max-w-[38rem] min-w-0 flex-col gap-2">
          <AnswerNotes {...answer} />
          <p
            role="status"
            className="flex items-start gap-1.5 text-xs text-foreground empty:hidden">
            {retryProblem && (
              <>
                <AlertCircleIcon
                  className="mt-px size-3.5 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <span className="min-w-0">{retryProblem}</span>
              </>
            )}
          </p>
          <p role="status" className="text-right text-xs text-foreground empty:hidden">
            {refusal}
          </p>
          <AnswerActions {...answer} hasFigures onBlocked={onBlocked} />
        </div>
      </div>
    </section>
  );
};

export default memo(CompareTextSlide);
