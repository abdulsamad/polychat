import { useEffect, useState } from 'react';
import { useClerk } from '@clerk/react-router';

import { useOfflineAccount } from '@/hooks/useAccount';
import { useIsOffline } from '@/hooks/useIsOffline';

/** A short drop-out isn't worth a message. */
const SHOW_AFTER_MS = 1000;

/** Whether the app waited for sign-in offline since the page loaded, on any of its pages. */
let wasOffline = false;

/**
 * Why sign-in can't load, where the chats wait for it: nobody is known to have used this browser before.
 * Nothing once it has loaded, or once an account stands in for it.
 */
export const useConnectionProblem = () => {
  const clerk = useClerk();
  const isOffline = useIsOffline();
  const hasAccount = Boolean(useOfflineAccount());
  // At once where it was already known, as after a change of page or in the phone's sidebar.
  const [isOfflineShown, setIsOfflineShown] = useState(isOffline && wasOffline);

  useEffect(() => {
    if (!isOffline) return;
    if (!clerk.loaded && !hasAccount) wasOffline = true;
    const timer = setTimeout(() => setIsOfflineShown(true), SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setIsOfflineShown(false);
    };
  }, [clerk, hasAccount, isOffline]);

  const isWaiting = !clerk.loaded && !hasAccount;
  const isBackOnline = isWaiting && !isOffline && wasOffline;
  let problem: 'offline' | 'unreachable' | undefined;
  if (isWaiting && isOffline && isOfflineShown) problem = 'offline';
  // Not on the way back online, when Clerk's failure is from before.
  else if (isWaiting && !isOffline && !isBackOnline && clerk.status === 'error') {
    problem = 'unreachable';
  }
  return { problem, isBackOnline };
};
