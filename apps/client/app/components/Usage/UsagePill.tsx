import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { useAtomValue } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hasMessagesAtom, threadAtom } from '@/store';
import { chatUsageAtom } from '@/store/chat-usage';
import { getChatTokens } from '@/utils/reply-usage';
import { ENTER, keepInScript, LEAVE } from '@/utils/swap-motion';
import {
  formatChatCost,
  formatExactTokens,
  formatTokens,
  formatUsageTotal,
  type ThreadStats,
} from '@/utils/thread-stats';
import { TokenRows } from './parts';
import TokenBar, { getTokenParts } from './TokenBar';
import UsageCard from './UsageCard';

/** Given its figures, so on its way out it keeps those of the chat it was for. */
const Pill = ({ stats }: { stats: ThreadStats }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isExplained, setIsExplained] = useState(false);

  const tokens = getChatTokens(stats);
  const parts = stats.totalTokens ? getTokenParts(tokens) : [];
  const cost = formatChatCost(stats);
  // Credits or time, in a chat that only has those.
  const otherTotal = stats.totalTokens ? undefined : formatUsageTotal(stats);
  const spoken = [
    stats.totalTokens ? `${formatExactTokens(stats.totalTokens)} tokens` : 'No tokens reported',
    ...parts.map(({ label, percent }) => `${label.toLowerCase()} ${percent}`),
    cost?.replace('~', 'about ').replace('+', ' or more') ?? 'price unknown',
    otherTotal,
  ].filter(Boolean);

  return (
    <Tooltip
      open={isExplained && !isOpen && parts.length > 0}
      onOpenChange={setIsExplained}
      delayDuration={250}
      disableHoverableContent>
      <UsageCard align="center" open={isOpen} onOpenChange={setIsOpen}>
        <TooltipTrigger
          type="button"
          // As in `Tip`: only Tab explains it, not the focus a closing card gives back.
          onFocus={(event) => event.preventDefault()}
          onKeyUp={(event) => {
            if (event.key === 'Tab') setIsExplained(true);
          }}
          className="group relative flex h-7 max-w-full items-center gap-2 rounded-full border border-border bg-card pr-2 pl-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring max-[15rem]:px-2.5 active:bg-muted aria-expanded:bg-muted contrast-more:border-foreground contrast-more:text-foreground pointer-coarse:min-h-8! pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-[7px] [@media(hover:hover)]:hover:bg-muted">
          <span className="sr-only">{`Chat usage: ${spoken.join(', ')}`}</span>
          <span aria-hidden="true" className="flex min-w-0 items-center gap-2">
            {parts.length > 0 && (
              <span className="w-14 min-w-0 max-[22rem]:hidden">
                <TokenBar tokens={tokens} className="h-1 rounded-full" />
              </span>
            )}
            {stats.totalTokens > 0 && (
              <span className="shrink-0 max-[18rem]:hidden">
                {formatTokens(stats.totalTokens)}
                <span className="max-[24rem]:hidden"> tokens</span>
              </span>
            )}
            {otherTotal && <span className="shrink-0">{otherTotal}</span>}
            {cost ? (
              <span className="shrink-0 font-medium text-foreground">{cost}</span>
            ) : (
              <span className="shrink-0">
                <span className="max-[30rem]:hidden">Price unknown</span>
                <span className="min-[30rem]:hidden">$?</span>
              </span>
            )}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className="size-3 shrink-0 transition-transform max-[15rem]:hidden duration-150 ease-[var(--ease-out)] group-aria-expanded:rotate-180 motion-reduce:transition-none"
          />
        </TooltipTrigger>
      </UsageCard>
      <TooltipContent
        side="bottom"
        className="w-80 border bg-popover p-3 text-popover-foreground shadow-md contrast-more:border-foreground motion-reduce:animate-none">
        <TokenRows tokens={tokens} />
      </TooltipContent>
    </Tooltip>
  );
};

/** The name leaves upwards and the pill follows it from below. Each goes back the way it came. */
const swap = (away: number): Variants => ({
  away: ({ isMoving, isStill }: Swap) => ({
    opacity: 0,
    y: isStill ? 0 : away,
    pointerEvents: 'none',
    transition: isMoving ? LEAVE : { duration: 0 },
  }),
  shown: ({ isMoving }: Swap) => ({
    opacity: 1,
    y: 0,
    pointerEvents: 'auto',
    transition: isMoving ? ENTER : { duration: 0 },
  }),
});
const NAME = swap(-14);
const PILL = swap(14);

interface Swap {
  isMoving: boolean;
  isStill: boolean;
}

/** What the open chat used, in the middle of the top bar. The app's name is there without figures. */
const UsagePill = ({ children }: { children: ReactNode }) => {
  const thread = useAtomValue(threadAtom);
  const { stats } = useAtomValue(chatUsageAtom);
  const hasMessages = useAtomValue(hasMessagesAtom);
  const isStill = Boolean(useReducedMotion());
  const threadId = thread?.id;
  // Nobody here used what an example did.
  const hasPill = Boolean(
    thread?.settings.showDetailedUsage &&
    !thread.metadata.isDemo &&
    (formatUsageTotal(stats) || formatChatCost(stats))
  );

  // After the messages of a chat that opens: the move would be over before they are drawn.
  const next = useMemo(
    () => ({ threadId, stats, hasMessages, hasPill }),
    [threadId, stats, hasMessages, hasPill]
  );
  const chat = useDeferredValue(next);

  // Not as the app loads, when a chat is there before its messages are.
  const [last, setLast] = useState({ chat, isMoving: false });
  let { isMoving } = last;
  if (last.chat !== chat) {
    const before = last.chat;
    const isLoading =
      !before.threadId || (before.threadId === chat.threadId && !before.hasMessages);
    isMoving = before.hasPill !== chat.hasPill && !isLoading;
    setLast({ chat, isMoving });
  }
  const motionProps = {
    custom: { isMoving, isStill },
    initial: 'away',
    animate: 'shown',
    exit: 'away',
    onUpdate: isStill ? keepInScript : undefined,
    className: 'col-start-1 row-start-1 flex min-w-0 max-w-full',
  };

  return (
    <div className="grid min-w-0 items-center justify-items-center">
      <AnimatePresence initial={false} custom={motionProps.custom}>
        {chat.hasPill ? (
          <motion.div key="usage" variants={PILL} {...motionProps}>
            <Pill key={chat.threadId} stats={chat.stats} />
          </motion.div>
        ) : (
          <motion.div key="name" variants={NAME} {...motionProps}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default UsagePill;
