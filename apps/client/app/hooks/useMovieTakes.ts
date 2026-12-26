import { useCallback, useEffect, useRef, useState } from 'react';

import { removeTakeFrames, type MovieTake } from 'utils';
import { enqueuePersistence } from '@/store';
import { softDeleteTake } from '@/hooks/useMovieUniverse';
import {
  getActiveWorkspaceAccount,
  getMovieTakes,
  getMovieWorld,
  saveMovieTakes,
  saveMovieWorld,
} from '@/utils/storage';
import {
  cancelMovieRender,
  getRenderState,
  resumeMovieTakes,
  subscribeMovieRuns,
} from '@/utils/movie-runner';
import { enqueueMovieWrite } from '@/utils/movie-writes';

/** A story's takes, kept current while renders run, with resume after a reload. */
const useMovieTakes = (
  storyId: string | undefined,
  universeId: string | undefined,
  isWorkspaceReady: boolean
) => {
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
      if (accountId && universeId && resumedRef.current !== storyId) {
        resumedRef.current = storyId;
        resumeMovieTakes(stored, { storyId, universeId, accountId });
      }
    } catch (loadError) {
      console.error('Failed to load takes', loadError);
      if (mountedRef.current && generationRef.current === generation) setError(true);
    }
  }, [storyId, universeId]);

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
      await enqueueMovieWrite(async () => {
        const stored = await getMovieTakes(storyId);
        await saveMovieTakes(storyId, [...stored, take]);
      });
      await load();
    },
    [load, storyId]
  );

  /** Changes the stored take, so results saved by the render runner meanwhile are kept. */
  const updateTake = useCallback(
    async (takeId: string, change: (take: MovieTake) => MovieTake) => {
      if (!storyId) return;
      await enqueueMovieWrite(async () => {
        const stored = await getMovieTakes(storyId);
        if (!stored.some(({ id }) => id === takeId)) return;
        await saveMovieTakes(
          storyId,
          stored.map((take) => (take.id === takeId ? change(take) : take))
        );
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
      await enqueueMovieWrite(
        async () => {
          const stored = await getMovieTakes(storyId);
          const now = Date.now();
          const next = stored.map((take) =>
            take.id === takeId ? softDeleteTake(take, now) : take
          );
          await saveMovieTakes(storyId, next);
          const removed = stored.filter(({ id }) => id === takeId);
          if (universeId) {
            // The take's own first and last frames go too, unless another take continued from them.
            const world = await getMovieWorld(universeId);
            const pruned = removeTakeFrames(world, removed, next);
            if (pruned !== world) await saveMovieWorld(universeId, pruned);
          }
        },
        { sweep: true }
      );
      await load();
    },
    [load, storyId, universeId]
  );

  return {
    takes: takes ?? [],
    isLoading: takes === null,
    error,
    reload: load,
    addTake,
    updateTake,
    deleteTake,
  };
};

export type MovieTakesState = ReturnType<typeof useMovieTakes>;

export default useMovieTakes;
