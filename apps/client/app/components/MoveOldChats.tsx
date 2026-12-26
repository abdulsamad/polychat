import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { atom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { toast } from 'sonner';

import { restoredCountAtom, threadAtom, threadMessagesAtom, workspaceReadyAtom } from '@/store';
import { DialogButton, TaskProgress } from '@/components/AppSidebar/UserSettings/BackupShared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { getActiveWorkspaceAccount, getThreads } from '@/utils/lforage';
import {
  countOldChats,
  deleteOldChatsAlone,
  MoveError,
  moveOldChats,
  onOldChatsChange,
} from '@/utils/move-old-chats';

/** Accounts whose person said "Not now". They are asked again once the app is opened again. */
const declined = new Set<string>();

/** The app leaves the address of a chat that isn't here yet, such as a bookmark's. */
const openedThreadId = typeof window === 'undefined' ? '' : window.location.pathname.slice(1);

type Step = 'asking' | 'confirming' | 'moving' | 'deleting';

const plural = (count: number, one: string) =>
  `${count.toLocaleString('en')} ${one}${count === 1 ? '' : 's'}`;

const oldChatCountAtom = atom(0);

/** Keeps the count right, also when another tab moves or deletes them. */
const useOldChatCount = (onCount?: (count: number, account: string) => void) => {
  const isReady = useAtomValue(workspaceReadyAtom);
  // Another tab may have moved them.
  const restoredCount = useAtomValue(restoredCountAtom);
  const setCount = useSetAtom(oldChatCountAtom);

  useEffect(() => {
    const account = getActiveWorkspaceAccount();
    if (!isReady || !account) return;
    let isCurrent = true;
    const look = () =>
      countOldChats(account)
        .then((count) => {
          if (!isCurrent) return;
          setCount(count);
          onCount?.(count, account);
        })
        .catch((error) => console.error('Failed to look for old chats', error));
    void look();
    const stop = onOldChatsChange(() => void look());
    return () => {
      isCurrent = false;
      stop();
    };
  }, [isReady, onCount, restoredCount, setCount]);

  return useAtomValue(oldChatCountAtom);
};

/** TEMPORARY: what a backup or a delete has to say while old chats wait. Else its children. */
export const OldChatsNote = ({
  about,
  children,
}: {
  about: 'backup' | 'delete';
  children?: ReactNode;
}) => {
  const count = useOldChatCount();
  if (!count) return children;
  const chats = plural(count, 'old chat');
  return about === 'backup' ? (
    <p className="text-sm">
      {chats} {count === 1 ? "isn't" : "aren't"} included. Reload PolyChat and choose Move first.
    </p>
  ) : (
    ` This includes ${chats} you haven't moved. A backup won't have ${count === 1 ? 'it' : 'them'}.`
  );
};

/** Signed out there may be no composer. */
const getFallbackFocus = () => {
  const composer = document.querySelector<HTMLElement>('.composer-editor');
  if (composer) return composer;
  const main = document.querySelector('main');
  if (main) main.tabIndex = -1;
  return main;
};

/** TEMPORARY: see `utils/move-old-chats.ts`. */
const MoveOldChats = () => {
  const store = useStore();
  const navigate = useNavigate();
  const isReady = useAtomValue(workspaceReadyAtom);
  const [isOpen, setIsOpen] = useState(false);
  // Stays as it was while the popup closes.
  const [count, setCount] = useState(0);
  const [step, setStep] = useState<Step>('asking');
  const [fraction, setFraction] = useState(0);
  const [problem, setProblem] = useState('');
  const cancelRef = useRef<HTMLButtonElement>(null);
  const isWorkingRef = useRef(false);
  const warningId = useId();
  const returnFocus = useReturnFocus(getFallbackFocus);
  const isWorking = step === 'moving' || step === 'deleting';

  useOldChatCount(
    useCallback((found: number, account: string) => {
      if (found) setCount(found);
      if (!isWorkingRef.current) setIsOpen(found > 0 && !declined.has(account));
    }, [])
  );
  useEffect(() => {
    if (!isReady) setIsOpen(false);
  }, [isReady]);

  const decline = () => {
    const account = getActiveWorkspaceAccount();
    if (account) declined.add(account);
    setIsOpen(false);
  };

  const ask = (next: 'asking' | 'confirming') => {
    setProblem('');
    setStep(next);
    // The button that was pressed may be gone.
    cancelRef.current?.focus();
  };

  /** Runs `run`, which gives what to say, and closes. If it fails, goes back to `before`. */
  const work = async (
    during: 'moving' | 'deleting',
    before: 'asking' | 'confirming',
    run: () => Promise<void>,
    describe: (reason: string) => string
  ) => {
    isWorkingRef.current = true;
    setStep(during);
    setProblem('');
    try {
      await run();
      setIsOpen(false);
      setStep('asking');
    } catch (error) {
      const reason = error instanceof MoveError ? error.message : '';
      if (!reason) console.error('Failed to move or delete the old chats', error);
      setProblem(describe(reason));
      setStep(before);
    }
    isWorkingRef.current = false;
  };

  /** Another tab was first. */
  const sayNoneLeft = () => toast.info('There are no old chats left here');

  const move = () => {
    setFraction(0);
    return work(
      'moving',
      'asking',
      async () => {
        const { moved, lostFiles } = await moveOldChats(store, setFraction);
        if (!moved) return void sayNoneLeft();
        toast.success('Your old chats are here', {
          description: lostFiles
            ? `${plural(lostFiles, 'file')} in them ${lostFiles === 1 ? 'was' : 'were'} already gone from this browser.`
            : undefined,
        });
        const open = store.get(threadAtom);
        const isInUse = open && store.get(threadMessagesAtom)[open.id]?.length;
        const threads = isInUse ? [] : await getThreads().catch(() => []);
        if (threads.some(({ id }) => id === openedThreadId)) {
          navigate(`/${openedThreadId}`, { replace: true });
        }
      },
      (reason) => `${reason || "The chats couldn't be moved."} Your old chats are safe.`
    );
  };

  const remove = () =>
    work(
      'deleting',
      'confirming',
      async () => {
        const account = getActiveWorkspaceAccount();
        const deleted = account ? await deleteOldChatsAlone(account) : 0;
        if (deleted) toast.success('Your old chats are deleted');
        else sayNoneLeft();
      },
      (reason) => reason || "Your old chats couldn't be deleted. Try again."
    );

  const isConfirming = step === 'confirming' || step === 'deleting';
  const chats = plural(count, 'chat');
  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open || isWorking) return;
        if (isConfirming) ask('asking');
        else decline();
      }}>
      <AlertDialogContent {...returnFocus} className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isConfirming ? 'Delete your old chats?' : 'Move your old chats?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            <span id={warningId}>
              {isConfirming
                ? `${chats} from before the update, with ${count === 1 ? 'its' : 'their'} messages and files, will be permanently deleted from this browser.`
                : `PolyChat now keeps chats in a new way. ${chats} from before the update ${count === 1 ? "isn't" : "aren't"} shown here, or part of a backup, until you move ${count === 1 ? 'it' : 'them'}. If you choose "Not now", PolyChat asks again next time.`}
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {step === 'moving' && (
          <TaskProgress title="Moving your old chats" progress={{ label: '', fraction }} />
        )}
        <p className="text-center text-sm empty:hidden sm:text-left">{problem}</p>
        {/* Mounted from the start: a live region added with its text is often not read. */}
        <p role="status" className="sr-only">
          {step === 'moving'
            ? 'Moving your old chats'
            : step === 'deleting'
              ? 'Deleting your old chats'
              : problem || (isConfirming ? 'Delete your old chats?' : '')}
        </p>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          {!isConfirming && (
            <DialogButton
              variant="ghost"
              className="text-destructive hover:text-destructive sm:mr-auto"
              disabled={isWorking}
              onClick={() => ask('confirming')}>
              Delete old chats
            </DialogButton>
          )}
          <AlertDialogCancel asChild>
            <DialogButton
              ref={cancelRef}
              variant="secondary"
              disabled={isWorking}
              aria-describedby={isConfirming ? warningId : undefined}>
              {isConfirming ? 'Keep them' : 'Not now'}
            </DialogButton>
          </AlertDialogCancel>
          {/* Never disabled while it works, or the dialog would lose focus. */}
          <DialogButton
            variant={isConfirming ? 'destructive' : 'default'}
            aria-disabled={isWorking}
            onClick={() => {
              if (!isWorking) void (isConfirming ? remove() : move());
            }}>
            {step === 'moving'
              ? 'Moving...'
              : step === 'deleting'
                ? 'Deleting...'
                : isConfirming
                  ? 'Delete'
                  : problem
                    ? 'Try again'
                    : 'Move'}
          </DialogButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default MoveOldChats;
