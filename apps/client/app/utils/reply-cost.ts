import type { ChatResponseMetadata, modelProviderType } from 'utils';
import { resultCost } from './compare-metrics';
import { loadPriceTable, resolveModelPrice, type ModelPrice } from './model-pricing';

/** What a reply cost the person, saved with it so later price changes leave it alone. */
export interface ReplyCost {
  usd: number;
  /** Worked out from tokens and public prices, not reported by the provider. */
  isEstimate?: true;
}

/** How long after a request a reply may still wait for the price list. */
const PRICE_WAIT_MS = 10_000;

/** The public price for a reply's estimate. OpenRouter reports the real cost, so it needs none. */
export const loadReplyPrice = async (
  model: string,
  provider: modelProviderType
): Promise<ModelPrice | undefined> => {
  if (provider === 'openrouter') return undefined;
  if (provider === 'ollama') return resolveModelPrice({}, model, provider);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), PRICE_WAIT_MS);
  });
  const price = loadPriceTable()
    .then((table) => resolveModelPrice(table, model, provider))
    .catch(() => undefined);
  return Promise.race([price, tooLate]).finally(() => clearTimeout(timer));
};

/** Undefined when it isn't known, which is never the same as free. */
export const getReplyCost = (
  {
    usage,
    costUsd,
    hasUnpricedPicture,
  }: Pick<ChatResponseMetadata, 'usage' | 'costUsd' | 'hasUnpricedPicture'>,
  { isHosted, price }: { isHosted: boolean; price?: ModelPrice }
): ReplyCost | undefined => {
  if (isHosted) return { usd: 0 };
  // The text alone would pass for the whole price, and pictures cost the most.
  if (hasUnpricedPicture) return undefined;
  const cost = resultCost({ usage, costUsd }, price);
  if (!cost) return undefined;
  return cost.isEstimate && cost.usd > 0 ? { usd: cost.usd, isEstimate: true } : { usd: cost.usd };
};

const SMALL = {
  style: 'currency',
  currency: 'USD',
  minimumSignificantDigits: 2,
  maximumSignificantDigits: 2,
} as const;
const LARGE = { style: 'currency', currency: 'USD' } as const;
const small = new Intl.NumberFormat('en-US', SMALL);
const large = new Intl.NumberFormat('en-US', LARGE);

/** How `formatReplyCost` writes a price, for figures that roll. */
export const getCostFormat = (usd: number) => (usd < 1 ? SMALL : LARGE);

/** Free, $0.0012, ~$0.012 for an estimate, or $1.23. */
export const formatReplyCost = ({ usd, isEstimate }: ReplyCost) =>
  usd === 0
    ? 'Free'
    : `${isEstimate ? '~' : ''}${(getCostFormat(usd) === SMALL ? small : large).format(usd)}`;
