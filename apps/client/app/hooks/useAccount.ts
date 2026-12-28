import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth as useClerkAuth, useClerk, useUser as useClerkUser } from '@clerk/react-router';
import { toast } from 'sonner';

import { useIsOffline } from '@/hooks/useIsOffline';
import {
  endOfflineAccount,
  getOfflineAccount,
  isSignInRetrying,
  onOfflineAccountChange,
  rememberAccount,
  setSignInRetrying,
  startOfflineAccount,
} from '@/utils/offline-account';

/*
 * Who is here. The app asks this file and never Clerk itself, or chats would not open offline: while
 * Clerk can't load, these answer with the account that was last here (`utils/offline-account.ts`).
 */

const getNone = () => null;
const getFalse = () => false;

/** The account standing in for sign-in, or null. */
export const useOfflineAccount = () =>
  useSyncExternalStore(onOfflineAccountChange, getOfflineAccount, getNone);

type ClerkUser = ReturnType<typeof useClerkUser>;
type ClerkAuth = ReturnType<typeof useClerkAuth>;

/** As Clerk's, but a stand-in has only an id: no name, address or picture. */
export const useUser = (): ClerkUser => {
  const real = useClerkUser();
  const offline = useOfflineAccount();
  const standIn = useMemo(() => {
    if (!offline) return null;
    const user = offline.userId
      ? { id: offline.userId, fullName: null, firstName: null, imageUrl: '', emailAddresses: [] }
      : null;
    return { isLoaded: true, isSignedIn: Boolean(user), user } as unknown as ClerkUser;
  }, [offline]);
  return real.isLoaded || !standIn ? real : standIn;
};

const refuseToken = async (): Promise<string | null> => {
  throw new Error("Free models can't reply until sign-in can be reached.");
};

export const useAuth = (): ClerkAuth => {
  const real = useClerkAuth();
  const offline = useOfflineAccount();
  if (real.isLoaded || !offline) return real;
  return {
    ...real,
    isLoaded: true,
    isSignedIn: Boolean(offline.userId),
    userId: offline.userId,
    // Clerk's own would wait without end.
    getToken: refuseToken,
  } as unknown as ClerkAuth;
};

/** Goes to sign-in. Clerk would keep the press and leave the page once it has loaded, so not then. */
export const useSignIn = () => {
  const clerk = useClerk();
  return useCallback(() => {
    if (!clerk.loaded) {
      toast.info("Sign-in can't be reached right now. Try again when you're back online.", {
        id: 'sign-in-unreachable',
      });
      return;
    }
    void clerk.redirectToSignIn();
  }, [clerk]);
};

/** Asks Clerk to load again. It never does by itself once it has given up. */
const askAgain = async (clerk: unknown) => {
  const { getEntryChunks } = clerk as { getEntryChunks?: () => Promise<void> };
  if (!getEntryChunks || isSignInRetrying()) return;
  setSignInRetrying(true);
  try {
    await getEntryChunks.call(clerk);
  } finally {
    setSignInRetrying(false);
  }
};

/** How sign-in goes while an account stands in for it. */
export const useSignInRetry = () => {
  const clerk = useClerk();
  const offline = useOfflineAccount();
  const isRetrying = useSyncExternalStore(onOfflineAccountChange, isSignInRetrying, getFalse);
  const retry = useCallback(() => void askAgain(clerk), [clerk]);
  return {
    hasFailed: Boolean(offline) && !clerk.loaded && clerk.status === 'error',
    isRetrying,
    retry,
  };
};

/** Notes who is here, and lets that account stand in when sign-in can't load. Mounted once. */
export const useAccountKeeper = () => {
  const clerk = useClerk();
  const { isLoaded, userId } = useClerkAuth();
  const isOffline = useIsOffline();
  const { hasFailed, retry } = useSignInRetry();
  const isUnreachable = !clerk.loaded && (isOffline || clerk.status === 'error');

  useEffect(() => {
    if (!isLoaded) return;
    rememberAccount(userId ?? null);
    endOfflineAccount();
  }, [isLoaded, userId]);

  useEffect(() => {
    if (isUnreachable) startOfflineAccount();
  }, [isUnreachable]);

  // Once for each time the connection comes back. After that it takes a press.
  const isBackRef = useRef(false);
  useEffect(() => {
    if (isOffline) {
      isBackRef.current = true;
    } else if (hasFailed && isBackRef.current) {
      isBackRef.current = false;
      retry();
    }
  }, [hasFailed, isOffline, retry]);
};
