/**
 * Whether there is no connection. Some computers, as with certain VPNs, say so while online, which
 * would refuse every message: a file of this site that arrives proves them wrong. They say nothing
 * more when the connection then does go, so it is checked for as long as they say offline.
 */
let offline = typeof navigator !== 'undefined' && navigator.onLine === false;
const listeners = new Set<() => void>();

const CHECK_EVERY_MS = 15_000;
const CHECK_LIMIT_MS = 10_000;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastCheck = 0;

const set = (next: boolean) => {
  if (offline === next) return;
  offline = next;
  listeners.forEach((listener) => listener());
};

const canReachSite = async () => {
  try {
    // The service worker answers nothing at this address, so only the network can.
    const { ok } = await fetch('/robots.txt', {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECK_LIMIT_MS),
    });
    return ok;
  } catch {
    return false;
  }
};

const stopChecking = () => {
  clearTimeout(timer);
  lastCheck += 1;
};

const checkConnection = async () => {
  stopChecking();
  if (navigator.onLine) return;
  const check = lastCheck;
  const isReached = await canReachSite();
  if (check !== lastCheck) return;
  set(!isReached);
  timer = setTimeout(() => void checkConnection(), CHECK_EVERY_MS);
};

export const isOffline = () => offline;

export const onConnectionChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    stopChecking();
    set(false);
  });
  window.addEventListener('offline', () => {
    set(true);
    void checkConnection();
  });
  window.addEventListener('focus', () => void checkConnection());
  if (offline) void checkConnection();
}
