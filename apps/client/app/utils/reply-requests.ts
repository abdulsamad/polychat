import type { ReplyRequest, RequestAction } from 'utils';
import type { ModelPrice } from './model-pricing';
import { formatReplyCost, getReplyCost, type ReplyCost } from './reply-cost';

/** A request as it is saved with its reply. */
export interface SavedReplyRequest extends ReplyRequest {
  /** Missing when the price isn't known, as in `metadata.cost`. */
  cost?: ReplyCost;
}

/** The AI SDK makes one up when the provider sends none, and no provider's logs know it. */
const isProviderId = (id: string | undefined) => Boolean(id && !id.startsWith('aitxt-'));

export const toSavedRequest = (
  { id, ...request }: ReplyRequest,
  { costUsd, price }: { costUsd?: number; price?: ModelPrice }
): SavedReplyRequest => {
  const cost = getReplyCost(
    { usage: request, costUsd, hasUnpricedPicture: request.actions.includes('picture') },
    { isHosted: false, price }
  );
  return { ...request, ...(isProviderId(id) && { id }), ...(cost && { cost }) };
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
