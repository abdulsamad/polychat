import CopyButton from '@/components/Message/CopyButton';
import { formatReplyCost } from '@/utils/reply-cost';
import { describeRequest, type SavedReplyRequest } from '@/utils/reply-requests';
import { formatExactTokens } from '@/utils/thread-stats';
import { SmallNote, Tag } from './parts';
import TokenBar, { Swatch } from './TokenBar';

const MONO = 'font-mono text-[0.6875rem] [font-variant-ligatures:none]';

export const ModelName = ({ children }: { children: string }) => (
  <p className={`${MONO} min-w-0 text-muted-foreground [overflow-wrap:anywhere]`}>{children}</p>
);

/** The ID that the provider's logs know a request by. */
export const RequestId = ({ id, label }: { id: string; label: string }) => (
  <div className="flex min-w-0 items-center rounded-lg bg-muted pl-2.5 contrast-more:ring-1 contrast-more:ring-border">
    <span
      title={id}
      className={`${MONO} min-w-0 flex-1 truncate text-muted-foreground select-text`}>
      {id}
    </span>
    <CopyButton text={id} label={label} className="size-8 shrink-0 pointer-coarse:size-11" />
  </div>
);

const RequestItem = ({
  request,
  at,
  showsModel,
  share,
}: {
  request: SavedReplyRequest;
  at: number;
  showsModel: boolean;
  /** Of the tokens of the largest one. */
  share: number;
}) => {
  const { model, id, inputTokens: input, outputTokens: output, cachedInputTokens, cost } = request;
  const parts = [
    { part: 'input', name: 'in', tokens: input },
    { part: 'output', name: 'out', tokens: output },
  ] as const;
  const known = parts.filter(({ tokens }) => tokens !== undefined);

  return (
    <li className="grid gap-2 border-t border-border/70 px-4 py-3.5">
      <div className="flex items-baseline gap-2.5">
        <span className="text-xs text-muted-foreground tabular-nums">{at}</span>
        <span className="min-w-0 flex-1 font-medium break-words">{describeRequest(request)}</span>
        {cost ? (
          <span className="shrink-0 text-[0.9375rem] font-semibold tabular-nums">
            {formatReplyCost(cost)}
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">Price unknown</span>
        )}
      </div>
      {share > 0 && (
        <div aria-hidden="true" style={{ width: `${share * 100}%` }} className="min-w-4">
          <TokenBar tokens={{ input, output, other: 0 }} className="h-1.5 rounded-full" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
        {known.map(({ part, name, tokens = 0 }) => (
          <span key={part} className="flex items-center gap-1.5">
            <Swatch part={part} />
            {formatExactTokens(tokens)} {name}
            {part === 'input' && Boolean(cachedInputTokens) && (
              <Tag>{formatExactTokens(cachedInputTokens!)} cached</Tag>
            )}
          </span>
        ))}
        {!known.length && <span className="text-muted-foreground">Tokens not reported</span>}
      </div>
      {showsModel && model && <ModelName>{model}</ModelName>}
      {id && <RequestId id={id} label={`Request ${at} ID`} />}
    </li>
  );
};

/** What each request of a reply did and took. */
const RequestList = ({ requests }: { requests: readonly SavedReplyRequest[] }) => {
  const [{ model }] = requests;
  const sharedModel = requests.every((request) => request.model === model) ? model : undefined;
  const sizes = requests.map(({ inputTokens = 0, outputTokens = 0 }) => inputTokens + outputTokens);
  const largest = Math.max(...sizes);
  const hasIds = requests.some(({ id }) => id);

  return (
    <>
      {(sharedModel || hasIds) && (
        <div className="grid gap-1.5 px-4 py-3">
          {sharedModel && (
            <dl className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Model</dt>
              <dd className="min-w-0 text-right">
                <ModelName>{sharedModel}</ModelName>
              </dd>
            </dl>
          )}
          {hasIds && <SmallNote>Find a request by its ID in the provider&apos;s logs.</SmallNote>}
        </div>
      )}
      <ol>
        {requests.map((request, index) => (
          <RequestItem
            key={index}
            request={request}
            at={index + 1}
            showsModel={sharedModel === undefined}
            share={largest ? sizes[index] / largest : 0}
          />
        ))}
      </ol>
    </>
  );
};

export default RequestList;
