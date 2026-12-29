import { useState, type ReactNode } from 'react';
import { useAtomValue } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { threadAtom } from '@/store';
import { chatUsageAtom } from '@/store/chat-usage';
import { cn } from '@/utils';
import { getChatTokens } from '@/utils/reply-usage';
import {
  formatChatCost,
  formatExactTokens,
  formatTokens,
  formatUsageTotal,
} from '@/utils/thread-stats';
import { TokenRows } from './parts';
import TokenBar, { getTokenParts } from './TokenBar';
import UsageCard from './UsageCard';

const Pill = ({ isDemo }: { isDemo: boolean }) => {
  const { stats } = useAtomValue(chatUsageAtom);
  const [isOpen, setIsOpen] = useState(false);
  const [isExplained, setIsExplained] = useState(false);

  const tokens = getChatTokens(stats);
  const parts = stats.totalTokens ? getTokenParts(tokens) : [];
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
      <UsageCard align="center" open={isOpen} onOpenChange={setIsOpen}>
        <TooltipTrigger
          type="button"
          // As in `Tip`: only Tab explains it, not the focus a closing card gives back.
          onFocus={(event) => event.preventDefault()}
          onKeyUp={(event) => {
            if (event.key === 'Tab') setIsExplained(true);
          }}
          className="group relative flex h-7 max-w-full items-center gap-2 rounded-full border border-border bg-card pr-2 pl-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring max-[15rem]:px-2.5 active:bg-muted aria-expanded:bg-muted contrast-more:border-foreground contrast-more:text-foreground pointer-coarse:min-h-8! pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-1.5 [@media(hover:hover)]:hover:bg-muted">
          <span className="sr-only">{`Chat usage: ${spoken.join(', ')}`}</span>
          <span aria-hidden="true" className="flex min-w-0 items-center gap-2">
            {parts.length > 0 && (
              <span className="w-14 min-w-0 max-[22rem]:hidden">
                <TokenBar tokens={tokens} className="h-1 rounded-full" />
              </span>
            )}
            {stats.totalTokens > 0 && (
              <span className={cn('shrink-0', cost && 'max-[18rem]:hidden')}>
                {formatTokens(stats.totalTokens)}
                <span className="max-sm:hidden"> tokens</span>
              </span>
            )}
            {otherTotal && <span className="shrink-0">{otherTotal}</span>}
            {cost && <span className="shrink-0 font-medium text-foreground">{cost}</span>}
            {!stats.totalTokens && !otherTotal && !cost && <span>Usage</span>}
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

/** What the open chat used, in the middle of the top bar. The app's name is there until then. */
const UsagePill = ({ children }: { children: ReactNode }) => {
  const thread = useAtomValue(threadAtom);
  const { replyCount } = useAtomValue(chatUsageAtom);
  if (!thread?.settings.showDetailedUsage || !replyCount) return children;
  return (
    <div className="flex max-w-full transition-opacity duration-150 ease-out starting:opacity-0">
      <Pill key={thread.id} isDemo={Boolean(thread.metadata.isDemo)} />
    </div>
  );
};

export default UsagePill;
