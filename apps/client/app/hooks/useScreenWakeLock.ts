import { useEffect } from 'react';

/**
 * Keeps the screen on while `active`, so a phone does not lock and suspend the page mid-task.
 * The browser drops the lock when the page is hidden, so it is taken again on return. Where the
 * API is missing or the lock is refused (low battery, for one), nothing changes.
 */
const useScreenWakeLock = (active: boolean) => {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | undefined;
    let pending = false;
    let done = false;

    // One request at a time, so a quick hide and return never takes a second lock that cleanup
    // would not know to release.
    const request = async () => {
      if (pending || document.visibilityState !== 'visible' || (sentinel && !sentinel.released))
        return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (done) void next.release();
        else sentinel = next;
      } catch {
        // Refused: the task still runs, the screen may just lock.
      } finally {
        pending = false;
      }
    };

    void request();
    const onVisibilityChange = () => void request();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void sentinel?.release();
    };
  }, [active]);
};

export default useScreenWakeLock;
