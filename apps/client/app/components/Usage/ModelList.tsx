import { cn } from '@/utils';
import type { ModelUsage } from '@/utils/model-usage';
import { formatChatCost, formatExactTokens } from '@/utils/thread-stats';
import { count, InfoNotes, onFirstClick, PRESSABLE, ROW_ID, RowChevron } from './parts';

const SWITCH_NOTE =
  'A model you switch to also reads the earlier messages, usually without the discount for cached input, so its first reply can cost more.';
const REMOVED_NOTE =
  "Replies you regenerated, deleted or edited away aren't counted here, but the provider still charged for them.";

export const getModelRow = (model: string) => `model ${model}`;

const describeModel = (
  { replies, pictures, totalTokens, uncountedReplies }: ModelUsage,
  isLive: boolean
) =>
  [
    replies > 0 && count(replies, 'reply', 'replies'),
    pictures > 0 && count(pictures, 'picture'),
    totalTokens > 0
      ? `${isLive ? '~' : ''}${count(totalTokens, 'token')}`
      : !uncountedReplies && !isLive && 'Tokens not reported',
    uncountedReplies > 0 && `${formatExactTokens(uncountedReplies)} ended early`,
  ]
    .filter(Boolean)
    .join(' · ');

/** What each model of the chat took. */
const ModelList = ({
  models,
  liveModel,
  listedModels,
  onShow,
}: {
  models: readonly ModelUsage[];
  /** The one that writes a reply now. */
  liveModel?: string;
  /** Those with replies to show. */
  listedModels: ReadonlySet<string | undefined>;
  onShow: (model: string) => void;
}) => (
  <section className="border-t border-border/70 pt-3.5 pb-1.5">
    <div className="flex items-center gap-x-2 px-4 pb-1.5">
      <h3 className="text-muted-foreground">Models</h3>
      <InfoNotes label="About these models" notes={[SWITCH_NOTE, REMOVED_NOTE]} />
    </div>
    <ul>
      {models.map((usage) => {
        const { model } = usage;
        const isLive = model === liveModel;
        const cost = formatChatCost(usage);
        const isWaiting = !cost && isLive && !usage.unpricedReplies;
        const isListed = listedModels.has(model);
        const row = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block font-medium [overflow-wrap:anywhere]">{model}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {describeModel(usage, isLive)}
              </span>
            </span>
            <span
              className={cn(
                'shrink-0 tabular-nums',
                cost ? 'font-medium' : 'text-xs text-muted-foreground'
              )}>
              {cost ?? (isWaiting ? 'Price when it ends' : 'Price unknown')}
            </span>
          </>
        );
        const className = 'flex min-h-13 items-center gap-2.5 py-1.5';
        return (
          <li key={model}>
            {isListed ? (
              <button
                type="button"
                {...{ [ROW_ID]: getModelRow(model) }}
                onClick={onFirstClick(() => onShow(model))}
                className={cn(PRESSABLE, className)}>
                {row}
                <RowChevron />
              </button>
            ) : (
              // The room of the arrow the others have, so the prices line up.
              <div className={cn(className, 'pr-10 pl-4')}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  </section>
);

export default ModelList;
