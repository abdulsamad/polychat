import { videoPricePerSecond } from 'utils';

import type { ModelOption } from '@/hooks/useByokModelAvailability';

const formatRate = (usd: number) => `$${usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2)}/s`;

/**
 * Video models with their price per second at these settings. A model without a price cannot be
 * estimated, and nothing renders without an estimate, so it is listed last and cannot be picked.
 */
export const withVideoPrices = (
  models: readonly ModelOption[],
  settings: { resolution: string; generateAudio: boolean }
): ModelOption[] => {
  const priced: ModelOption[] = [];
  const unpriced: ModelOption[] = [];
  for (const model of models) {
    const skus = model.videoCapabilities?.pricingSkus;
    const price = videoPricePerSecond(skus, settings);
    if (price.usd !== undefined) {
      priced.push({ ...model, note: formatRate(price.usd) });
      continue;
    }
    const silentPrice = settings.generateAudio
      ? videoPricePerSecond(skus, { ...settings, generateAudio: false }).usd
      : undefined;
    unpriced.push({
      ...model,
      disabled: true,
      note: /video token/.test(price.reason)
        ? 'Priced per token'
        : silentPrice !== undefined
          ? 'No price with audio'
          : /publishes no price for/.test(price.reason)
            ? `No ${settings.resolution} price`
            : 'No price',
    });
  }
  return [...priced, ...unpriced];
};
