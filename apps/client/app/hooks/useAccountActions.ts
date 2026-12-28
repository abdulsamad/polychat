import { useClerk } from '@clerk/react-router';
import { atom, useSetAtom } from 'jotai';

import { useAuth, useOfflineAccount, useSignIn } from '@/hooks/useAccount';

/** Whether `LogOutAlert`, which does the logging out, is asking. */
export const logOutQuestionAtom = atom(false);

/** What can be done about the account, for the sidebar and the command palette. */
export const useAccountActions = () => {
  const clerk = useClerk();
  const signIn = useSignIn();
  const { isLoaded, isSignedIn } = useAuth();
  // While an account stands in for sign-in, none of these work.
  const isAccountOffline = Boolean(useOfflineAccount());
  const setLogOutQuestion = useSetAtom(logOutQuestionAtom);

  return {
    canSignIn: isLoaded && !isSignedIn && !isAccountOffline,
    canLogOut: Boolean(isLoaded && isSignedIn && !isAccountOffline),
    signIn,
    openProfile: () => void clerk.redirectToUserProfile(),
    askToLogOut: () => setLogOutQuestion(true),
  };
};
