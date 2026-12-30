import { median } from '@/utils/compare-metrics';
import type { ReplyTiming } from '@/utils/reply-clock';
import { formatReplyCost, type ReplyCost } from '@/utils/reply-cost';
import {
  getOutputMs,
  getReplyPrice,
  MIN_WRITING_MS,
  type ReplyPrice,
  type SavedReplyRequest,
} from '@/utils/reply-requests';

/** What stats need from a message. */
export interface StatsMessage {
  role: 'user' | 'assistant';
  type?: 'text' | 'image_url' | 'video_url';
  metadata: {
    model?: string;
    usage?: {
      inputTokens?: number;
      outputTokens?: number;
      reasoningTokens?: number;
      cachedInputTokens?: number;
      totalTokens?: number;
    };
    timing?: ReplyTiming;
    cancelled?: boolean;
    finishReason?: string;
    requestState?: string;
    imageUsageUnreported?: boolean;
    firecrawlCredits?: number;
    cost?: ReplyCost;
    requests?: SavedReplyRequest[];
    hadMemories?: true;
  };
  /** A video reply's price, as OpenRouter reports it. */
  video_url?: { cost?: number; status?: 'generating' | 'ready' | 'expired' | 'failed' };
  pythonRuns?: readonly unknown[];
  searchQueries?: readonly unknown[];
  sources?: readonly unknown[];
}

export interface TimeSplit {
  waiting: number;
  thinking: number;
  tools: number;
  writing: number;
}

export interface ThreadStats {
  /** As providers report it, or input plus output where they do not. */
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** Answer tokens over writing time across the replies that have both, so long ones weigh more. */
  averageTokensPerSecond?: number;
  /** The typical wait for a reply's first answer token. */
  medianTtftMs?: number;
  /** Finished replies with a time, pictures and videos included. */
  timedReplies: number;
  /** The typical time from sending to the finished reply. */
  medianReplyMs?: number;
  /** Those times added up. */
  totalReplyMs: number;
  /** What the time of the replies went to, for those it was recorded of. */
  timeSplit?: TimeSplit;
  splitReplies: number;
  /** Across every reply, stopped and failed ones included: their searches were billed too. */
  firecrawlCredits: number;
  /** What is known of the prices of its replies and videos. Undefined when nothing is. */
  cost?: ReplyCost;
  /** Replies whose price isn't known, or only in part, stopped ones included. */
  unpricedReplies: number;
  /** Replies whose price, or what is known of it, is an estimate. */
  estimatedReplies: number;
  /** Whether every price in the total is one. */
  isAllEstimated: boolean;
  /** Stopped or failed before their tokens were reported, so the totals miss them. */
  uncountedReplies: number;
}

/** A picture or video that was made, which costs money even when nothing says how much. */
export const isMadeMedia = ({ type, video_url }: StatsMessage) =>
  type === 'image_url' || video_url?.status === 'ready' || video_url?.status === 'expired';

/** Stopped, failed or still being written. */
export const hasEndedEarly = ({
  cancelled,
  finishReason,
  requestState,
}: StatsMessage['metadata']) => Boolean(cancelled || finishReason === 'error' || requestState);

/** How long a finished reply took. A stopped or failed one says nothing about how long they take. */
export const getReplyMs = (metadata: StatsMessage['metadata']) =>
  hasEndedEarly(metadata) ? undefined : metadata.timing?.totalMs;

/** What a finished reply's time went to. */
export const getTimeSplit = (metadata: StatsMessage['metadata']): TimeSplit | undefined => {
  const total = getReplyMs(metadata);
  const { thinkingMs, toolsMs, writingMs } = metadata.timing ?? {};
  if (total === undefined || thinkingMs === undefined) return undefined;
  if (toolsMs === undefined || writingMs === undefined) return undefined;
  const waiting = Math.max(0, total - thinkingMs - toolsMs - writingMs);
  return { waiting, thinking: thinkingMs, tools: toolsMs, writing: writingMs };
};

/** A reply's answer tokens and the time it took to write them, without what tools took. */
export const getWriting = (message: StatsMessage) => {
  const { usage, requests = [] } = message.metadata;
  const split = getTimeSplit(message.metadata);
  if (!split) return getUnsplitWriting(message);
  const step = { thinkingMs: split.thinking, writingMs: split.writing };
  const answers = (
    requests.length
      ? requests
      : // One the app's own server made, a single request without tools.
        [{ ...usage, answerMs: getOutputMs(step, usage?.reasoningTokens) }]
  ).filter(({ answerMs }) => answerMs !== undefined);
  const tokens = answers.reduce(
    (total, { outputTokens = 0, reasoningTokens = 0 }) => total + outputTokens - reasoningTokens,
    0
  );
  const ms = answers.reduce((total, { answerMs = 0 }) => total + answerMs, 0);
  return tokens > 0 && ms > 0 ? { tokens, ms } : undefined;
};

/** Of replies from before their time was split: only one that a single request wrote without tools. */
const getUnsplitWriting = ({ metadata, pythonRuns, searchQueries, sources }: StatsMessage) => {
  const { usage, timing, requests = [] } = metadata;
  const totalMs = getReplyMs(metadata);
  if (totalMs === undefined || timing?.ttftMs === undefined) return undefined;
  if (requests.length > 1) return undefined;
  if (pythonRuns?.length || searchQueries?.length || sources?.length) return undefined;
  if (requests.some(({ actions }) => actions.some((action) => action !== 'answer')))
    return undefined;
  const tokens = (usage?.outputTokens ?? 0) - (usage?.reasoningTokens ?? 0);
  const ms = totalMs - timing.ttftMs;
  return tokens > 0 && ms >= MIN_WRITING_MS ? { tokens, ms } : undefined;
};

/** Whether a reply was stopped or failed before its tokens were reported. */
export const isUncounted = ({ role, type = 'text', metadata }: StatsMessage) =>
  role === 'assistant' &&
  type === 'text' &&
  !metadata.usage &&
  Boolean(metadata.cancelled || ['failed', 'interrupted'].includes(metadata.requestState ?? ''));

/** Some providers report cached or thinking tokens that are more than what they'd be part of. */
export const partOf = (part: number | undefined, whole: number | undefined) =>
  part !== undefined && whole !== undefined && part <= whole ? part : undefined;

/** What is known of a reply's price, a video's included. */
export const getMessagePrice = ({
  metadata,
  video_url,
}: Pick<StatsMessage, 'metadata' | 'video_url'>): ReplyPrice =>
  video_url?.cost !== undefined ? { cost: { usd: video_url.cost } } : getReplyPrice(metadata);

/** Whether a reply cost something that isn't known, or only in part. */
export const isUnpriced = (message: StatsMessage) => {
  const { cost, usage, requests } = message.metadata;
  if (message.role !== 'assistant' || cost || message.video_url?.cost !== undefined) return false;
  return Boolean(usage || requests?.length || isMadeMedia(message));
};

/** Totals for a chat's replies. */
export const getThreadStats = (messages: StatsMessage[]): ThreadStats => {
  const replies = messages.filter(({ role, metadata }) => role === 'assistant' && metadata.usage);
  const sum = (
    pick: (usage: NonNullable<StatsMessage['metadata']['usage']>) => number | undefined
  ) => replies.reduce((total, { metadata }) => total + (pick(metadata.usage!) ?? 0), 0);

  const ttfts = replies.flatMap(({ metadata: { timing, cancelled } }) =>
    cancelled ? [] : (timing?.ttftMs ?? [])
  );
  const writing = replies.flatMap((message) => getWriting(message) ?? []);
  const answerTokens = writing.reduce((total, { tokens }) => total + tokens, 0);
  const writingMs = writing.reduce((total, { ms }) => total + ms, 0);

  const replyTimes = messages.flatMap(({ role, metadata }) =>
    role === 'assistant' ? (getReplyMs(metadata) ?? []) : []
  );

  const splits = messages.flatMap(({ role, metadata }) =>
    role === 'assistant' ? (getTimeSplit(metadata) ?? []) : []
  );

  const costs = messages.flatMap((message) =>
    message.role === 'assistant' ? (getMessagePrice(message).cost ?? []) : []
  );

  const estimatedReplies = costs.filter(({ isEstimate }) => isEstimate).length;

  return {
    cost: costs.length
      ? {
          usd: costs.reduce((total, { usd }) => total + usd, 0),
          ...(estimatedReplies > 0 && { isEstimate: true as const }),
        }
      : undefined,
    unpricedReplies: messages.filter(isUnpriced).length,
    estimatedReplies,
    isAllEstimated: estimatedReplies > 0 && estimatedReplies === costs.length,
    uncountedReplies: messages.filter(isUncounted).length,
    totalTokens: sum(
      ({ totalTokens, inputTokens, outputTokens }) =>
        totalTokens ?? (inputTokens ?? 0) + (outputTokens ?? 0)
    ),
    inputTokens: sum(({ inputTokens }) => inputTokens),
    cachedInputTokens: sum(({ cachedInputTokens, inputTokens }) =>
      partOf(cachedInputTokens, inputTokens)
    ),
    outputTokens: sum(({ outputTokens }) => outputTokens),
    reasoningTokens: sum(({ reasoningTokens, outputTokens }) =>
      partOf(reasoningTokens, outputTokens)
    ),
    averageTokensPerSecond: writingMs > 0 ? answerTokens / (writingMs / 1000) : undefined,
    medianTtftMs: median(ttfts),
    timedReplies: replyTimes.length,
    medianReplyMs: median(replyTimes),
    totalReplyMs: replyTimes.reduce((total, ms) => total + ms, 0),
    ...(splits.length > 0 && {
      timeSplit: splits.reduce((total, split) => ({
        waiting: total.waiting + split.waiting,
        thinking: total.thinking + split.thinking,
        tools: total.tools + split.tools,
        writing: total.writing + split.writing,
      })),
    }),
    splitReplies: splits.length,
    firecrawlCredits: messages.reduce(
      (total, { metadata }) => total + (metadata.firecrawlCredits ?? 0),
      0
    ),
  };
};

const EXACT = {};
const COMPACT = { notation: 'compact', maximumFractionDigits: 1 } as const;
const exact = new Intl.NumberFormat('en-US', EXACT);
const compact = new Intl.NumberFormat('en-US', COMPACT);

/** How `formatTokens` writes a count, for figures that roll. */
export const getTokenFormat = (tokens: number) => (tokens < 10_000 ? EXACT : COMPACT);

/** Exact below 10,000, then compact: 1,240 and 12.4K. */
export const formatTokens = (tokens: number) =>
  (getTokenFormat(tokens) === EXACT ? exact : compact).format(tokens);

/** 486,200, however long. */
export const formatExactTokens = (tokens: number) => exact.format(tokens);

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

/** 850ms, 1.2s, 3m 15s, 1h 4m. One that still runs starts at 0.1s, as milliseconds would jump. */
export const formatDuration = (ms: number, isRunning = false) => {
  if (ms < 1000 && !isRunning) return `${Math.round(ms)}ms`;
  // From here on, one decimal would round up to 60.0s.
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
