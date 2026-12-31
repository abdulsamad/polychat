import { useClerk } from '@clerk/react-router';
import { atom, useSetAtom } from 'jotai';

import { useAuth, useIsSignInPending, useOfflineAccount, useSignIn } from '@/hooks/useAccount';

/** Whether `LogOutAlert`, which does the logging out, is asking. */
export const logOutQuestionAtom = atom(false);

/** What can be done about the account, for the sidebar and the command palette. */
export const useAccountActions = () => {
  const clerk = useClerk();
  const signIn = useSignIn();
  const { isLoaded, isSignedIn } = useAuth();
  const isStandIn = Boolean(useOfflineAccount());
  const isPending = useIsSignInPending();
  const setLogOutQuestion = useSetAtom(logOutQuestionAtom);

  return {
    // A press made while Clerk loads waits for it.
    canSignIn: isLoaded && !isSignedIn && (!isStandIn || isPending),
    canLogOut: Boolean(isLoaded && isSignedIn && !isStandIn),
    /** Signed in as far as this browser knows, and Clerk is about to say so. */
    isConfirming: Boolean(isSignedIn && isPending),
    signIn,
    openProfile: () => void clerk.redirectToUserProfile(),
    askToLogOut: () => setLogOutQuestion(true),
  };
};
