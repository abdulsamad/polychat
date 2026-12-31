import { untilAborted } from './project-files';

let loading: Promise<typeof import('./byok-providers')> | undefined;

/** The providers' libraries, too large for the first load. */
export const loadProviderCode = (load = () => import('./byok-providers')) =>
  (loading ??= load().catch((error) => {
    // Tried again next time.
    loading = undefined;
    throw error;
  }));

/** They couldn't be had, so nothing was sent. */
export class ProviderCodeError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "PolyChat couldn't load what it needs for this, so nothing was sent. Check your connection and try again. If you're online, reload the page.",
      options
    );
  }
}

const orExplain = <T>(loading: Promise<T>) =>
  loading.catch((cause) => {
    throw new ProviderCodeError({ cause });
  });

/** The code for a request that is about to go out. */
export const getProviderCode = async (signal?: AbortSignal) => {
  signal?.throwIfAborted();
  const code = await untilAborted(orExplain(loadProviderCode()), signal);
  if (!code) throw signal?.reason;
  return code;
};

/**
 * Waits until they are here or Stop is pressed, so that a reply's time starts after. Tries twice, as
 * the first may be the load from the page's start, already failing.
 */
export const waitForProviderCode = async (signal?: AbortSignal) => {
  if (signal?.aborted) return;
  await untilAborted(orExplain(loadProviderCode().catch(() => loadProviderCode())), signal);
};

/** Before anyone needs them: a tab left open through a deploy could no longer get them. */
export const preloadProviderCode = () => {
  const load = () => void loadProviderCode().catch(() => {});
  if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 5000 });
  else setTimeout(load, 1000);
};
