import { useMemo } from 'react';
import { useAtomValue } from 'jotai';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { messagesAtom, threadAtom } from '@/store';
import { cn } from '@/utils';
import {
  formatChatCost,
  formatDuration,
  formatSpeed,
  formatTokens,
  formatUsageTotal,
  getThreadStats,
} from '@/utils/thread-stats';

interface UsageFigures {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  tokensPerSecond?: number;
  ttftMs?: number;
  replyMs?: number;
  totalReplyMs?: number;
}

const Cell = ({
  label,
  value,
  note,
  className,
}: {
  label: string;
  value?: string;
  note?: string;
  className?: string;
}) => (
  <div className={cn('grid content-start gap-0.5 px-4 py-3', className)}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    {value ? (
      <dd className="font-mono text-lg font-semibold tracking-tight tabular-nums [font-variant-ligatures:none]">
        {value}
      </dd>
    ) : (
      <dd className="py-1 text-sm text-muted-foreground">Not yet</dd>
    )}
    {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
  </div>
);

/**
 * Input with its cached share, output with thinking, speed, the wait for a first token and how long
 * replies took, two to a row. A chat of only pictures or videos has just the times.
 */
const UsageGrid = ({
  figures,
  hasTokens,
  speedNote,
  ttftNote,
  totalNote,
}: {
  figures: UsageFigures;
  hasTokens: boolean;
  /** What the speed is: one reply's, or the chat's average. */
  speedNote: string;
  ttftNote: string;
  /** How many replies the total time covers. */
  totalNote: string;
}) => {
  const {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens,
    tokensPerSecond,
    ttftMs,
    replyMs,
    totalReplyMs,
  } = figures;
  const cachedShare =
    inputTokens && cachedInputTokens ? Math.round((cachedInputTokens / inputTokens) * 100) : 0;

  return (
    <dl className="grid grid-cols-2 [&>:nth-child(-n+2)]:border-t-0">
      {hasTokens && (
        <>
          <Cell
            label="Input"
            value={inputTokens !== undefined ? formatTokens(inputTokens) : undefined}
            note={cachedShare ? `${cachedShare}% cached` : 'None cached'}
          />
          <Cell
            label="Output"
            value={outputTokens !== undefined ? formatTokens(outputTokens) : undefined}
            note={reasoningTokens ? `${formatTokens(reasoningTokens)} thinking` : undefined}
            className="border-l border-border/70"
          />
          <Cell
            label="Speed"
            value={tokensPerSecond !== undefined ? formatSpeed(tokensPerSecond) : undefined}
            note={tokensPerSecond !== undefined ? speedNote : 'From new replies on'}
            className="border-t border-border/70"
          />
          <Cell
            label="First token"
            value={ttftMs !== undefined ? formatDuration(ttftMs) : undefined}
            note={ttftMs !== undefined ? ttftNote : 'From new replies on'}
            className="border-t border-l border-border/70"
          />
        </>
      )}
      <Cell
        label="Reply time"
        value={replyMs !== undefined ? formatDuration(replyMs) : undefined}
        note={replyMs !== undefined ? 'Typical' : 'From new replies on'}
        className="border-t border-border/70"
      />
      <Cell
        label="Total time"
        value={totalReplyMs !== undefined ? formatDuration(totalReplyMs) : undefined}
        note={totalReplyMs !== undefined ? totalNote : 'From new replies on'}
        className="border-t border-l border-border/70"
      />
    </dl>
  );
};

/**
 * The chat's usage while detailed usage is on: a quiet summary at the end of the thread, and the
 * breakdown one tap away. Nothing counts up or slides: these are numbers to read, not decoration.
 */
const ChatUsage = () => {
  const messages = useAtomValue(messagesAtom);
  const stats = useMemo(() => getThreadStats(messages), [messages]);

  // From the second reply on: with one, it would only repeat that reply's own numbers.
  if (stats.replies < 2) return null;

  const speed = stats.averageTokensPerSecond;
  const cost = formatChatCost(stats);
  const total = formatUsageTotal(stats);

  return (
    <aside className="mx-auto mb-2 flex w-full max-w-5xl justify-center px-3 sm:px-5 lg:px-8">
      <Popover>
        <PopoverTrigger className="inline-flex max-w-full items-center gap-2 rounded-full border border-border/70 bg-muted/40 px-3 py-1.5 text-xs whitespace-nowrap text-muted-foreground shadow-sm transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:active:scale-100 data-[state=open]:bg-muted">
          <span className="font-semibold text-foreground">Chat usage</span>
          {total && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{total}</span>
            </>
          )}
          {cost && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{cost}</span>
            </>
          )}
          {speed !== undefined && (
            <>
              {/* Phones have no room for it beside a price. The breakdown has it. */}
              <span aria-hidden="true" className={cn(cost && 'max-sm:hidden')}>
                ·
              </span>
              <span className={cn('font-mono tabular-nums', cost && 'max-sm:hidden')}>
                {formatSpeed(speed)}
              </span>
            </>
          )}
        </PopoverTrigger>
        <PopoverContent
          side="top"
          collisionPadding={8}
          className="max-h-(--radix-popover-content-available-height) w-72 overflow-x-hidden overflow-y-auto p-0">
          <div className="flex items-baseline justify-between border-b border-border/70 px-4 pt-3 pb-2">
            <h2 className="text-sm font-medium">Chat usage</h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {stats.replies === 1 ? '1 reply' : `${stats.replies} replies`}
            </span>
          </div>
          <UsageGrid
            figures={{
              ...stats,
              tokensPerSecond: speed,
              ttftMs: stats.medianTtftMs,
              replyMs: stats.medianReplyMs,
              totalReplyMs: stats.timedReplies ? stats.totalReplyMs : undefined,
            }}
            hasTokens={stats.totalTokens > 0}
            speedNote="Average"
            ttftNote="Typical wait"
            totalNote={stats.timedReplies === 1 ? '1 reply' : `${stats.timedReplies} replies`}
          />
          <div className="grid gap-0.5 border-t border-border/70 px-4 py-3 text-xs text-muted-foreground">
            <p className="flex items-baseline justify-between gap-3">
              Price
              <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                {cost ?? 'Unknown'}
              </span>
            </p>
            {cost && stats.cost?.isEstimate && (
              <p>Estimated from public prices. Your bill may differ.</p>
            )}
            {stats.unpricedReplies > 0 && (
              <p>
                {stats.unpricedReplies === 1
                  ? "The full price of 1 reply isn't known."
                  : `The full price of ${stats.unpricedReplies} replies isn't known.`}
              </p>
            )}
          </div>
          {stats.firecrawlCredits > 0 && (
            <p className="flex items-baseline justify-between gap-3 border-t border-border/70 px-4 py-3 text-xs text-muted-foreground">
              Firecrawl credits, stopped replies included
              <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                {formatTokens(stats.firecrawlCredits)}
              </span>
            </p>
          )}
        </PopoverContent>
      </Popover>
    </aside>
  );
};

/** Adds nothing up while detailed usage is off: messages change many times a second in a reply. */
const UsageStatus = () => {
  const showDetailedUsage = useAtomValue(threadAtom)?.settings.showDetailedUsage ?? false;
  return showDetailedUsage ? <ChatUsage /> : null;
};

export default UsageStatus;
