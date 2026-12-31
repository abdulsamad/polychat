import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth as useClerkAuth, useClerk, useUser as useClerkUser } from '@clerk/react-router';
import { useLocation, useNavigationType } from 'react-router';
import { toast } from 'sonner';

import { useIsOffline } from '@/hooks/useIsOffline';
import {
  endOfflineAccount,
  followSignOut,
  getOfflineAccount,
  isSignInPending,
  isSignInRetrying,
  isSignInStuck,
  onOfflineAccountChange,
  rememberAccount,
  setSignInRetrying,
  setSignInStuck,
  startOfflineAccount,
  whenSignInAnswers,
} from '@/utils/offline-account';

/*
 * Who is here. The app asks this file and never Clerk itself, or chats would not open offline: while
 * Clerk hasn't answered, these answer with the account that was last here (`utils/offline-account.ts`).
 */

const getNone = () => null;
const getFalse = () => false;

/** The account standing in for sign-in, or null. */
export const useOfflineAccount = () =>
  useSyncExternalStore(onOfflineAccountChange, getOfflineAccount, getNone);

/** Whether the account stands in only until Clerk, still loading, has answered. */
export const useIsSignInPending = () =>
  useSyncExternalStore(onOfflineAccountChange, isSignInPending, getFalse);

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

export const useAuth = (): ClerkAuth => {
  const clerk = useClerk();
  const real = useClerkAuth();
  const offline = useOfflineAccount();
  const { getToken } = real;
  // Clerk's own would wait without end when sign-in can't be reached.
  const getStandInToken = useCallback<ClerkAuth['getToken']>(
    async (options) => {
      await whenSignInAnswers();
      // What this account wrote must not go out as someone else's.
      if ((clerk.user?.id ?? null) !== offline?.userId) {
        throw new Error('The account has changed. Send it again.');
      }
      return getToken(options);
    },
    [clerk, getToken, offline]
  );
  if (real.isLoaded || !offline) return real;
  return {
    ...real,
    isLoaded: true,
    isSignedIn: Boolean(offline.userId),
    userId: offline.userId,
    getToken: getStandInToken,
  } as unknown as ClerkAuth;
};

const sayUnreachable = () =>
  toast.info("Sign-in can't be reached right now. Try again in a moment.", {
    id: 'sign-in-unreachable',
  });

const OPENING_SIGN_IN = 'opening-sign-in';
/** A press on Sign in that waits for Clerk to load. */
let waitingPress: object | undefined;

const dropSignInPress = () => {
  if (!waitingPress) return;
  waitingPress = undefined;
  toast.dismiss(OPENING_SIGN_IN);
};

const signInOnceLoaded = async (clerk: ReturnType<typeof useClerk>) => {
  if (waitingPress) return;
  const press = {};
  waitingPress = press;
  toast.loading('Opening sign-in...', {
    id: OPENING_SIGN_IN,
    cancel: { label: 'Cancel', onClick: dropSignInPress },
  });
  const isReachable = await whenSignInAnswers().then(
    () => true,
    () => false
  );
  if (waitingPress !== press) return;
  dropSignInPress();
  if (!isReachable) sayUnreachable();
  else if (!clerk.user) void clerk.redirectToSignIn();
};

/** Someone who has moved on must not be taken off the page by a press from before. */
const useSignInPressEnd = () => {
  const { key } = useLocation();
  // The app itself puts a chat's address in place of the one that was opened.
  const isOwnMove = useNavigationType() === 'REPLACE';
  useEffect(() => {
    if (!isOwnMove) dropSignInPress();
  }, [isOwnMove, key]);
  useEffect(() => {
    document.addEventListener('input', dropSignInPress);
    return () => document.removeEventListener('input', dropSignInPress);
  }, []);
};

/**
 * Goes to sign-in, once Clerk is there if it is still loading. Clerk would keep a press made while it
 * can't be reached and leave the page much later, so not then.
 */
export const useSignIn = () => {
  const clerk = useClerk();
  return useCallback(() => {
    if (clerk.loaded) return void clerk.redirectToSignIn();
    if (!isSignInPending()) return void sayUnreachable();
    void signInOnceLoaded(clerk);
  }, [clerk]);
};

/** Clerk stops waiting for its code after 15 seconds, but not for the answer to who is here. */
const RETRY_LIMIT_MS = 25_000;

/** Asks Clerk to load again. It never does by itself once it has given up. */
const askAgain = async (clerk: unknown) => {
  const { getEntryChunks } = clerk as { getEntryChunks?: () => Promise<void> };
  if (!getEntryChunks || isSignInRetrying()) return;
  setSignInRetrying(true);
  const limit = setTimeout(() => {
    setSignInStuck(true);
    setSignInRetrying(false);
  }, RETRY_LIMIT_MS);
  try {
    await getEntryChunks.call(clerk);
  } finally {
    clearTimeout(limit);
    // It did end, only late: another can be made.
    setSignInStuck(false);
    setSignInRetrying(false);
  }
};

/** How sign-in goes while an account stands in for it. */
export const useSignInRetry = () => {
  const clerk = useClerk();
  const offline = useOfflineAccount();
  const isRetrying = useSyncExternalStore(onOfflineAccountChange, isSignInRetrying, getFalse);
  const isStuck = useSyncExternalStore(onOfflineAccountChange, isSignInStuck, getFalse);
  const retry = useCallback(async () => {
    if (isSignInStuck()) window.location.reload();
    else return askAgain(clerk);
  }, [clerk]);
  return {
    hasFailed: Boolean(offline) && !clerk.loaded && clerk.status === 'error',
    isRetrying,
    isStuck,
    retry,
  };
};

/** Notes who is here, and keeps the account that stands in when sign-in can't load. Mounted once. */
export const useAccountKeeper = () => {
  const clerk = useClerk();
  const { isLoaded, userId } = useClerkAuth();
  const isOffline = useIsOffline();
  const { hasFailed, isRetrying, isStuck, retry } = useSignInRetry();
  const isUnreachable = !clerk.loaded && (isOffline || clerk.status === 'error');

  useEffect(() => {
    if (!isLoaded) return;
    if (getOfflineAccount()?.userId && !userId) {
      toast.info("You've been signed out. Sign in to see your chats.", { id: 'signed-out' });
    }
    rememberAccount(userId ?? null);
    endOfflineAccount();
  }, [isLoaded, userId]);

  useEffect(() => {
    if (isUnreachable) startOfflineAccount();
  }, [isUnreachable]);

  useEffect(followSignOut, []);
  useSignInPressEnd();

  // Once for each time the connection comes back. During an earlier attempt, as soon as that ends.
  // After that it takes a press.
  const isBackRef = useRef(false);
  useEffect(() => {
    if (isOffline) {
      isBackRef.current = true;
    } else if (hasFailed && !isRetrying && !isStuck && isBackRef.current) {
      isBackRef.current = false;
      void retry();
    }
  }, [hasFailed, isOffline, isRetrying, isStuck, retry]);
};
