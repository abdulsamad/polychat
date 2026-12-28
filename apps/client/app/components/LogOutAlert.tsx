import { useAtom, useAtomValue, useSetAtom } from 'jotai';

import {
  activeChatJobsAtom,
  incognitoThreadsAtom,
  queuedChatJobsAtom,
  resetChatQueueAtom,
  waitForPersistence,
} from '@/store';
import { setActiveAccount } from '@/utils/byok-vault';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { rememberAccount } from '@/utils/offline-account';
import { useAuth } from '@/hooks/useAccount';
import { logOutQuestionAtom } from '@/hooks/useAccountActions';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/** Asks before logging out, from wherever that was chosen. */
const LogOutAlert = () => {
  const [isOpen, setIsOpen] = useAtom(logOutQuestionAtom);
  const { signOut } = useAuth();
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const activeJobs = useAtomValue(activeChatJobsAtom);
  const queuedJobs = useAtomValue(queuedChatJobsAtom);
  const hasReplies = activeJobs.length + queuedJobs.length > 0;
  const hasIncognito = useAtomValue(incognitoThreadsAtom).length > 0;
  const returnFocus = useReturnFocus(() => document.querySelector<HTMLElement>('.composer-editor'));

  const logOut = async () => {
    abortAllStreams();
    resetChatQueue();
    try {
      await waitForPersistence();
    } catch (error) {
      console.error('Failed to finish saving before logout', error);
    }
    setActiveAccount(null);
    // Before leaving the page, or these chats could still open offline.
    rememberAccount(null);
    await signOut({ redirectUrl: window.location.origin });
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={setIsOpen}>
      <AlertDialogContent
        className="max-w-sm gap-3 p-5"
        onOpenAutoFocus={returnFocus.onOpenAutoFocus}
        onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Log out?</AlertDialogTitle>
          <AlertDialogDescription>
            Your chats and saved keys stay in this browser for when you sign in again. Keys you
            didn't save are forgotten.
            {hasReplies && ' Replies still being written will stop.'}
            {hasIncognito && ' Your incognito chats will be gone.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => void logOut()}>Log out</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default LogOutAlert;
