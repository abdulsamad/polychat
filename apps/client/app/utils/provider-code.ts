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

/** The code for a request that is about to go out. */
export const getProviderCode = async (signal?: AbortSignal) => {
  const code = await untilAborted(
    loadProviderCode().catch((cause) => {
      throw new ProviderCodeError({ cause });
    }),
    signal
  );
  if (!code) throw signal?.reason;
  return code;
};

/**
 * Waits until they are here, so that a reply's time starts after. A failure is left for the request
 * to report.
 */
export const waitForProviderCode = (signal?: AbortSignal) =>
  untilAborted(
    loadProviderCode().then(
      () => undefined,
      () => undefined
    ),
    signal
  );

/** Before anyone needs them: a tab left open through a deploy could no longer get them. */
export const preloadProviderCode = () => {
  const load = () => void waitForProviderCode();
  if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 5000 });
  else setTimeout(load, 1000);
};
