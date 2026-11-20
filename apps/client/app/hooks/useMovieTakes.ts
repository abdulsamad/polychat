import { useCallback, useEffect, useRef, useState } from 'react';

import type { MovieTake } from 'utils';
import { enqueuePersistence } from '@/store';
import { softDeleteTake } from '@/hooks/useMovieUniverse';
import {
  getActiveWorkspaceAccount,
  getMovieTakes,
  saveMovieTakes,
  sweepMovieStorage,
} from '@/utils/lforage';
import {
  cancelMovieRender,
  getRenderState,
  resumeMovieTakes,
  subscribeMovieRuns,
} from '@/utils/movie-runner';

/** A story's takes, kept current while renders run, with resume after a reload. */
const useMovieTakes = (storyId: string | undefined, isWorkspaceReady: boolean) => {
  const [takes, setTakes] = useState<MovieTake[] | null>(null);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const resumedRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!storyId) return;
    const generation = ++generationRef.current;
    const accountId = getActiveWorkspaceAccount();
    try {
      const stored = await enqueuePersistence(() => getMovieTakes(storyId));
      if (
        !mountedRef.current ||
        generationRef.current !== generation ||
        getActiveWorkspaceAccount() !== accountId
      )
        return;
      setTakes(stored);
      setError(false);
      if (accountId && resumedRef.current !== storyId) {
        resumedRef.current = storyId;
        resumeMovieTakes(stored, { storyId, accountId });
      }
    } catch (loadError) {
      console.error('Failed to load takes', loadError);
      if (mountedRef.current && generationRef.current === generation) setError(true);
    }
  }, [storyId]);

  useEffect(() => {
    setTakes(null);
    resumedRef.current = null;
    if (!isWorkspaceReady || !storyId) return;
    void load();
    return subscribeMovieRuns((changed) => {
      if (changed === storyId) void load();
    });
  }, [isWorkspaceReady, load, storyId]);

  /** Stores a new take before its render starts, so a reload can always find it. */
  const addTake = useCallback(
    async (take: MovieTake) => {
      if (!storyId) throw new Error('No story is open.');
      await enqueuePersistence(async () => {
        const stored = await getMovieTakes(storyId);
        await saveMovieTakes(storyId, [...stored, take]);
      });
      await load();
    },
    [load, storyId]
  );

  /** Deletes a take's media; its cost stays in the story's spend. */
  const deleteTake = useCallback(
    async (takeId: string) => {
      if (!storyId) return;
      if (getRenderState(takeId)) cancelMovieRender(takeId);
      await enqueuePersistence(async () => {
        const stored = await getMovieTakes(storyId);
        const now = Date.now();
        await saveMovieTakes(
          storyId,
          stored.map((take) => (take.id === takeId ? softDeleteTake(take, now) : take))
        );
        await sweepMovieStorage();
      });
      await load();
    },
    [load, storyId]
  );

  return {
    takes: takes ?? [],
    isLoading: takes === null,
    error,
    reload: load,
    addTake,
    deleteTake,
  };
};

export type MovieTakesState = ReturnType<typeof useMovieTakes>;

export default useMovieTakes;
