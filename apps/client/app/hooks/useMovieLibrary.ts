import { useCallback, useEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';

import {
  createMovieUniverse,
  createUniverseFromTemplate,
  duplicateUniverse,
  emptyMovieWorld,
  saveAsTemplate,
  type MovieSample,
  type MovieUniverse,
  type MovieUniverseBundle,
} from 'utils';
import { enqueuePersistence, restoredCountAtom } from '@/store';
import {
  deleteMovieUniverse,
  getActiveWorkspaceAccount,
  getMovieUniverses,
  loadMovieBundle,
  saveMovieBlob,
  saveMovieBundle,
} from '@/utils/lforage';
import { cancelMovieRenders } from '@/utils/movie-runner';
import { prepareSample } from '@/utils/movie-samples';
import { enqueueMovieWrite } from '@/utils/movie-writes';

const newId = () => crypto.randomUUID();

const loadOrThrow = async (universeId: string) => {
  const bundle = await loadMovieBundle(universeId);
  if (!bundle) throw new Error('That universe no longer exists.');
  return bundle;
};

/** The universe and template list for the active workspace, with the copy actions. */
const useMovieLibrary = (isWorkspaceReady: boolean) => {
  const [universes, setUniverses] = useState<MovieUniverse[] | null>(null);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  /** Bumped by every refresh; a load that finishes under an older generation is dropped. */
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
      const stored = await enqueuePersistence(getMovieUniverses);
      if (isCurrent()) {
        setUniverses(stored);
        setError(false);
      }
    } catch (loadError) {
      console.error('Failed to load Movie Maker universes', loadError);
      if (isCurrent()) {
        setUniverses([]);
        setError(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!isWorkspaceReady) {
      setUniverses(null);
      return;
    }
    void refresh();
  }, [isWorkspaceReady, refresh, restoredCount]);

  /** Builds a bundle inside the persistence queue, saves it and returns the new universe id. */
  const create = useCallback(
    async (build: () => MovieUniverseBundle | Promise<MovieUniverseBundle>) => {
      const bundle = await enqueueMovieWrite(async () => {
        const next = await build();
        await saveMovieBundle(next);
        return next;
      });
      await refresh();
      return bundle.universe.id;
    },
    [refresh]
  );

  const createUniverse = useCallback(
    (fields: { name: string; description: string }) =>
      create(() => ({
        universe: createMovieUniverse({ id: newId(), now: Date.now(), ...fields }),
        world: emptyMovieWorld(),
        stories: [],
        scenes: [],
        takes: [],
      })),
    [create]
  );

  /** Downloads the sample's media first, so the persistence queue never waits on the network. */
  const loadSample = useCallback(
    async (sample: MovieSample, onProgress?: (loaded: number, total: number) => void) => {
      const { bundle, blobs } = await prepareSample(sample, { newId, now: Date.now() }, onProgress);
      return create(async () => {
        for (const [blobKey, blob] of blobs) await saveMovieBlob(blobKey, blob);
        // A second copy of a sample is numbered, so the two can be told apart in the list.
        const taken = new Set((await getMovieUniverses()).map(({ name }) => name));
        let name = bundle.universe.name;
        for (let copy = 2; taken.has(name); copy++) name = `${bundle.universe.name} ${copy}`;
        return { ...bundle, universe: { ...bundle.universe, name } };
      });
    },
    [create]
  );

  const duplicate = useCallback(
    (universeId: string, options: { name: string; includeStories: boolean }) =>
      create(async () =>
        duplicateUniverse(await loadOrThrow(universeId), { ...options, newId, now: Date.now() })
      ),
    [create]
  );

  const saveTemplate = useCallback(
    (universeId: string, name: string) =>
      create(async () =>
        saveAsTemplate(await loadOrThrow(universeId), { name, newId, now: Date.now() })
      ),
    [create]
  );

  const createFromTemplate = useCallback(
    (templateId: string, name: string) =>
      create(async () =>
        createUniverseFromTemplate(await loadOrThrow(templateId), { name, newId, now: Date.now() })
      ),
    [create]
  );

  const remove = useCallback(
    async (universeId: string) => {
      cancelMovieRenders({ universeId });
      await enqueueMovieWrite(() => deleteMovieUniverse(universeId), { sweep: true });
      await refresh();
    },
    [refresh]
  );

  return {
    universes: universes ?? [],
    isLoading: universes === null,
    error,
    refresh,
    createUniverse,
    loadSample,
    duplicate,
    saveTemplate,
    createFromTemplate,
    remove,
  };
};

export type MovieLibrary = ReturnType<typeof useMovieLibrary>;

export default useMovieLibrary;
