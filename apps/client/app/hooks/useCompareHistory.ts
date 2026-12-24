import { useCallback, useEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';

import { enqueuePersistence, restoredCountAtom } from '@/store';
import {
  clearCompareRuns,
  deleteCompareRuns,
  getActiveWorkspaceAccount,
  getCompareRuns,
  saveCompareRuns,
  type ICompareRun,
} from '@/utils/lforage';

/** Loads saved compare runs (answers included) for the active workspace, newest first. */
const useCompareHistory = (isWorkspaceReady: boolean) => {
  const [runs, setRuns] = useState<ICompareRun[] | null>(null);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  /** Bumped by every refresh and write; a load that finishes under an older generation is dropped. */
  const generationRef = useRef(0);

  const restoredCount = useAtomValue(restoredCountAtom);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const generation = ++generationRef.current;
    const accountId = getActiveWorkspaceAccount();
    const isCurrent = () =>
      mountedRef.current &&
      generationRef.current === generation &&
      getActiveWorkspaceAccount() === accountId;
    try {
      // Reads go through the persistence queue, so they observe every queued save or delete.
      const storedRuns = await enqueuePersistence(getCompareRuns);
      if (isCurrent()) {
        setRuns(storedRuns);
        setError(false);
      }
    } catch (loadError) {
      console.error('Failed to load compare history', loadError);
      if (isCurrent()) {
        setRuns([]);
        setError(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!isWorkspaceReady) {
      setRuns(null);
      return;
    }
    void refresh();
  }, [isWorkspaceReady, refresh, restoredCount]);

  const remove = useCallback(
    async (runIds: readonly string[]) => {
      await enqueuePersistence(() => deleteCompareRuns(runIds));
      await refresh();
    },
    [refresh]
  );

  /** Puts deleted runs back (undo). */
  const restore = useCallback(
    async (runs: readonly ICompareRun[]) => {
      await enqueuePersistence(() => saveCompareRuns(runs));
      await refresh();
    },
    [refresh]
  );

  const clear = useCallback(async () => {
    // Invalidate any in-flight refresh so it cannot restore the runs being cleared.
    const generation = ++generationRef.current;
    await enqueuePersistence(clearCompareRuns);
    if (mountedRef.current && generationRef.current === generation) setRuns([]);
  }, []);

  return { runs: runs ?? [], isLoading: runs === null, error, refresh, remove, restore, clear };
};

export default useCompareHistory;
