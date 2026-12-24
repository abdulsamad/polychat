import { atom, type useStore } from 'jotai';
import { toast } from 'sonner';

import type { BackupContent, BackupProgress, RestoreResult } from './index';
import { describeRestore, describeRestoreError, loadBackup } from './messages';
import type { BackupSectionId } from '@/utils/storage-keys';

/*
 * The restore that is running. It is kept here and not in its dialog, since it goes on when
 * Settings closes, and deleting data has to end it first.
 */

type Store = ReturnType<typeof useStore>;

interface RunningRestore {
  progress: BackupProgress | null;
  stop: () => void;
  /** Resolves once nothing more is written. */
  done: Promise<void>;
}

export const runningRestoreAtom = atom<RunningRestore | null>(null);

/** How a restore went whose dialog had closed, for Settings: a toast can't be read out under it. */
export const restoreReportAtom = atom<{ title: string; text: string } | null>(null);

export type RestoreEnd = { result: RestoreResult } | { error: unknown };

interface RestoreStart {
  file: Blob;
  replacing: ReadonlySet<BackupSectionId>;
  contents: readonly BackupContent[];
  /** Says whether the end is shown. A toast says it otherwise. */
  onEnd: (end: RestoreEnd) => boolean;
}

/** Restores whose end is not worth a word, as what they added is being deleted. */
const silenced = new WeakSet<RunningRestore['done']>();

export const startRestore = (store: Store, { file, onEnd, ...options }: RestoreStart) => {
  const controller = new AbortController();
  const run = async () => {
    let end: RestoreEnd;
    try {
      const { restoreBackup } = await loadBackup();
      const result = await restoreBackup(file, {
        ...options,
        store,
        signal: controller.signal,
        onProgress: (progress) =>
          store.set(runningRestoreAtom, (running) => running && { ...running, progress }),
      });
      end = { result };
    } catch (error) {
      console.error('Failed to restore a backup', error);
      end = { error };
    }
    store.set(runningRestoreAtom, null);
    if (onEnd(end) || silenced.has(done)) return;
    const isWhole = 'result' in end && !end.result.reason && !end.result.hasLeftOut;
    const {
      title,
      text,
      toastText = text,
    } = 'result' in end
      ? describeRestore(end.result)
      : { title: "The backup couldn't be restored", text: describeRestoreError(end.error) };
    store.set(restoreReportAtom, { title, text: toastText });
    (isWhole ? toast.success : toast.warning)(title, { description: toastText });
  };
  store.set(restoreReportAtom, null);
  const done = run();
  store.set(runningRestoreAtom, { progress: null, stop: () => controller.abort(), done });
  return done;
};

/** Before data is deleted, or what the restore still adds would bring some back. */
export const stopRestore = async (store: Store) => {
  const running = store.get(runningRestoreAtom);
  if (running) {
    silenced.add(running.done);
    running.stop();
    await running.done;
  }
  store.set(restoreReportAtom, null);
};
