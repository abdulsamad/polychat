import { atom } from 'jotai';

import {
  clearThreadChatErrorAtom,
  enqueuePersistence,
  fileHoldersAtom,
  previousRepliesAtom,
  removeThreadMessagesAtom,
  threadAtom,
  threadMessagesAtom,
  type IThreads,
  type ThreadId,
} from '@/store';
import {
  collectFileIds,
  dismissDemoThreads,
  removeChats,
  removeUnusedFiles,
  removeVideosOf,
} from '@/utils/storage';
import { noteRemovedChats } from '@/utils/tab-chats';

/**
 * Deletes the stored chats `choose` names, with their messages and the videos and files only they
 * had. Resolves to the chats left, and the ids that went. `pageId` is the chat the page shows: if it
 * goes, the caller opens another.
 */
export const deleteStoredChatsAtom = atom(
  null,
  async (get, set, choose: (stored: IThreads) => ThreadId[], pageId?: ThreadId) =>
    enqueuePersistence(async () => {
      let hasDemo = false;
      let deletedIds: ReadonlySet<ThreadId> = new Set();
      const { threads, removed } = await removeChats((stored) => {
        const ids = choose(stored);
        deletedIds = new Set(ids);
        hasDemo = stored.some(({ id, metadata }) => metadata.isDemo && deletedIds.has(id));
        return ids;
      });
      noteRemovedChats(deletedIds);
      // Without its messages it would pass for a new chat, and be used as one.
      const open = get(threadAtom);
      if (open && open.id !== pageId && deletedIds.has(open.id)) set(threadAtom, null);
      // Before any write queued behind this one, which would list an unsaved chat again.
      deletedIds.forEach((id) => {
        set(removeThreadMessagesAtom, id);
        set(clearThreadChatErrorAtom, id);
      });
      // The chats are gone either way; a video or file left behind goes with the next sweep.
      const inMemory = [
        ...Object.entries(get(threadMessagesAtom)),
        ...Object.entries(get(previousRepliesAtom)).map(
          ([id, previous]) => [id, previous?.messages ?? []] as const
        ),
      ].flatMap(([id, messages]) => (deletedIds.has(id) ? [] : messages));
      await removeVideosOf(removed, inMemory).catch((error) =>
        console.error('Failed to remove saved videos', error)
      );
      await removeUnusedFiles(() => get(fileHoldersAtom), collectFileIds(removed)).catch((error) =>
        console.error('Failed to remove files', error)
      );
      // Removing an example chat is a choice: an empty list must not bring them all back.
      if (hasDemo) await dismissDemoThreads();
      return { threads, deletedIds };
    })
);
