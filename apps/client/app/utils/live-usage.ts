import { getModelUsage, type ModelUsage } from '@/utils/model-usage';
import type { ReplyTiming } from '@/utils/reply-clock';
import type { SavedReplyRequest } from '@/utils/reply-requests';
import { getThreadStats, type StatsMessage, type ThreadStats } from '@/utils/thread-stats';

/** What a reply used up to now. */
export interface LiveFigures {
  model: string;
  timing: ReplyTiming;
  /** The requests it finished, with the tokens reported for them. */
  requests?: SavedReplyRequest[];
  firecrawlCredits: number;
  /** What it wrote since the last of them. No tokens are reported for it yet. */
  written: string;
  thought: string;
}

/** About four letters, or one Chinese, Japanese or Korean character, to a token. */
export const estimateTokens = (text: string) => {
  const wide = text.match(/[\u2e80-\uffff]/g)?.length ?? 0;
  return Math.round(wide + (text.length - wide) / 4);
};

const toReply = ({
  model,
  timing,
  requests = [],
  firecrawlCredits,
  written,
  thought,
}: LiveFigures): StatsMessage => {
  const sum = (pick: (request: SavedReplyRequest) => number | undefined) =>
    requests.reduce((total, request) => total + (pick(request) ?? 0), 0);
  const thinking = estimateTokens(thought);
  return {
    role: 'assistant',
    metadata: {
      model,
      usage: {
        inputTokens: sum(({ inputTokens }) => inputTokens),
        cachedInputTokens: sum(({ cachedInputTokens }) => cachedInputTokens),
        outputTokens: sum(({ outputTokens }) => outputTokens) + thinking + estimateTokens(written),
        reasoningTokens: sum(({ reasoningTokens }) => reasoningTokens) + thinking,
      },
      timing,
      requests,
      firecrawlCredits,
    },
  };
};

/** A chat's figures with those of the reply being written. `messages` are the ones before it. */
export const getLiveStats = (messages: readonly StatsMessage[], live: LiveFigures): ThreadStats => {
  const before = getThreadStats([...messages]);
  return {
    ...getThreadStats([...messages, toReply(live)]),
    // What is typical, and what is missing, is only known of replies that ended.
    medianReplyMs: before.timedReplies > 1 ? before.medianReplyMs : undefined,
    medianTtftMs: before.medianTtftMs,
    averageTokensPerSecond: before.averageTokensPerSecond,
    unpricedReplies: before.unpricedReplies,
  };
};

/** The same for each of its models. */
export const getLiveModels = (
  messages: readonly StatsMessage[],
  live: LiveFigures
): ModelUsage[] => {
  const before = new Map(getModelUsage(messages).map((usage) => [usage.model, usage]));
  return getModelUsage([...messages, toReply(live)]).map((usage) =>
    // The price of the reply being written isn't missing, only not there yet.
    usage.model === live.model
      ? { ...usage, unpricedReplies: before.get(usage.model)?.unpricedReplies ?? 0 }
      : usage
  );
};
