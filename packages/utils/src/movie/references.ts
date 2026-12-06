import type { MovieScene, MovieStory, MovieTake, MovieWorld } from './types';

export interface MovieUsage {
  kind: 'look' | 'location' | 'story' | 'scene' | 'take';
  id: string;
  label: string;
}

/**
 * Every record that points at one of the given ids (characters, looks, locations or asset
 * versions). Deleting a record is blocked while this list is not empty, so nothing dangles.
 */
export const findMovieUsages = (
  ids: ReadonlySet<string>,
  {
    world,
    stories = [],
    scenes = [],
    takes = [],
  }: {
    world: MovieWorld;
    stories?: readonly MovieStory[];
    scenes?: readonly MovieScene[];
    takes?: readonly MovieTake[];
  }
): MovieUsage[] => {
  const usages: MovieUsage[] = [];
  const hit = (...values: Array<string | undefined>) =>
    values.some((value) => value !== undefined && ids.has(value));
  const castHit = (cast: MovieStory['cast']) =>
    cast.some(({ characterId, lookId }) => hit(characterId, lookId));

  for (const character of world.characters) {
    for (const look of character.looks) {
      if (hit(...look.referenceAssetIds))
        usages.push({ kind: 'look', id: look.id, label: `${character.name} - ${look.name}` });
    }
  }
  for (const location of world.locations) {
    if (hit(...location.referenceAssetIds))
      usages.push({ kind: 'location', id: location.id, label: location.name });
  }
  for (const story of stories) {
    if (
      castHit(story.cast) ||
      hit(...story.locationIds, ...story.assetIds, story.finalExportAssetId)
    )
      usages.push({ kind: 'story', id: story.id, label: story.title });
  }
  for (const scene of scenes) {
    if (
      castHit(scene.cast) ||
      hit(
        scene.locationId,
        ...scene.assetIds,
        scene.startFrameAssetId,
        scene.insert?.assetId,
        scene.insert?.soundAssetId
      ) ||
      scene.dialogue.some(({ speaker }) => speaker.type === 'character' && hit(speaker.characterId))
    )
      usages.push({ kind: 'scene', id: scene.id, label: scene.title || 'Untitled scene' });
  }
  for (const take of takes) {
    if (take.deletedAt) continue;
    if (
      hit(
        ...take.references.map(({ assetId }) => assetId),
        ...take.droppedReferences.map(({ assetId }) => assetId),
        take.firstFrameAssetId,
        take.lastFrameAssetId
      )
    )
      usages.push({ kind: 'take', id: take.id, label: `${take.tier} take` });
  }
  return usages;
};

/** Every stored media key the given records still use. Unlisted blobs can be deleted. */
export const collectMovieBlobKeys = (
  worlds: readonly MovieWorld[],
  takes: readonly MovieTake[]
): Set<string> => {
  const keys = new Set<string>();
  for (const world of worlds) {
    for (const asset of world.assets) if (asset.blobKey) keys.add(asset.blobKey);
  }
  for (const take of takes) {
    if (take.mediaBlobKey) keys.add(take.mediaBlobKey);
    if (take.contactSheetBlobKey) keys.add(take.contactSheetBlobKey);
  }
  return keys;
};

/**
 * Removes a frame asset once nothing points at it, such as a replaced start frame. Its blob is
 * swept afterwards unless a take still holds the same media.
 */
export const removeUnusedFrame = (
  world: MovieWorld,
  assetId: string,
  { scenes, takes }: { scenes: readonly MovieScene[]; takes: readonly MovieTake[] }
): MovieWorld => {
  const asset = world.assets.find(({ id }) => id === assetId);
  if (asset?.origin !== 'frame') return world;
  if (findMovieUsages(new Set([assetId]), { world, scenes, takes }).length) return world;
  return { ...world, assets: world.assets.filter(({ id }) => id !== assetId) };
};

/**
 * Removes the frame assets of deleted takes, unless a remaining take still uses them (for example
 * as the previous frame it continued from). Their blobs are swept afterwards.
 */
export const removeTakeFrames = (
  world: MovieWorld,
  removed: readonly MovieTake[],
  remaining: readonly MovieTake[]
): MovieWorld => {
  const live = remaining.filter(({ deletedAt }) => !deletedAt);
  const drop = new Set(
    removed
      .flatMap(({ firstFrameAssetId, lastFrameAssetId }) => [firstFrameAssetId, lastFrameAssetId])
      .filter((id): id is string => Boolean(id))
      .filter((id) => !findMovieUsages(new Set([id]), { world, takes: live }).length)
  );
  if (!drop.size) return world;
  return {
    ...world,
    assets: world.assets.filter((asset) => !(drop.has(asset.id) && asset.origin === 'frame')),
  };
};
