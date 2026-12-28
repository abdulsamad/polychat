/**
 * Whether browsers keep the app's own files, so it opens without a connection. This is the off switch:
 * with `false`, the next deploy's /sw.js removes itself and those files from every browser. Keep that
 * file deployed, as a browser only learns of it there. The build reads this too, so import nothing.
 */
export const isOfflineAppOn = true;

/** Lets the service worker (see `offline-build.ts`) keep the files, once the page has loaded. */
export const keepAppFiles = () => {
  if (!isOfflineAppOn || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const register = () => {
    // Refused in some private windows. The app works the same without it.
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .catch((error) => console.warn('PolyChat will not open offline', error));
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
};
