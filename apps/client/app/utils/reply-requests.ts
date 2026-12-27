import type { ReplyRequest, RequestAction } from 'utils';
import type { ModelPrice } from './model-pricing';
import { getReplyCost, type ReplyCost } from './reply-cost';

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

const actionLabels: Record<RequestAction, string> = {
  python: 'wrote Python',
  search: 'searched the web',
  images: 'searched for pictures',
  read: 'read a page',
  'ask-picture': 'asked for a picture',
  picture: 'made the picture',
  answer: 'wrote the answer',
};

/** What a request did, in words: "Searched the web, wrote the answer". */
export const describeRequest = ({ actions }: Pick<ReplyRequest, 'actions'>) => {
  const text = actions.map((action) => actionLabels[action]).join(', ') || 'worked on the answer';
  return text[0].toUpperCase() + text.slice(1);
};
