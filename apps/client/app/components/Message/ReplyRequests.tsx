import { ChevronDownIcon } from 'lucide-react';

import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { formatReplyCost } from '@/utils/reply-cost';
import { describeRequest, type SavedReplyRequest } from '@/utils/reply-requests';
import { formatTokens } from '@/utils/thread-stats';
import CopyButton from './CopyButton';

const ModelName = ({ children }: { children: string }) => (
  <p className="font-mono text-[11px] text-muted-foreground [font-variant-ligatures:none] [overflow-wrap:anywhere]">
    {children}
  </p>
);

const RequestRow = ({
  request,
  at,
  showsModel,
}: {
  request: SavedReplyRequest;
  at: number;
  showsModel: boolean;
}) => {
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
          {cost ? (
            <span className="shrink-0 font-mono text-xs font-semibold tabular-nums">
              {formatReplyCost(cost)}
            </span>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground">Price unknown</span>
          )}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {tokens.length ? tokens.join(' · ') : 'Tokens not reported'}
        </p>
        {showsModel && model && <ModelName>{model}</ModelName>}
        {id && (
          <div className="flex min-w-0 items-center gap-1">
            <span
              title={id}
              className="min-w-0 truncate font-mono text-[11px] text-muted-foreground select-text [font-variant-ligatures:none]">
              {id}
            </span>
            <CopyButton
              text={id}
              label={`Request ${at} ID`}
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
  const [{ model }] = requests;
  const sharedModel = requests.every((request) => request.model === model) ? model : undefined;

  return (
    <Popover>
      {/* Taller to a finger than it looks, without reaching the reply's buttons above. */}
      <PopoverTrigger className="relative inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 py-1 pr-2 pl-2.5 font-medium shadow-sm transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:active:scale-100 data-[state=open]:bg-muted pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-top-1.5 pointer-coarse:after:-bottom-2.5 pointer-coarse:after:content-['']">
        {title}
        <ChevronDownIcon aria-hidden="true" className="size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-0">
        <div className="grid shrink-0 gap-0.5 border-b border-border/70 px-4 pt-3 pb-2">
          <PopoverTitle className="text-sm font-medium">{title}</PopoverTitle>
          {sharedModel && <ModelName>{sharedModel}</ModelName>}
          <p className="text-xs text-muted-foreground">
            Find a request by its ID in the provider&apos;s logs.
          </p>
        </div>
        <ol className="min-h-0 overflow-y-auto overscroll-contain">
          {requests.map((request, index) => (
            <RequestRow
              key={index}
              request={request}
              at={index + 1}
              showsModel={sharedModel === undefined}
            />
          ))}
        </ol>
        {requests.some(({ cost }) => cost?.isEstimate) && (
          <p className="shrink-0 border-t border-border/70 px-4 py-2 text-xs text-muted-foreground">
            Estimated from public prices. Your bill may differ.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
};

export default ReplyRequests;
