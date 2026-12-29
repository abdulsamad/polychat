import {
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import NumberFlow from '@number-flow/react';
import { useAtomValue } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hasMessagesAtom, threadAtom } from '@/store';
import { chatUsageAtom } from '@/store/chat-usage';
import { cn } from '@/utils';
import { getCostFormat } from '@/utils/reply-cost';
import { getChatTokens } from '@/utils/reply-usage';
import { ENTER, keepInScript, LEAVE, MORPH } from '@/utils/swap-motion';
import {
  formatChatCost,
  formatExactTokens,
  formatTokens,
  formatUsageTotal,
  getTokenFormat,
  type ThreadStats,
} from '@/utils/thread-stats';
import { TokenRows } from './parts';
import TokenBar, { getTokenParts } from './TokenBar';
import UsageCard from './UsageCard';

const TIMING = { duration: MORPH.duration * 1000, easing: `cubic-bezier(${MORPH.ease.join()})` };

/**
 * A number whose digits roll to their next value. Its text holds the place: the digits would
 * otherwise correct for the pill moving under them, which their `Part` does already.
 */
const Rolling = ({ text, ...props }: ComponentProps<typeof NumberFlow> & { text: string }) => (
  <span className="relative inline-block">
    <span className="invisible">{text}</span>
    <NumberFlow
      isolate
      locales="en-US"
      transformTiming={TIMING}
      opacityTiming={{ duration: TIMING.duration / 2, easing: 'ease-out' }}
      className="absolute inset-y-0 left-0 my-auto h-fit"
      {...props}
    />
  </span>
);

/** A part of the pill. It glides to its place as the ones beside it change, and fades in and out. */
const Part = ({ className, ...props }: ComponentProps<typeof motion.span>) => {
  const isStill = useReducedMotion();
  return (
    <motion.span
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: isStill ? { duration: 0 } : ENTER }}
      exit={{ opacity: 0, transition: isStill ? { duration: 0 } : LEAVE }}
      transition={{ layout: isStill ? { duration: 0 } : MORPH }}
      onUpdate={keepInScript}
      className={cn('shrink-0', className)}
      {...props}
    />
  );
};

/**
 * Has the shell follow the width of what is in it, smoothly when that changes with the chat's
 * figures. The content has its new width at once and is cut to the shell on the way.
 */
const useMorph = (figures: string) => {
  const shellRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const isStill = useReducedMotion();
  const lastRef = useRef(figures);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const content = contentRef.current;
    if (!shell || !content) return;
    const isChange = lastRef.current !== figures;
    lastRef.current = figures;
    const before = shell.offsetWidth;
    const fit = () => {
      shell.style.width = `${content.offsetWidth}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(content);

    const after = content.offsetWidth;
    if (isChange && !isStill && before !== after) {
      for (const element of [shell, content]) {
        element.getAnimations().forEach((each) => each.id === 'morph' && each.cancel());
      }
      const timing = { id: 'morph', ...TIMING };
      // Without an end it goes to the width above, also when that changes on the way.
      shell.animate([{ width: `${before}px`, offset: 0 }], timing);
      content.animate(
        { clipPath: [`inset(0 ${(after - before) / 2}px round 99px)`, 'inset(0 round 99px)'] },
        timing
      );
    }
    return () => observer.disconnect();
  }, [figures, isStill]);

  return { shellRef, contentRef };
};

/** Given its figures, so on its way out it keeps those of the chat it was for. */
const Pill = ({ threadId, stats }: { threadId?: string; stats: ThreadStats }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isExplained, setIsExplained] = useState(false);
  // It stays as chats change, and its card is about one of them.
  const [openedIn, setOpenedIn] = useState(threadId);
  if (openedIn !== threadId) {
    setOpenedIn(threadId);
    setIsOpen(false);
    setIsExplained(false);
  }

  const tokens = getChatTokens(stats);
  const parts = stats.totalTokens ? getTokenParts(tokens) : [];
  const cost = formatChatCost(stats);
  const usd = stats.cost?.usd;
  // Credits or time, in a chat that only has those.
  const otherTotal = stats.totalTokens ? undefined : formatUsageTotal(stats);
  const spoken = [
    stats.totalTokens ? `${formatExactTokens(stats.totalTokens)} tokens` : 'No tokens reported',
    ...parts.map(({ label, percent }) => `${label.toLowerCase()} ${percent}`),
    cost?.replace('~', 'about ').replace('+', ' or more') ?? 'price unknown',
    otherTotal,
  ].filter(Boolean);
  const { shellRef, contentRef } = useMorph([formatUsageTotal(stats), cost].join());

  return (
    <Tooltip
      open={isExplained && !isOpen && parts.length > 0}
      onOpenChange={setIsExplained}
      delayDuration={250}
      disableHoverableContent>
      <UsageCard chatId={threadId} align="center" open={isOpen} onOpenChange={setIsOpen}>
        <TooltipTrigger
          type="button"
          // As in `Tip`: only Tab explains it, not the focus a closing card gives back.
          onFocus={(event) => event.preventDefault()}
          onKeyUp={(event) => {
            if (event.key === 'Tab') setIsExplained(true);
          }}
          className="group relative flex h-7 max-w-full justify-center rounded-full text-xs whitespace-nowrap text-muted-foreground tabular-nums outline-none contrast-more:text-foreground pointer-coarse:min-h-8! pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-[7px]">
          <span className="sr-only">{`Chat usage: ${spoken.join(', ')}`}</span>
          <span
            ref={shellRef}
            aria-hidden="true"
            className="absolute inset-x-[-50vw] inset-y-0 mx-auto rounded-full border border-border bg-card transition-colors duration-150 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:outline-hidden group-active:bg-muted group-aria-expanded:bg-muted contrast-more:border-foreground [@media(hover:hover)]:group-hover:bg-muted"
          />
          <span
            ref={contentRef}
            aria-hidden="true"
            className="relative flex max-w-full min-w-0 items-center gap-2 pr-[calc(0.5rem+1px)] pl-[calc(0.75rem+1px)] max-[15rem]:px-2.5">
            <AnimatePresence mode="popLayout" initial={false}>
              {parts.length > 0 && (
                <Part key="bar" className="w-14 min-w-0 shrink max-[22rem]:hidden">
                  <TokenBar
                    tokens={tokens}
                    className="h-1 rounded-full *:duration-500 *:ease-[var(--ease-out)]"
                  />
                </Part>
              )}
              {stats.totalTokens > 0 && (
                <Part key="tokens" className="max-[18rem]:hidden">
                  <Rolling
                    text={formatTokens(stats.totalTokens)}
                    value={stats.totalTokens}
                    format={getTokenFormat(stats.totalTokens)}
                  />
                </Part>
              )}
              {stats.totalTokens > 0 && (
                // A space from its number, which is less than the gap.
                <Part key="word" className="-ml-1 max-[24rem]:hidden">
                  tokens
                </Part>
              )}
              {otherTotal && <Part key="other">{otherTotal}</Part>}
              {cost && usd ? (
                <Part key="cost" className="font-medium text-foreground">
                  <Rolling
                    text={cost}
                    value={usd}
                    format={getCostFormat(usd)}
                    prefix={stats.cost?.isEstimate ? '~' : undefined}
                    suffix={stats.unpricedReplies ? '+' : undefined}
                  />
                </Part>
              ) : cost ? (
                <Part key="free" className="font-medium text-foreground">
                  {cost}
                </Part>
              ) : (
                <Part key="unknown">
                  <span className="max-[30rem]:hidden">Price unknown</span>
                  <span className="min-[30rem]:hidden">$?</span>
                </Part>
              )}
            </AnimatePresence>
            {/* Comes and goes with the pill, so it has no fade of its own. */}
            <Part initial={false} exit={undefined} className="max-[15rem]:hidden">
              <ChevronDownIcon className="size-3 transition-transform duration-150 ease-[var(--ease-out)] group-aria-expanded:rotate-180 motion-reduce:transition-none" />
            </Part>
          </span>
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
            <Pill threadId={chat.threadId} stats={chat.stats} />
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
