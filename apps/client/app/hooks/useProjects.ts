import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useStore } from 'jotai';
import { toast } from 'sonner';

import {
  getDefaultThread,
  leftEmptyChatsAtom,
  MAX_LEFT_EMPTY_CHATS,
  hasMessagesAtom,
  threadAtom,
  type ThreadId,
} from '@/store';
import { moveToProjectAtom, projectsAtom, undoMoveAtom } from '@/store/projects';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';
import { findProject, type Project } from '@/utils/projects';
import { getUserSettings } from '@/utils/storage';

/** Says why nothing moved, if so: another tab is sending in one of the chats, or it failed. */
const reportFailure = async <T>(move: Promise<T | null>) => {
  try {
    const moved = await move;
    if (!moved) toast.info(BUSY_ELSEWHERE_REFUSAL);
    return moved;
  } catch (error) {
    console.error('Failed to move the chat', error);
    toast.error("Couldn't move the chat");
    return null;
  }
};

/** Starting a chat in a project, and moving one in or out. */
export const useProjects = () => {
  const store = useStore();
  const navigate = useNavigate();

  /** Opens a new chat in the project. Like any other, it is stored from its first message. */
  const startChat = useCallback(
    async (projectId: Project['id']) => {
      const open = store.get(threadAtom);
      const isNew =
        open &&
        !store.get(hasMessagesAtom) &&
        findProject(store.get(projectsAtom), open.metadata)?.id === projectId;
      if (isNew) {
        navigate(`/${open.id}`);
        return;
      }
      const settings = await getUserSettings().catch(() => null);
      const thread = getDefaultThread(settings || undefined);
      const chat = { ...thread, metadata: { ...thread.metadata, projectId } };
      // The page of a chat finds an empty one here.
      store.set(leftEmptyChatsAtom, (chats) => [chat, ...chats].slice(0, MAX_LEFT_EMPTY_CHATS));
      navigate(`/${chat.id}`);
    },
    [navigate, store]
  );

  /** Says how it went, and offers to take it back. False when the chat stayed where it was. */
  const moveChat = useCallback(
    async (threadId: ThreadId, project: Project | undefined, from?: Project) => {
      const movedTo = project?.id;
      const before = await reportFailure(
        store.set(moveToProjectAtom, { threadId, projectId: movedTo })
      );
      if (!before) return false;

      const undo = async () => {
        const undone = await reportFailure(store.set(undoMoveAtom, { before, movedTo }));
        if (undone?.size === 0) toast.info('Moved again since, so it stays there.');
      };
      const what = before.size > 1 ? ` ${before.size} linked chats` : '';
      toast.success(
        project
          ? `Moved${what} to ${project.name}`
          : `Removed${what} from ${from?.name ?? 'the project'}`,
        { action: { label: 'Undo', onClick: () => void undo() } }
      );
      return true;
    },
    [store]
  );

  return { startChat, moveChat };
};
