import { useCallback, useEffect, useRef, useState } from 'react';

import {
  addAssetVersion,
  assetLineage,
  findMovieUsages,
  importIntoUniverse,
  type MovieArc,
  type MovieAsset,
  type MovieAssetChanges,
  type MovieCanonFact,
  type MovieCharacter,
  type MovieImportPick,
  type MovieLocation,
  type MovieScene,
  type MovieStory,
  type MovieUniverse,
  type MovieUsage,
  type MovieWorld,
} from 'utils';
import { enqueuePersistence } from '@/store';
import {
  getActiveWorkspaceAccount,
  getMovieStories,
  getMovieTakes,
  getMovieUniverses,
  getMovieWorld,
  saveMovieBlob,
  saveMovieStories,
  saveMovieUniverse,
  saveMovieWorld,
  sweepMovieStorage,
} from '@/utils/lforage';
import type { MovieMediaInfo } from '@/utils/movie-media';

export interface MovieUniverseData {
  universe: MovieUniverse;
  world: MovieWorld;
  stories: MovieStory[];
  scenes: MovieScene[];
}

/** Thrown when a record cannot be removed because other records still point at it. */
export class MovieInUseError extends Error {
  constructor(
    subject: string,
    public usages: MovieUsage[]
  ) {
    super(`${subject} is still used by ${usages.map(({ label }) => label).join(', ')}.`);
    this.name = 'MovieInUseError';
  }
}

const newId = () => crypto.randomUUID();

const readData = async (universeId: string): Promise<MovieUniverseData | null> => {
  const universe = (await getMovieUniverses()).find(({ id }) => id === universeId);
  if (!universe) return null;
  const [world, { stories, scenes }] = await Promise.all([
    getMovieWorld(universeId),
    getMovieStories(universeId),
  ]);
  return { universe, world, stories, scenes };
};

const insertAt = <T>(items: readonly T[], item: T, index: number) => [
  ...items.slice(0, index),
  item,
  ...items.slice(index),
];

const upsert = <T extends { id: string }>(items: readonly T[], item: T) =>
  items.some(({ id }) => id === item.id)
    ? items.map((entry) => (entry.id === item.id ? item : entry))
    : [...items, item];

export interface NewMovieAsset {
  blob?: Blob;
  info?: MovieMediaInfo;
  name: string;
  description?: string;
  tags?: string[];
}

/** One universe with every change applied to the stored copy inside the persistence queue. */
const useMovieUniverse = (universeId: string | undefined, isWorkspaceReady: boolean) => {
  const [data, setData] = useState<MovieUniverseData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const mountedRef = useRef(true);
  const universeIdRef = useRef(universeId);
  const generationRef = useRef(0);
  universeIdRef.current = universeId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!universeId) return;
    const generation = ++generationRef.current;
    const accountId = getActiveWorkspaceAccount();
    const isCurrent = () =>
      mountedRef.current &&
      generationRef.current === generation &&
      universeIdRef.current === universeId &&
      getActiveWorkspaceAccount() === accountId;
    setStatus('loading');
    try {
      const stored = await enqueuePersistence(() => readData(universeId));
      if (!isCurrent()) return;
      setData(stored);
      setStatus(stored ? 'ready' : 'missing');
    } catch (error) {
      console.error('Failed to load the universe', error);
      if (isCurrent()) setStatus('error');
    }
  }, [universeId]);

  useEffect(() => {
    setData(null);
    if (!isWorkspaceReady || !universeId) {
      setStatus('loading');
      return;
    }
    void load();
  }, [isWorkspaceReady, load, universeId]);

  /**
   * Applies a change to the newest stored data, saves only the documents it replaced and shows
   * the result. Blobs are written first so no saved record points at missing media.
   */
  const mutate = useCallback(
    async (
      change: (current: MovieUniverseData) => MovieUniverseData | Promise<MovieUniverseData>,
      { blobs = [], sweep = false }: { blobs?: Array<[string, Blob]>; sweep?: boolean } = {}
    ) => {
      if (!universeId) throw new Error('No universe is open.');
      const accountId = getActiveWorkspaceAccount();
      const next = await enqueuePersistence(async () => {
        const current = await readData(universeId);
        if (!current) throw new Error('This universe no longer exists.');
        for (const [key, blob] of blobs) await saveMovieBlob(key, blob);
        const changed = await change(current);
        if (changed === current) return current;
        if (changed.world !== current.world) await saveMovieWorld(universeId, changed.world);
        if (changed.stories !== current.stories || changed.scenes !== current.scenes)
          await saveMovieStories(universeId, { stories: changed.stories, scenes: changed.scenes });
        const universe = { ...changed.universe, id: universeId, updatedAt: Date.now() };
        await saveMovieUniverse(universe);
        if (sweep) await sweepMovieStorage();
        return { ...changed, universe };
      });
      if (
        mountedRef.current &&
        universeIdRef.current === universeId &&
        getActiveWorkspaceAccount() === accountId
      )
        setData(next);
      return next;
    },
    [universeId]
  );

  const updateWorld = useCallback(
    (change: (world: MovieWorld, current: MovieUniverseData) => MovieWorld) =>
      mutate((current) => ({ ...current, world: change(current.world, current) })),
    [mutate]
  );

  const saveUniverse = useCallback(
    (universe: MovieUniverse) => mutate((current) => ({ ...current, universe })),
    [mutate]
  );

  const saveCharacter = useCallback(
    (character: MovieCharacter) =>
      mutate((current) => {
        const existing = current.world.characters.find(({ id }) => id === character.id);
        const removedLooks = (existing?.looks ?? [])
          .filter((look) => !character.looks.some(({ id }) => id === look.id))
          .map(({ id }) => id);
        const usages = removedLooks.length ? findMovieUsages(new Set(removedLooks), current) : [];
        if (usages.length) throw new MovieInUseError('A look you removed', usages);
        return {
          ...current,
          world: { ...current.world, characters: upsert(current.world.characters, character) },
        };
      }),
    [mutate]
  );

  const removeCharacter = useCallback(
    async (characterId: string) => {
      let removed: { character: MovieCharacter; index: number } | undefined;
      await mutate((current) => {
        const index = current.world.characters.findIndex(({ id }) => id === characterId);
        if (index === -1) return current;
        const character = current.world.characters[index];
        const usages = findMovieUsages(
          new Set([character.id, ...character.looks.map(({ id }) => id)]),
          current
        );
        if (usages.length) throw new MovieInUseError(character.name, usages);
        removed = { character, index };
        return {
          ...current,
          world: {
            ...current.world,
            characters: current.world.characters.filter(({ id }) => id !== characterId),
          },
        };
      });
      return removed;
    },
    [mutate]
  );

  const restoreCharacter = useCallback(
    (character: MovieCharacter, index: number) =>
      updateWorld((world) => ({
        ...world,
        characters: insertAt(
          world.characters.filter(({ id }) => id !== character.id),
          character,
          index
        ),
      })),
    [updateWorld]
  );

  const saveLocation = useCallback(
    (location: MovieLocation) =>
      updateWorld((world) => ({ ...world, locations: upsert(world.locations, location) })),
    [updateWorld]
  );

  const removeLocation = useCallback(
    async (locationId: string) => {
      let removed: { location: MovieLocation; index: number } | undefined;
      await mutate((current) => {
        const index = current.world.locations.findIndex(({ id }) => id === locationId);
        if (index === -1) return current;
        const location = current.world.locations[index];
        const usages = findMovieUsages(new Set([location.id]), current);
        if (usages.length) throw new MovieInUseError(location.name, usages);
        removed = { location, index };
        return {
          ...current,
          world: {
            ...current.world,
            locations: current.world.locations.filter(({ id }) => id !== locationId),
          },
        };
      });
      return removed;
    },
    [mutate]
  );

  const restoreLocation = useCallback(
    (location: MovieLocation, index: number) =>
      updateWorld((world) => ({
        ...world,
        locations: insertAt(
          world.locations.filter(({ id }) => id !== location.id),
          location,
          index
        ),
      })),
    [updateWorld]
  );

  /** Adds new assets, each as version 1 of its own lineage. */
  const addAssets = useCallback(
    async (entries: NewMovieAsset[]) => {
      const now = Date.now();
      const blobs: Array<[string, Blob]> = [];
      const created: MovieAsset[] = entries.map(({ blob, info, name, description, tags }) => {
        const id = newId();
        const blobKey = blob ? newId() : undefined;
        if (blob && blobKey) blobs.push([blobKey, blob]);
        return {
          id,
          universeId: universeId ?? '',
          lineageId: id,
          version: 1,
          kind: info?.kind ?? 'image',
          origin: 'upload',
          name,
          description: description ?? '',
          tags: tags ?? [],
          createdAt: now,
          ...(blobKey ? { blobKey } : {}),
          ...(info
            ? {
                mediaType: info.mediaType,
                size: info.size,
                width: info.width,
                height: info.height,
                durationSec: info.durationSec,
              }
            : {}),
        };
      });
      await mutate(
        (current) => ({
          ...current,
          world: {
            ...current.world,
            assets: [
              ...current.world.assets,
              ...created.map((asset) => ({ ...asset, universeId: current.universe.id })),
            ],
          },
        }),
        { blobs }
      );
      return created;
    },
    [mutate, universeId]
  );

  /** Saves an edit as a new version. A replaced file brings its own media details. */
  const saveAssetVersion = useCallback(
    async (
      sourceAssetId: string,
      changes: MovieAssetChanges,
      media?: { blob: Blob; info: MovieMediaInfo }
    ) => {
      const blobKey = media ? newId() : undefined;
      let asset: MovieAsset | undefined;
      await mutate(
        (current) => {
          const result = addAssetVersion(
            current.world,
            sourceAssetId,
            media && blobKey
              ? {
                  ...changes,
                  blobKey,
                  kind: media.info.kind,
                  mediaType: media.info.mediaType,
                  size: media.info.size,
                  width: media.info.width,
                  height: media.info.height,
                  durationSec: media.info.durationSec,
                }
              : changes,
            { id: newId(), now: Date.now() }
          );
          asset = result.asset;
          return { ...current, world: result.world };
        },
        { blobs: media && blobKey ? [[blobKey, media.blob]] : [] }
      );
      return asset;
    },
    [mutate]
  );

  /** Deletes every version of an asset once nothing points at any of them. */
  const removeAssetLineage = useCallback(
    (lineageId: string) =>
      mutate(
        async (current) => {
          const versions = assetLineage(current.world.assets, lineageId);
          const takes = (
            await Promise.all(current.stories.map(({ id }) => getMovieTakes(id)))
          ).flat();
          const usages = findMovieUsages(new Set(versions.map(({ id }) => id)), {
            ...current,
            takes,
          });
          if (usages.length) throw new MovieInUseError(versions[0]?.name ?? 'This asset', usages);
          return {
            ...current,
            world: {
              ...current.world,
              assets: current.world.assets.filter((asset) => asset.lineageId !== lineageId),
            },
          };
        },
        { sweep: true }
      ),
    [mutate]
  );

  const saveCanonFact = useCallback(
    (fact: MovieCanonFact) =>
      updateWorld((world) => ({ ...world, canon: upsert(world.canon, fact) })),
    [updateWorld]
  );

  const removeCanonFact = useCallback(
    async (factId: string) => {
      let removed: { fact: MovieCanonFact; index: number } | undefined;
      await updateWorld((world) => {
        const index = world.canon.findIndex(({ id }) => id === factId);
        if (index === -1) return world;
        removed = { fact: world.canon[index], index };
        return { ...world, canon: world.canon.filter(({ id }) => id !== factId) };
      });
      return removed;
    },
    [updateWorld]
  );

  const restoreCanonFact = useCallback(
    (fact: MovieCanonFact, index: number) =>
      updateWorld((world) => ({
        ...world,
        canon: insertAt(
          world.canon.filter(({ id }) => id !== fact.id),
          fact,
          index
        ),
      })),
    [updateWorld]
  );

  /** Saves an arc and which stories it runs through (stored on each story). */
  const saveArc = useCallback(
    (arc: MovieArc, storyIds: readonly string[]) =>
      mutate((current) => ({
        ...current,
        world: { ...current.world, arcs: upsert(current.world.arcs, arc) },
        stories: current.stories.map((story) => {
          const linked = storyIds.includes(story.id);
          const has = story.arcIds.includes(arc.id);
          if (linked === has) return story;
          return {
            ...story,
            arcIds: linked ? [...story.arcIds, arc.id] : story.arcIds.filter((id) => id !== arc.id),
          };
        }),
      })),
    [mutate]
  );

  const removeArc = useCallback(
    async (arcId: string) => {
      let removed: { arc: MovieArc; index: number; storyIds: string[] } | undefined;
      await mutate((current) => {
        const index = current.world.arcs.findIndex(({ id }) => id === arcId);
        if (index === -1) return current;
        removed = {
          arc: current.world.arcs[index],
          index,
          storyIds: current.stories
            .filter(({ arcIds }) => arcIds.includes(arcId))
            .map(({ id }) => id),
        };
        return {
          ...current,
          world: { ...current.world, arcs: current.world.arcs.filter(({ id }) => id !== arcId) },
          stories: current.stories.map((story) =>
            story.arcIds.includes(arcId)
              ? { ...story, arcIds: story.arcIds.filter((id) => id !== arcId) }
              : story
          ),
        };
      });
      return removed;
    },
    [mutate]
  );

  const restoreArc = useCallback(
    (arc: MovieArc, index: number, storyIds: readonly string[]) =>
      mutate((current) => ({
        ...current,
        world: {
          ...current.world,
          arcs: insertAt(
            current.world.arcs.filter(({ id }) => id !== arc.id),
            arc,
            index
          ),
        },
        stories: current.stories.map((story) =>
          storyIds.includes(story.id) && !story.arcIds.includes(arc.id)
            ? { ...story, arcIds: [...story.arcIds, arc.id] }
            : story
        ),
      })),
    [mutate]
  );

  const saveStory = useCallback(
    (story: MovieStory) =>
      mutate((current) => ({
        ...current,
        stories: upsert(current.stories, { ...story, updatedAt: Date.now() }),
      })),
    [mutate]
  );

  /** Deletes a story with its scenes and takes. Canon facts it produced stay, unlinked. */
  const removeStory = useCallback(
    (storyId: string) =>
      mutate(
        (current) => ({
          ...current,
          stories: current.stories.filter(({ id }) => id !== storyId),
          scenes: current.scenes.filter((scene) => scene.storyId !== storyId),
          world: {
            ...current.world,
            canon: current.world.canon.map((fact) => {
              if (fact.sourceStoryId !== storyId) return fact;
              const { sourceStoryId: _sourceStoryId, ...unlinked } = fact;
              return unlinked;
            }),
          },
        }),
        { sweep: true }
      ),
    [mutate]
  );

  /** Copies a character, location or asset from another universe into this one. */
  const importRecord = useCallback(
    async (sourceUniverseId: string, pick: MovieImportPick) => {
      let importedId = '';
      await mutate(async (current) => {
        const sourceWorld = await getMovieWorld(sourceUniverseId);
        const result = importIntoUniverse(
          sourceWorld,
          { universeId: current.universe.id, world: current.world },
          pick,
          { newId, now: Date.now() }
        );
        importedId = result.importedId;
        return { ...current, world: result.world };
      });
      return importedId;
    },
    [mutate]
  );

  return {
    data,
    status,
    reload: load,
    saveUniverse,
    updateWorld,
    saveCharacter,
    removeCharacter,
    restoreCharacter,
    saveLocation,
    removeLocation,
    restoreLocation,
    addAssets,
    saveAssetVersion,
    removeAssetLineage,
    saveCanonFact,
    removeCanonFact,
    restoreCanonFact,
    saveArc,
    removeArc,
    restoreArc,
    saveStory,
    removeStory,
    importRecord,
  };
};

export type MovieUniverseState = ReturnType<typeof useMovieUniverse>;

export default useMovieUniverse;
