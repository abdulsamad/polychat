import { useEffect, useState, useSyncExternalStore } from 'react';
import { useClerk } from '@clerk/react-router';

/** A short drop-out isn't worth a message. */
const SHOW_AFTER_MS = 1000;

const onConnectionChange = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** Whether the app waited for sign-in offline since the page loaded, on any of its pages. */
let wasOffline = false;

/** Why sign-in can't load, which the chats wait for. Nothing once it has loaded. */
export const useConnectionProblem = () => {
  const clerk = useClerk();
  const isOffline = useSyncExternalStore(
    onConnectionChange,
    () => !navigator.onLine,
    () => false
  );
  // At once where it was already known, as after a change of page or in the phone's sidebar.
  const [isOfflineShown, setIsOfflineShown] = useState(isOffline && wasOffline);

  useEffect(() => {
    if (!isOffline) return;
    if (!clerk.loaded) wasOffline = true;
    const timer = setTimeout(() => setIsOfflineShown(true), SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setIsOfflineShown(false);
    };
  }, [clerk, isOffline]);

  const isWaiting = !clerk.loaded;
  const isBackOnline = isWaiting && !isOffline && wasOffline;
  let problem: 'offline' | 'unreachable' | undefined;
  if (isWaiting && isOffline && isOfflineShown) problem = 'offline';
  // Not on the way back online, when Clerk's failure is from before.
  else if (isWaiting && !isOffline && !isBackOnline && clerk.status === 'error') {
    problem = 'unreachable';
  }
  return { problem, isBackOnline };
};
