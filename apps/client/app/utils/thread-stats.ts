import { median } from '@/utils/compare-metrics';

/** What stats need from a message. */
export interface StatsMessage {
  role: 'user' | 'assistant';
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
    firecrawlCredits?: number;
  };
}

export interface ThreadStats {
  /** Replies that reported usage or used Firecrawl credits. */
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
  /** Across every reply, stopped and failed ones included: their searches were billed too. */
  firecrawlCredits: number;
}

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

  return {
    replies: messages.filter(
      ({ role, metadata }) => role === 'assistant' && (metadata.usage || metadata.firecrawlCredits)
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

/** A chat's tokens, or its credits when its replies were all stopped before using any tokens. */
export const formatUsageTotal = ({
  totalTokens,
  firecrawlCredits,
}: Pick<ThreadStats, 'totalTokens' | 'firecrawlCredits'>) =>
  totalTokens > 0 || !firecrawlCredits
    ? `${formatTokens(totalTokens)} tokens`
    : `${formatTokens(firecrawlCredits)} Firecrawl ${firecrawlCredits === 1 ? 'credit' : 'credits'}`;

/** Whole numbers, with one decimal below 10: 48 tok/s, 7.5 tok/s. */
export const formatSpeed = (tokensPerSecond: number) =>
  `${tokensPerSecond < 10 ? tokensPerSecond.toFixed(1) : Math.round(tokensPerSecond)} tok/s`;

/** Seconds with one decimal, milliseconds under a second: 850ms, 1.2s. */
export const formatDuration = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
