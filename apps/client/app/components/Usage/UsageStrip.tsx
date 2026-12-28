import { useState } from 'react';
import { useAtomValue } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hasMessagesAtom, threadAtom } from '@/store';
import { chatUsageAtom } from '@/store/chat-usage';
import { cn } from '@/utils';
import { getChatTokens } from '@/utils/reply-usage';
import {
  formatChatCost,
  formatExactTokens,
  formatTokens,
  formatUsageTotal,
} from '@/utils/thread-stats';
import TokenBar, { getTokenParts, Swatch } from './TokenBar';
import UsageCard from './UsageCard';
import { TokenRows } from './UsageDetails';

const toSymbols = (percent: string) => percent.replace('under ', '<').replace('over ', '>');

/** Toasts open below it, or they would cover it. */
const keepToastsBelow = (strip: HTMLElement | null) => {
  if (!strip) return;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() =>
    style.setProperty('--usage-height', `${strip.offsetHeight}px`)
  );
  observer.observe(strip);
  return () => {
    observer.disconnect();
    style.removeProperty('--usage-height');
  };
};

const STRIP =
  '@container relative z-10 -mt-px block w-full shrink-0 bg-background text-left text-xs text-muted-foreground contrast-more:text-foreground';
const ROW =
  'flex min-h-7 items-center gap-x-2 gap-y-0.5 border-b border-border/70 px-3 whitespace-nowrap tabular-nums sm:px-4 contrast-more:border-foreground pointer-coarse:min-h-10 [@media(max-height:500px)]:min-h-6';

const Strip = ({ isDemo }: { isDemo: boolean }) => {
  const { stats, replyCount } = useAtomValue(chatUsageAtom);
  const [isOpen, setIsOpen] = useState(false);
  const [isExplained, setIsExplained] = useState(false);

  const tokens = getChatTokens(stats);
  if (!replyCount) {
    return (
      <p ref={keepToastsBelow} className={STRIP}>
        <TokenBar tokens={tokens} className="h-1" />
        <span className={ROW}>No usage yet</span>
      </p>
    );
  }

  const parts = stats.totalTokens ? getTokenParts(tokens) : [];
  const named = parts.filter(({ part }) => part !== 'other');
  const cost = isDemo ? undefined : formatChatCost(stats);
  // Credits or time, in a chat that only has those.
  const otherTotal = stats.totalTokens ? undefined : formatUsageTotal(stats);
  const spoken = [
    stats.totalTokens ? `${formatExactTokens(stats.totalTokens)} tokens` : 'No tokens reported',
    ...parts.map(({ label, percent }) => `${label.toLowerCase()} ${percent}`),
    cost?.replace('~', 'about ').replace('+', ' or more'),
    otherTotal,
  ].filter(Boolean);

  return (
    <Tooltip
      open={isExplained && !isOpen && parts.length > 0}
      onOpenChange={setIsExplained}
      delayDuration={250}
      disableHoverableContent>
      <UsageCard align="end" open={isOpen} onOpenChange={setIsOpen}>
        <TooltipTrigger
          ref={keepToastsBelow}
          type="button"
          // As in `Tip`: only Tab explains it, not the focus a closing card gives back.
          onFocus={(event) => event.preventDefault()}
          onKeyUp={(event) => {
            if (event.key === 'Tab') setIsExplained(true);
          }}
          className={cn(
            STRIP,
            'group outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
            // Taller to a finger than it looks.
            '[@media(max-height:500px)_and_(pointer:coarse)]:after:absolute [@media(max-height:500px)_and_(pointer:coarse)]:after:inset-x-0 [@media(max-height:500px)_and_(pointer:coarse)]:after:top-0 [@media(max-height:500px)_and_(pointer:coarse)]:after:h-11'
          )}>
          <TokenBar tokens={tokens} className="h-1" />
          <span className="sr-only">{`Chat usage: ${spoken.join(', ')}`}</span>
          <span
            aria-hidden="true"
            className={cn(
              ROW,
              'flex-wrap transition-colors duration-150 group-hover:bg-muted group-aria-expanded:bg-muted'
            )}>
            <span className="flex flex-wrap items-center gap-x-2.5 @max-[22rem]:gap-x-2">
              {(named.length ? parts : []).map(({ part, label, percent }) => (
                <span
                  key={part}
                  className={cn(
                    'flex items-center gap-1.5 @max-[22rem]:gap-1',
                    part === 'other' && '@max-[30rem]:hidden'
                  )}>
                  <Swatch part={part} />
                  <span>
                    {label} <span className="@max-[26rem]:hidden">{percent}</span>
                    <span className="@min-[26rem]:hidden">{toSymbols(percent)}</span>
                  </span>
                </span>
              ))}
              {!named.length &&
                (parts.length ? 'Input and output not reported' : 'No tokens reported')}
            </span>
            <span className="ml-auto flex items-center gap-2 @max-[22rem]:gap-1.5">
              {stats.totalTokens > 0 && (
                <span>
                  {formatTokens(stats.totalTokens)}
                  <span className="@max-[26rem]:hidden"> tokens</span>
                </span>
              )}
              {otherTotal && <span>{otherTotal}</span>}
              {cost && <span className="font-medium text-foreground">{cost}</span>}
              <ChevronDownIcon className="size-3.5 transition-transform duration-150 ease-[var(--ease-out)] group-aria-expanded:rotate-180 motion-reduce:transition-none" />
            </span>
          </span>
        </TooltipTrigger>
      </UsageCard>
      <TooltipContent
        side="bottom"
        align="start"
        alignOffset={8}
        className="w-72 border bg-popover p-3 text-popover-foreground shadow-md contrast-more:border-foreground motion-reduce:animate-none">
        <TokenRows tokens={tokens} />
      </TooltipContent>
    </Tooltip>
  );
};

/** What the open chat used, on the bottom edge of the top bar while its detailed usage is on. */
const UsageStrip = () => {
  const thread = useAtomValue(threadAtom);
  const hasMessages = useAtomValue(hasMessagesAtom);
  if (!thread?.settings.showDetailedUsage || !hasMessages) return null;
  return <Strip key={thread.id} isDemo={Boolean(thread.metadata.isDemo)} />;
};

export default UsageStrip;
