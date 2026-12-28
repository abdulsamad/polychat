import CopyButton from '@/components/Message/CopyButton';
import { formatReplyCost } from '@/utils/reply-cost';
import { describeRequest, type SavedReplyRequest } from '@/utils/reply-requests';
import { formatExactTokens } from '@/utils/thread-stats';

const ModelName = ({ children }: { children: string }) => (
  <p className="font-mono text-[0.6875rem] text-muted-foreground [font-variant-ligatures:none] [overflow-wrap:anywhere]">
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
      `${formatExactTokens(inputTokens)} in${cachedInputTokens ? ` (${formatExactTokens(cachedInputTokens)} cached)` : ''}`,
    outputTokens !== undefined && `${formatExactTokens(outputTokens)} out`,
  ].filter(Boolean);

  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] border-t border-border/70 py-2.5">
      <span className="text-xs leading-5 text-muted-foreground tabular-nums">{at}</span>
      <div className="grid min-w-0 gap-0.5">
        <p className="flex items-baseline justify-between gap-3 leading-5">
          <span className="min-w-0 font-medium break-words">{describeRequest(request)}</span>
          {cost ? (
            <span className="shrink-0 font-medium tabular-nums">{formatReplyCost(cost)}</span>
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
              className="min-w-0 truncate font-mono text-[0.6875rem] text-muted-foreground select-text [font-variant-ligatures:none]">
              {id}
            </span>
            <CopyButton
              text={id}
              label={`Request ${at} ID`}
              className="-my-1 size-6 shrink-0 pointer-coarse:my-0 pointer-coarse:size-11"
            />
          </div>
        )}
      </div>
    </li>
  );
};

/** What each request of a reply did and took, with the ID that the provider's logs know it by. */
const RequestList = ({ requests }: { requests: readonly SavedReplyRequest[] }) => {
  const [{ model }] = requests;
  const sharedModel = requests.every((request) => request.model === model) ? model : undefined;

  return (
    <section className="mt-3">
      <h3 className="font-medium">
        {requests.length === 1 ? '1 request' : `${requests.length} requests`}
      </h3>
      {sharedModel && <ModelName>{sharedModel}</ModelName>}
      {requests.some(({ id }) => id) && (
        <p className="text-xs text-muted-foreground">
          Find a request by its ID in the provider&apos;s logs.
        </p>
      )}
      <ol className="mt-2">
        {requests.map((request, index) => (
          <RequestRow
            key={index}
            request={request}
            at={index + 1}
            showsModel={sharedModel === undefined}
          />
        ))}
      </ol>
    </section>
  );
};

export default RequestList;
