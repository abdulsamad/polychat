import { ChevronDownIcon } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatReplyCost } from '@/utils/reply-cost';
import { describeRequest, type SavedReplyRequest } from '@/utils/reply-requests';
import { formatTokens } from '@/utils/thread-stats';
import CopyButton from './CopyButton';

const RequestRow = ({ request, at }: { request: SavedReplyRequest; at: number }) => {
  const { model, id, inputTokens, outputTokens, cachedInputTokens, cost } = request;
  const tokens = [
    inputTokens !== undefined &&
      `${formatTokens(inputTokens)} in${cachedInputTokens ? ` (${formatTokens(cachedInputTokens)} cached)` : ''}`,
    outputTokens !== undefined && `${formatTokens(outputTokens)} out`,
  ].filter(Boolean);

  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 border-t border-border/70 px-4 py-3 first:border-t-0">
      <span className="text-xs leading-5 text-muted-foreground tabular-nums">{at}</span>
      <div className="grid min-w-0 gap-0.5">
        <p className="flex items-baseline justify-between gap-3 text-sm leading-5">
          <span className="min-w-0 font-medium break-words">{describeRequest(request)}</span>
          <span className="shrink-0 font-mono text-xs font-semibold tabular-nums">
            {cost ? formatReplyCost(cost) : 'Unknown'}
          </span>
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {tokens.length ? tokens.join(' · ') : 'Tokens not reported'}
        </p>
        {model && (
          <p className="font-mono text-[11px] text-muted-foreground [font-variant-ligatures:none] [overflow-wrap:anywhere]">
            {model}
          </p>
        )}
        {id && (
          <div className="flex min-w-0 items-center gap-1">
            <span
              title={id}
              className="min-w-0 truncate font-mono text-[11px] text-muted-foreground [font-variant-ligatures:none]">
              {id}
            </span>
            <CopyButton
              text={id}
              label="Request ID"
              className="-my-1 size-6 shrink-0 pointer-coarse:size-9"
            />
          </div>
        )}
      </div>
    </li>
  );
};

/** The requests a reply made to its provider, one tap away from its usage. */
const ReplyRequests = ({ requests }: { requests: readonly SavedReplyRequest[] }) => {
  const title = requests.length === 1 ? '1 request' : `${requests.length} requests`;

  return (
    <Popover>
      <PopoverTrigger className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 py-1 pr-2 pl-2.5 font-medium shadow-sm transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none">
        {title}
        <ChevronDownIcon aria-hidden="true" className="size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-0">
        <div className="shrink-0 border-b border-border/70 px-4 pt-3 pb-2">
          <h2 className="text-sm font-medium">{title}</h2>
          <p className="text-xs text-muted-foreground">
            What this reply sent to the provider. Look up an ID in their logs, if they keep any.
          </p>
        </div>
        <ol className="min-h-0 overflow-y-auto overscroll-contain">
          {requests.map((request, index) => (
            <RequestRow key={index} request={request} at={index + 1} />
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  );
};

export default ReplyRequests;
