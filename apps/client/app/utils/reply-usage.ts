import { formatReplyPrice, type ReplyPrice, type SavedReplyRequest } from '@/utils/reply-requests';
import {
  formatDuration,
  formatExactTokens,
  getMessagePrice,
  getReplyMs,
  getTimeSplit,
  getWriting,
  isMadeMedia,
  isUncounted,
  partOf,
  type StatsMessage,
  type ThreadStats,
  type TimeSplit,
} from '@/utils/thread-stats';
import { getPromptName } from '@/utils/prompt-name';

/** Tokens as reported. Cached ones are part of the input, and thinking is part of the output. */
export interface TokenSplit {
  total?: number;
  input?: number;
  cached?: number;
  output?: number;
  thinking?: number;
  /** Thinking that is more than the output, so it can't be part of it. */
  thinkingApart?: number;
  /** In the provider's total, but in neither input nor output. */
  other: number;
}

export const getTokenSplit = ({
  inputTokens: input,
  outputTokens: output,
  totalTokens,
  cachedInputTokens,
  reasoningTokens,
}: NonNullable<StatsMessage['metadata']['usage']>): TokenSplit => {
  const named = (input ?? 0) + (output ?? 0);
  const thinking = partOf(reasoningTokens, output);
  const total = totalTokens ?? (input !== undefined && output !== undefined ? named : undefined);
  return {
    total,
    input,
    cached: partOf(cachedInputTokens, input),
    output,
    thinking,
    ...(reasoningTokens && thinking === undefined && { thinkingApart: reasoningTokens }),
    other: Math.max(0, (total ?? 0) - named),
  };
};

/** The same for a chat, whose sums can't tell a missing number from none. */
export const getChatTokens = (
  stats: Pick<
    ThreadStats,
    'totalTokens' | 'inputTokens' | 'cachedInputTokens' | 'outputTokens' | 'reasoningTokens'
  >
) =>
  getTokenSplit({
    inputTokens: stats.inputTokens || undefined,
    outputTokens: stats.outputTokens || undefined,
    totalTokens: stats.totalTokens,
    cachedInputTokens: stats.cachedInputTokens || undefined,
    reasoningTokens: stats.reasoningTokens || undefined,
  });

/**
 * Whole percentages that add up to 100. A tiny share is "under 1%", never 0%, and what it leaves
 * is "over 99%", never all of it.
 */
export const toPercents = (parts: readonly number[]) => {
  const sum = parts.reduce((total, part) => total + part, 0);
  if (!sum) return parts.map(() => '0%');
  const exact = parts.map((part) => (part / sum) * 100);
  const whole = exact.map(Math.floor);
  const byRemainder = exact
    .map((share, at) => ({ at, rest: share - whole[at] }))
    .sort((a, b) => b.rest - a.rest);
  const missing = 100 - whole.reduce((total, share) => total + share, 0);
  for (const { at } of byRemainder.slice(0, missing)) whole[at] += 1;
  return exact.map((share, at) => {
    if (share > 0 && share < 1) return 'under 1%';
    if (share > 99 && share < 100) return 'over 99%';
    return `${whole[at]}%`;
  });
};

export interface ReplyUsage {
  tokens?: TokenSplit;
  /** Unset where there is none to know, such as a stopped reply that finished no request. */
  price?: ReplyPrice;
  /** From sending to the finished reply. */
  ms?: number;
  /** The part of it before the answer's first word. */
  firstWordMs?: number;
  /** What that time went to. Unset for older replies. */
  timeSplit?: TimeSplit;
  /** Without the time of tools, or unset for an older reply that ran some. */
  tokensPerSecond?: number;
  credits?: number;
  requests: readonly SavedReplyRequest[];
}

/** What is known of what a reply used, or undefined when that is nothing. */
export const getReplyUsage = (message: StatsMessage): ReplyUsage | undefined => {
  if (message.role !== 'assistant' || message.metadata.requestState === 'streaming') return;
  const { usage, timing, requests = [], firecrawlCredits, cost } = message.metadata;
  const ms = getReplyMs(message.metadata);
  const ttftMs = ms === undefined ? undefined : timing?.ttftMs;
  const firstWordMs = ttftMs !== undefined && ms !== undefined && ttftMs < ms ? ttftMs : undefined;
  const isPriced =
    usage ||
    cost ||
    requests.length ||
    message.video_url?.cost !== undefined ||
    isMadeMedia(message);

  if (!isPriced && ms === undefined && !firecrawlCredits) return;

  const writing = getWriting(message);
  const timeSplit = getTimeSplit(message.metadata);
  return {
    ...(usage && { tokens: getTokenSplit(usage) }),
    ...(isPriced && { price: getMessagePrice(message) }),
    ms,
    firstWordMs,
    ...(timeSplit && { timeSplit }),
    ...(writing && { tokensPerSecond: writing.tokens / (writing.ms / 1000) }),
    credits: firecrawlCredits || undefined,
    requests,
  };
};

/** A price that stands without its name beside it. */
export const describePrice = (price: ReplyPrice | undefined) =>
  price?.cost ? formatReplyPrice(price) : 'Price unknown';

export const describeTokens = ({ total, input, output }: TokenSplit) => {
  if (total !== undefined) return `${formatExactTokens(total)} tokens`;
  if (input !== undefined) return `${formatExactTokens(input)} input tokens`;
  if (output !== undefined) return `${formatExactTokens(output)} output tokens`;
  return 'Tokens not reported';
};

/** The one thing to say under the reply: its tokens, or without any, the first other thing known. */
export const describeReplyUsage = (
  { tokens, price, ms, credits }: Pick<ReplyUsage, 'tokens' | 'price' | 'ms' | 'credits'>,
  hasPrice = true
) => {
  if (tokens) return describeTokens(tokens);
  if (hasPrice && price?.cost) return formatReplyPrice(price);
  if (ms !== undefined) return formatDuration(ms);
  if (credits) return `${formatExactTokens(credits)} ${credits === 1 ? 'credit' : 'credits'}`;
  return hasPrice ? describePrice(price) : undefined;
};

export interface ListedReply extends ReplyUsage {
  id: string;
  model?: string;
  /** Its place among all the chat's replies, those that nothing is known of included. */
  position: number;
  /** The first line of what was asked, or the name of a file sent without words. */
  question: string;
  isPictureUncounted: boolean;
  /** Stopped or failed before its tokens were reported. */
  isUncounted: boolean;
  hadMemories: boolean;
}

type ListedMessage = StatsMessage & {
  id: string;
  content: string;
  imageAttachments?: { name: string }[];
};

/** Every reply that used something, in the chat's order, by the question it answers. */
export const listReplyUsage = (messages: readonly ListedMessage[]): ListedReply[] => {
  let asked: ListedMessage | undefined;
  let position = 0;
  return messages.flatMap((message) => {
    if (message.role === 'user') asked = message;
    else position += 1;
    const usage = getReplyUsage(message);
    if (!usage) return [];
    return {
      ...usage,
      id: message.id,
      model: message.metadata.model,
      position,
      question:
        getPromptName(asked?.content ?? '') ?? asked?.imageAttachments?.[0]?.name ?? 'Reply',
      isPictureUncounted: Boolean(message.metadata.imageUsageUnreported),
      isUncounted: isUncounted(message),
      hadMemories: Boolean(message.metadata.hadMemories),
    };
  });
};

/** The newest of equals. Undefined with nothing to compare, or while one of unknown price could be it. */
export const findMostExpensive = (replies: readonly ListedReply[]) => {
  if (replies.some(({ price }) => price && (!price.cost || price.isPartial))) return undefined;
  const paid = replies.filter(({ price }) => price?.cost?.usd);
  if (paid.length < 2) return undefined;
  return paid.reduce((top, reply) =>
    reply.price!.cost!.usd >= top.price!.cost!.usd ? reply : top
  );
};

export type ReplyMeasure = 'price' | 'time' | 'tokens';
export type ReplyOrder = 'newest' | ReplyMeasure;

/** Undefined when it isn't known, which is never the same as 0. */
export const getMeasure = ({ price, ms, tokens }: ListedReply, measure: ReplyMeasure) => {
  if (measure === 'price') return price?.cost?.usd;
  return measure === 'time' ? ms : tokens?.total;
};

/** The newest first, or those with the most first and those that nothing is known of last. */
export const sortReplies = (replies: readonly ListedReply[], order: ReplyOrder) => {
  const newest = [...replies].reverse();
  if (order === 'newest') return newest;
  return newest.sort((a, b) => (getMeasure(b, order) ?? -1) - (getMeasure(a, order) ?? -1));
};

interface CountedChat<Message> {
  threadId?: string;
  messages: readonly Message[];
}

/**
 * The messages to count while replies are on their way. A reply that is asked for again leaves the
 * chat at once: the figures stay as they were until the next reply is there, and move once.
 */
export const holdReplacedReplies = <Message extends Pick<ListedMessage, 'id' | 'role'>>(
  live: CountedChat<Message> & { isReplying: boolean },
  counted?: CountedChat<Message>
): CountedChat<Message> => {
  const { threadId, messages, isReplying } = live;
  if (!isReplying || !counted || counted.threadId !== threadId) return { threadId, messages };
  const getReplyIds = (from: readonly Message[]) =>
    new Set(from.flatMap(({ id, role }) => (role === 'assistant' ? id : [])));
  const [now, before] = [getReplyIds(messages), getReplyIds(counted.messages)];
  // Asking again takes replies off the end. One gone from between others was deleted.
  const ids = [...before];
  const firstGone = ids.findIndex((id) => !now.has(id));
  const isReplaced = firstGone >= 0 && !ids.slice(firstGone).some((id) => now.has(id));
  const isNew = [...now].some((id) => !before.has(id));
  return isReplaced && !isNew ? counted : { threadId, messages };
};
