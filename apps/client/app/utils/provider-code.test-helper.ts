import { setTimeout as delay } from 'node:timers/promises';

import { loadProviderCode } from './provider-code';

// Both work only while the code hasn't loaded, as it stays from then on.

/** Every load fails until the returned function is called. */
export const loseProviderCode = () => {
  let isLost = true;
  // Each starts the next before anyone waiting for it can, so nobody gets the real one.
  const loseNext = () => {
    if (!isLost) return;
    loadProviderCode(async () => {
      await delay(5);
      throw new Error('gone');
    }).catch(loseNext);
  };
  loseNext();
  return () => {
    isLost = false;
  };
};

export const SLOW_LOAD_MS = 1000;

/** The load on its way fails, and the next one is slow. */
export const slowProviderCode = () => {
  loadProviderCode(async () => {
    await delay(300);
    throw new Error('gone');
  }).catch(
    () =>
      void loadProviderCode(async () => {
        await delay(SLOW_LOAD_MS);
        return import('./byok-providers');
      })
  );
};
