import { useEffect, useState } from 'react';

/** How long one reply may keep the screen on: a stuck image request has no time limit of its own. */
export const REPLY_AWAKE_LIMIT_MS = 20 * 60 * 1000;
/** Kept on a little after the end, or the screen could go dark just as the result lands. */
const HOLD_AFTER_MS = 30 * 1000;

/**
 * Keeps the screen on while `active` (at most `limitMs`) and shortly after, so a phone does not
 * lock and suspend the page mid-task. The browser drops the lock when the page is hidden, so it is
 * taken again on return. Where the API is missing or the lock is refused (low battery, for one),
 * nothing changes. A new `task` starts the limit anew, for tasks that overlap.
 */
const useScreenWakeLock = (active: boolean, limitMs?: number, task?: string) => {
  const [isAwake, setIsAwake] = useState(false);
  useEffect(() => {
    if (active) setIsAwake(true);
    const timeLeft = active ? limitMs : HOLD_AFTER_MS;
    if (timeLeft === undefined) return;
    const timer = setTimeout(() => setIsAwake(false), timeLeft);
    return () => clearTimeout(timer);
  }, [active, limitMs, task]);

  useEffect(() => {
    if (!isAwake || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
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
  }, [isAwake]);
};

export default useScreenWakeLock;
