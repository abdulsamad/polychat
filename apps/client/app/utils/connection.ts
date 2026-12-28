/**
 * Whether there is no connection. Some computers, as with certain VPNs, say so while online, which
 * would refuse every message: a file of this site that arrives proves them wrong.
 */
let offline = typeof navigator !== 'undefined' && navigator.onLine === false;
const listeners = new Set<() => void>();

const set = (next: boolean) => {
  if (offline === next) return;
  offline = next;
  listeners.forEach((listener) => listener());
};

const checkConnection = async () => {
  try {
    // The service worker answers nothing at this address, so only the network can.
    const { ok } = await fetch('/robots.txt', { method: 'HEAD', cache: 'no-store' });
    if (ok && !navigator.onLine) set(false);
  } catch {
    // It is right.
  }
};

export const isOffline = () => offline;

export const onConnectionChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => set(false));
  window.addEventListener('offline', () => {
    set(true);
    void checkConnection();
  });
  if (offline) void checkConnection();
}
