import type { ReplyRequest, RequestAction } from 'utils';
import type { ModelPrice } from './model-pricing';
import { formatReplyCost, getReplyCost, type ReplyCost } from './reply-cost';

/** A request as it is saved with its reply. */
export interface SavedReplyRequest extends ReplyRequest {
  /** Missing when the price isn't known, as in `metadata.cost`. */
  cost?: ReplyCost;
  /**
   * How long its answer took to write, thinking included when its tokens can't be told apart. Only
   * of a request that answered without Python or a picture: what is written for a tool can arrive all at
   * once, so its time says nothing.
   */
  answerMs?: number;
}

const ownToolActions: readonly RequestAction[] = ['python', 'ask-picture', 'picture'];

/** An answer can arrive nearly at once, long after it was written. Its time then says nothing. */
export const MIN_WRITING_MS = 300;

/** The time that belongs to the output tokens, less the reported thinking ones. */
export const getOutputMs = (
  { thinkingMs, writingMs }: { thinkingMs: number; writingMs: number },
  reasoningTokens: number | undefined
) => {
  if (writingMs < MIN_WRITING_MS) return undefined;
  // Some providers' missing count comes as 0: the thinking is among the other tokens then.
  return writingMs + (reasoningTokens ? 0 : thinkingMs);
};

export const getAnswerMs = (
  { actions, reasoningTokens }: ReplyRequest,
  step: { thinkingMs: number; writingMs: number }
) =>
  actions.includes('answer') && !actions.some((action) => ownToolActions.includes(action))
    ? getOutputMs(step, reasoningTokens)
    : undefined;

/** The AI SDK makes one up when the provider sends none, and no provider's logs know it. */
const isProviderId = (id: string | undefined) => Boolean(id && !id.startsWith('aitxt-'));

export const toSavedRequest = (
  { id, ...request }: ReplyRequest,
  { costUsd, price, answerMs }: { costUsd?: number; price?: ModelPrice; answerMs?: number }
): SavedReplyRequest => {
  const cost = getReplyCost(
    { usage: request, costUsd, hasUnpricedPicture: request.actions.includes('picture') },
    { isHosted: false, price }
  );
  return {
    ...request,
    ...(isProviderId(id) && { id }),
    ...(cost && { cost }),
    ...(answerMs !== undefined && { answerMs }),
  };
};

export interface ReplyPrice {
  cost?: ReplyCost;
  /** Some of it isn't known: a picture's price, or a request cut off by Stop. */
  isPartial?: true;
}

/** A reply's price, or without one, what those of its requests that have a price add up to. */
export const getReplyPrice = ({
  cost,
  requests = [],
}: {
  cost?: ReplyCost;
  requests?: readonly SavedReplyRequest[];
}): ReplyPrice => {
  if (cost) return { cost };
  const known = requests.flatMap((request) => request.cost ?? []);
  const usd = known.reduce((total, part) => total + part.usd, 0);
  // Free so far says nothing about the rest.
  if (!usd) return {};
  const isEstimate = known.some((part) => part.isEstimate);
  return { cost: { usd, ...(isEstimate && { isEstimate }) }, isPartial: true };
};

/** $0.012, $0.012+ when that isn't all of it, or Unknown. */
export const formatReplyPrice = ({ cost, isPartial }: ReplyPrice) =>
  cost ? `${formatReplyCost(cost)}${isPartial ? '+' : ''}` : 'Unknown';

const actionLabels: Record<RequestAction, string> = {
  python: 'wrote Python',
  search: 'searched the web',
  images: 'searched for pictures',
  read: 'read a page',
  'search-project': 'searched this project',
  'read-passage': 'read more of this project',
  'ask-picture': 'asked for a picture',
  picture: 'made the picture',
  answer: 'wrote the answer',
};

/** What a request did, in words: "Searched the web, wrote the answer". */
export const describeRequest = ({ actions }: Pick<ReplyRequest, 'actions'>) => {
  const text = actions.map((action) => actionLabels[action]).join(', ') || 'worked on the answer';
  return text[0].toUpperCase() + text.slice(1);
};
