import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useStore } from 'jotai';
import { toast } from 'sonner';

import { focusProjectRow } from '@/components/AppSidebar/chat-row';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useSidebar } from '@/components/ui/sidebar';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import {
  chatsBusyElsewhereAtom,
  forgetProjectFilesAtom,
  hasMessagesAtom,
  refreshThreadsAtom,
  threadAtom,
  threadChatStateAtom,
  type IThreads,
  type ThreadId,
} from '@/store';
import {
  deleteProjectAtom,
  deleteProjectChatsAtom,
  restoreProjectAtom,
  threadProjectAtom,
} from '@/store/projects';
import { getProjectFiles, type Project } from '@/utils/projects';

const countChats = (count: number) => `${count} ${count === 1 ? 'chat' : 'chats'}`;

interface DeleteProjectProps {
  project: Project;
  chats: IThreads;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The phone's sidebar while it is open, the message box, but not on touch, where it would open the
 * keyboard, and else the sidebar button.
 */
const getStart = () =>
  (document.querySelector<HTMLElement>('[data-mobile=true][data-state=open]') ??
    (window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      document.querySelector<HTMLElement>('.composer-editor'))) ||
  document.querySelector<HTMLElement>('[data-sidebar=trigger]');
/** For when the page or row it was opened from took focus with it. */
const focusStart = () => {
  if (document.activeElement === document.body) getStart()?.focus({ preventScroll: true });
};

/** Asks what becomes of the project's chats, which are kept unless the person says otherwise. */
const DeleteProject = ({ project, chats, open, onOpenChange }: DeleteProjectProps) => {
  const store = useStore();
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebar();
  const params = useParams<{ projectId?: string; threadId?: string }>();
  const returnFocus = useReturnFocus();
  const [withChats, setWithChats] = useState(false);
  useEffect(() => {
    if (!open) setWithChats(false);
  }, [open]);

  const { length: count } = chats;
  const hasInstructions = Boolean(project.instructions);
  const hasFiles = getProjectFiles(project).length > 0;
  const its = count === 1 ? 'Its chat' : `Its ${count} chats`;

  const remove = async () => {
    if (withChats) {
      if (chats.some(({ id }) => store.get(chatsBusyElsewhereAtom)[id])) {
        toast.info('A chat in this project is in use in another tab. Try again when it is done.');
        return;
      }
      if (chats.some(({ id }) => store.get(threadChatStateAtom)[id])) {
        toast.info('Stop or cancel the replies in this project before deleting its chats.');
        return;
      }
    }
    let deleted: ReadonlySet<ThreadId> = new Set();
    let gone: object;
    try {
      if (withChats) {
        deleted = await store.set(deleteProjectChatsAtom, {
          project,
          ids: chats.map(({ id }) => id),
        });
        store.set(refreshThreadsAtom);
      }
      // A new chat in it, still empty, isn't what "New chat" opens next.
      if (
        store.get(threadProjectAtom)?.id === project.id &&
        store.get(threadAtom)?.id !== params.threadId &&
        !store.get(hasMessagesAtom)
      ) {
        store.set(threadAtom, null);
      }
      gone = await store.set(deleteProjectAtom, project.id);
    } catch (error) {
      console.error('Failed to delete the project', error);
      toast.error("Couldn't delete the project");
      // Its chats may be gone all the same.
      if (params.threadId && deleted.has(params.threadId)) navigate('/', { replace: true });
      return;
    }
    // From the sidebar, the page may have nothing to do with it.
    const isPageGone =
      params.projectId === project.id || Boolean(params.threadId && deleted.has(params.threadId));
    if (isPageGone) {
      navigate('/', { replace: true });
      setOpenMobile(false);
    }
    requestAnimationFrame(focusStart);
    /** Its files, once nothing brings them back. */
    const forget = () => void store.set(forgetProjectFilesAtom, [gone]);
    if (withChats) {
      forget();
      toast.success(
        `Deleted ${project.name}${deleted.size ? ` and ${countChats(deleted.size)}` : ''}`
      );
      return;
    }
    toast.success(`Deleted ${project.name}`, {
      description: count ? `${its} ${count === 1 ? 'is' : 'are'} in your main list.` : undefined,
      action: {
        label: 'Undo',
        onClick: () =>
          void store
            .set(restoreProjectAtom, project)
            .then(
              () => {
                if (!isPageGone) return;
                navigate(`/project/${project.id}`);
                setOpenMobile(false);
              },
              (error: unknown) => {
                console.error('Failed to restore the project', error);
                toast.error("Couldn't bring the project back");
              }
            )
            .finally(forget),
      },
      onAutoClose: forget,
      onDismiss: forget,
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        {...returnFocus}
        onCloseAutoFocus={(event) => {
          returnFocus.onCloseAutoFocus(event);
          focusProjectRow(project.id);
          focusStart();
        }}
        className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>Delete this project?</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            <span className="font-medium text-foreground">{project.name}</span>
            {(hasInstructions || hasFiles) &&
              ` and its ${[hasInstructions && 'instructions', hasFiles && 'files'].filter(Boolean).join(' and ')}`}{' '}
            will be deleted.
            {count > 0 &&
              (withChats
                ? ` ${its} will be deleted too, for good.`
                : ` ${its} ${count === 1 ? 'goes' : 'go'} back to your main list.`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {count > 0 && (
          <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
            <Checkbox
              checked={withChats}
              onCheckedChange={(checked) => setWithChats(checked === true)}
            />
            {count === 1 ? 'Delete its chat too' : `Delete its ${count} chats too`}
          </label>
        )}
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel asChild>
            <Button variant="outline" className="mt-0 pointer-coarse:h-11">
              Cancel
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="destructive"
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 pointer-coarse:h-11"
              onClick={() => void remove()}>
              {withChats ? `Delete project and ${countChats(count)}` : 'Delete project'}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default DeleteProject;
