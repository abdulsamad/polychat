import type { ReplyCost } from '@/utils/reply-cost';
import type { SavedReplyRequest } from '@/utils/reply-requests';
import {
  getMessagePrice,
  hasEndedEarly,
  isUncounted,
  isUnpriced,
  type StatsMessage,
} from '@/utils/thread-stats';

/** What one model took of a chat. Those of all its models add up to the chat's. */
export interface ModelUsage {
  model: string;
  replies: number;
  /** Made for another model's reply, which counts as that model's. */
  pictures: number;
  totalTokens: number;
  /** Undefined when nothing is known of it. */
  cost?: ReplyCost;
  /** Replies and pictures whose price isn't known, or only in part. */
  unpricedReplies: number;
  uncountedReplies: number;
}

const UNKNOWN_MODEL = 'Unknown model';

const addCosts = (costs: readonly (ReplyCost | undefined)[]): ReplyCost | undefined => {
  const known = costs.flatMap((cost) => cost ?? []);
  if (!known.length) return undefined;
  return {
    usd: known.reduce((total, { usd }) => total + usd, 0),
    ...(known.some(({ isEstimate }) => isEstimate) && { isEstimate: true as const }),
  };
};

/** Whether a reply's figures include a picture that counts for another model. */
export const hasPictureOfOther = ({
  model,
  requests = [],
}: Pick<StatsMessage['metadata'], 'model'> & {
  requests?: readonly SavedReplyRequest[];
}) =>
  requests.some(
    (request) => request.model && request.model !== model && request.actions.includes('picture')
  );

/** The reply's own part, and one for each picture another model made in it. */
const splitReply = (message: StatsMessage): ModelUsage[] => {
  const { usage, requests = [], model = UNKNOWN_MODEL } = message.metadata;
  const pictures = requests.filter(
    (request) => request.model && request.actions.includes('picture')
  );
  // Tokens the chat's total lacks can't be in a part of it.
  let left = usage
    ? (usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0))
    : 0;
  const parts = pictures.map(({ model: maker, inputTokens = 0, outputTokens = 0, cost }) => {
    const totalTokens = Math.min(left, inputTokens + outputTokens);
    left -= totalTokens;
    return {
      model: maker!,
      replies: 0,
      pictures: 1,
      totalTokens,
      cost,
      unpricedReplies: cost ? 0 : 1,
      uncountedReplies: 0,
    };
  });

  const { cost } = getMessagePrice(message);
  const own = requests.filter((request) => !pictures.includes(request));
  // A picture without a price says nothing about the text, whose requests may all have theirs.
  const isOwnPriceKnown =
    pictures.length > 0 &&
    own.length > 0 &&
    !hasEndedEarly(message.metadata) &&
    own.every((request) => request.cost);
  const picturesUsd = addCosts(parts.map((part) => part.cost))?.usd ?? 0;
  const ownCost = cost
    ? { ...cost, usd: Math.max(0, cost.usd - picturesUsd) }
    : isOwnPriceKnown
      ? addCosts(own.map((request) => request.cost))
      : undefined;
  return [
    {
      model,
      replies: 1,
      pictures: 0,
      totalTokens: left,
      cost: ownCost,
      unpricedReplies: isUnpriced(message) && !isOwnPriceKnown ? 1 : 0,
      uncountedReplies: isUncounted(message) ? 1 : 0,
    },
    ...parts,
  ];
};

/** What each model of a chat took, the most expensive first, then the one with the most tokens. */
export const getModelUsage = (messages: readonly StatsMessage[]): ModelUsage[] => {
  const byModel = new Map<string, ModelUsage>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const part of splitReply(message)) {
      const sum = byModel.get(part.model);
      byModel.set(
        part.model,
        sum
          ? {
              model: sum.model,
              replies: sum.replies + part.replies,
              pictures: sum.pictures + part.pictures,
              totalTokens: sum.totalTokens + part.totalTokens,
              cost: addCosts([sum.cost, part.cost]),
              unpricedReplies: sum.unpricedReplies + part.unpricedReplies,
              uncountedReplies: sum.uncountedReplies + part.uncountedReplies,
            }
          : part
      );
    }
  }
  return [...byModel.values()].sort(
    (a, b) => (b.cost?.usd ?? 0) - (a.cost?.usd ?? 0) || b.totalTokens - a.totalTokens
  );
};
