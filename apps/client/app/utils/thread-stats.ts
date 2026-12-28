import { median } from '@/utils/compare-metrics';
import { formatReplyCost, type ReplyCost } from '@/utils/reply-cost';
import { getReplyPrice, type SavedReplyRequest } from '@/utils/reply-requests';

/** What stats need from a message. */
export interface StatsMessage {
  role: 'user' | 'assistant';
  type?: 'text' | 'image_url' | 'video_url';
  metadata: {
    usage?: {
      inputTokens?: number;
      outputTokens?: number;
      reasoningTokens?: number;
      cachedInputTokens?: number;
      totalTokens?: number;
    };
    timing?: { ttftMs?: number; totalMs: number };
    cancelled?: boolean;
    finishReason?: string;
    requestState?: string;
    firecrawlCredits?: number;
    cost?: ReplyCost;
    requests?: SavedReplyRequest[];
  };
  /** A video reply's price, as OpenRouter reports it. */
  video_url?: { cost?: number; status?: 'generating' | 'ready' | 'expired' | 'failed' };
}

export interface ThreadStats {
  /** Replies that reported usage or used Firecrawl credits, and pictures and videos that were made. */
  replies: number;
  /** As providers report it, or input plus output where they do not. */
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** Answer tokens over streaming time across timed replies, so long replies weigh more. */
  averageTokensPerSecond?: number;
  /** The typical wait for a reply's first answer token. */
  medianTtftMs?: number;
  /** Finished replies with a time, pictures and videos included. */
  timedReplies: number;
  /** The typical time from sending to the finished reply. */
  medianReplyMs?: number;
  /** Those times added up. */
  totalReplyMs: number;
  /** Across every reply, stopped and failed ones included: their searches were billed too. */
  firecrawlCredits: number;
  /** What is known of the prices of its replies and videos. Undefined when nothing is. */
  cost?: ReplyCost;
  /** Replies whose price isn't known, or only in part, stopped ones included. */
  unpricedReplies: number;
}

/** A picture or video that was made, which costs money even when nothing says how much. */
const isMadeMedia = ({ type, video_url }: StatsMessage) =>
  type === 'image_url' || video_url?.status === 'ready' || video_url?.status === 'expired';

/** How long a finished reply took. A stopped or failed one says nothing about how long they take. */
export const getReplyMs = ({
  timing,
  cancelled,
  finishReason,
  requestState,
}: StatsMessage['metadata']) =>
  cancelled || finishReason === 'error' || requestState ? undefined : timing?.totalMs;

/** Totals for a chat's replies. */
export const getThreadStats = (messages: StatsMessage[]): ThreadStats => {
  const replies = messages.filter(({ role, metadata }) => role === 'assistant' && metadata.usage);
  const sum = (
    pick: (usage: NonNullable<StatsMessage['metadata']['usage']>) => number | undefined
  ) => replies.reduce((total, { metadata }) => total + (pick(metadata.usage!) ?? 0), 0);

  let answerTokens = 0;
  let streamingMs = 0;
  const ttfts: number[] = [];
  for (const { metadata } of replies) {
    const { timing, usage, cancelled } = metadata;
    if (!timing || cancelled || timing.ttftMs === undefined) continue;
    ttfts.push(timing.ttftMs);
    const tokens = (usage?.outputTokens ?? 0) - (usage?.reasoningTokens ?? 0);
    const ms = timing.totalMs - timing.ttftMs;
    if (tokens > 0 && ms > 0) {
      answerTokens += tokens;
      streamingMs += ms;
    }
  }

  const replyTimes = messages.flatMap(({ role, metadata }) =>
    role === 'assistant' ? (getReplyMs(metadata) ?? []) : []
  );

  const costs = messages.flatMap(({ role, metadata, video_url }): ReplyCost[] => {
    if (role !== 'assistant') return [];
    if (video_url?.cost !== undefined) return [{ usd: video_url.cost }];
    const { cost } = getReplyPrice(metadata);
    return cost ? [cost] : [];
  });

  return {
    cost: costs.length
      ? {
          usd: costs.reduce((total, { usd }) => total + usd, 0),
          ...(costs.some(({ isEstimate }) => isEstimate) && { isEstimate: true as const }),
        }
      : undefined,
    unpricedReplies: messages.filter((message) => {
      const { cost, usage, requests } = message.metadata;
      if (message.role !== 'assistant' || cost || message.video_url?.cost !== undefined) {
        return false;
      }
      return usage || requests?.length || isMadeMedia(message);
    }).length,
    replies: messages.filter(
      (message) =>
        message.role === 'assistant' &&
        (message.metadata.usage || message.metadata.firecrawlCredits || isMadeMedia(message))
    ).length,
    totalTokens: sum(
      ({ totalTokens, inputTokens, outputTokens }) =>
        totalTokens ?? (inputTokens ?? 0) + (outputTokens ?? 0)
    ),
    inputTokens: sum(({ inputTokens }) => inputTokens),
    cachedInputTokens: sum(({ cachedInputTokens }) => cachedInputTokens),
    outputTokens: sum(({ outputTokens }) => outputTokens),
    reasoningTokens: sum(({ reasoningTokens }) => reasoningTokens),
    averageTokensPerSecond: streamingMs > 0 ? answerTokens / (streamingMs / 1000) : undefined,
    medianTtftMs: median(ttfts),
    timedReplies: replyTimes.length,
    medianReplyMs: median(replyTimes),
    totalReplyMs: replyTimes.reduce((total, ms) => total + ms, 0),
    firecrawlCredits: messages.reduce(
      (total, { metadata }) => total + (metadata.firecrawlCredits ?? 0),
      0
    ),
  };
};

const exact = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Exact below 10,000, then compact: 1,240 and 12.4K. */
export const formatTokens = (tokens: number) =>
  tokens < 10_000 ? exact.format(tokens) : compact.format(tokens);

/** A chat's tokens. Without any, its credits, or its time when it only made pictures or videos. */
export const formatUsageTotal = ({
  totalTokens,
  firecrawlCredits,
  totalReplyMs,
}: Pick<ThreadStats, 'totalTokens' | 'firecrawlCredits' | 'totalReplyMs'>) => {
  if (!totalTokens && firecrawlCredits) {
    return `${formatTokens(firecrawlCredits)} Firecrawl ${firecrawlCredits === 1 ? 'credit' : 'credits'}`;
  }
  if (totalTokens) return `${formatTokens(totalTokens)} tokens`;
  return totalReplyMs ? `${formatDuration(totalReplyMs)} total` : undefined;
};

/** A chat's price, with a plus when some of its replies have none: ~$0.08, or ~$0.08+. */
export const formatChatCost = ({
  cost,
  unpricedReplies,
}: Pick<ThreadStats, 'cost' | 'unpricedReplies'>) => {
  if (!cost) return undefined;
  // Free so far says nothing about the ones without a price.
  if (!unpricedReplies) return formatReplyCost(cost);
  return cost.usd > 0 ? `${formatReplyCost(cost)}+` : undefined;
};

/** Whole numbers, with one decimal below 10: 48 tok/s, 7.5 tok/s. */
export const formatSpeed = (tokensPerSecond: number) =>
  `${tokensPerSecond < 10 ? tokensPerSecond.toFixed(1) : Math.round(tokensPerSecond)} tok/s`;

/** 850ms, 1.2s, 3m 15s, 1h 4m. */
export const formatDuration = (ms: number) => {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  // From here on, one decimal would round up to 60.0s.
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
