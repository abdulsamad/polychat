import { fileHoldersAtom, restoringFileIdsAtom } from '@/store';
import { collectFileIds, hashFile, removeUnusedFiles, saveChatFile } from '@/utils/storage';

import { describeFailure, type Loss, type RestoreContext, type StoredMedia } from './section';

/** Restores files that come before the chats or runs that name them. */
export const createFileRestorer = ({ store, write }: RestoreContext) => {
  /** Files that are in the backup and couldn't be stored: what names them stays out. */
  const unsaved = new Set<string>();
  let note: string | undefined;

  /** False when it is damaged. */
  const addFile = async ({ key, blob }: StoredMedia) => {
    if ((await hashFile(blob)) !== key) return false;
    // Also one that is here: the only chat with it may be deleted meanwhile.
    store.set(restoringFileIdsAtom, (ids) => [...ids, key]);
    try {
      let result = 'failed';
      await write(async () => {
        result = await saveChatFile(key, blob);
      });
      if (result === 'full') throw new DOMException('No room', 'QuotaExceededError');
      if (result !== 'saved') throw new Error("A file couldn't be saved");
    } catch (error) {
      console.error('Failed to restore a file', error);
      unsaved.add(key);
      note = describeFailure(error);
    }
    return true;
  };

  return {
    /** Gives what of them is damaged. */
    add: async (files: readonly StoredMedia[]) => {
      const damaged: Loss[] = [];
      for (const file of files) {
        if (!(await addFile(file))) damaged.push({ count: 1, what: 'file' });
      }
      return damaged;
    },
    hasAllOf: (value: unknown) =>
      [...collectFileIds(value)].every((fileId) => !unsaved.has(fileId)),
    /** Why some couldn't be stored. */
    getNote: () => note,
    /** Files that nothing restored names go again. */
    finish: async () => {
      const files = new Set(store.get(restoringFileIdsAtom));
      store.set(restoringFileIdsAtom, []);
      await write(() => removeUnusedFiles(() => store.get(fileHoldersAtom), files));
    },
  };
};
