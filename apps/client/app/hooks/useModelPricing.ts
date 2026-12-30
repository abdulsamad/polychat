import { useCallback, useEffect, useState } from 'react';

import type { modelProviderType } from 'utils';
import { loadPriceTable, resolveModelPrice, type PriceTable } from '@/utils/model-pricing';

/** Public model prices for cost estimates. Until they load (or if they fail) no price resolves. */
const useModelPricing = (isNeeded = true) => {
  const [table, setTable] = useState<PriceTable | null>(null);

  useEffect(() => {
    if (!isNeeded) return;
    let active = true;
    loadPriceTable()
      .then((prices) => {
        if (active) setTable(prices);
      })
      .catch((error) => {
        console.warn('Model prices are unavailable; cost estimates are hidden.', error);
      });
    return () => {
      active = false;
    };
  }, [isNeeded]);

  const getPrice = useCallback(
    (model: string, provider: modelProviderType) =>
      table ? resolveModelPrice(table, model, provider) : undefined,
    [table]
  );

  return { getPrice, prices: table, hasPrices: table !== null };
};

export default useModelPricing;
