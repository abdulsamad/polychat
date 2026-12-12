import type { MovieAsset, MovieWorld } from './types';

/** Newest version of every asset lineage, in the order lineages first appear. */
export const latestAssetVersions = (assets: readonly MovieAsset[]) => {
  const latest = new Map<string, MovieAsset>();
  for (const asset of assets) {
    const current = latest.get(asset.lineageId);
    if (!current || asset.version > current.version) latest.set(asset.lineageId, asset);
  }
  return Array.from(latest.values());
};

/** Every version of one lineage, newest first. */
export const assetLineage = (assets: readonly MovieAsset[], lineageId: string) =>
  assets.filter((asset) => asset.lineageId === lineageId).sort((a, b) => b.version - a.version);

export type MovieAssetChanges = Partial<
  Pick<
    MovieAsset,
    | 'name'
    | 'description'
    | 'tags'
    | 'blobKey'
    | 'mediaType'
    | 'size'
    | 'width'
    | 'height'
    | 'durationSec'
    | 'kind'
  >
>;

/**
 * Assets are immutable, so an edit adds a new version to the lineage. Looks and locations follow
 * the newest version; stories, scenes and takes keep the version they already point at.
 */
export const addAssetVersion = (
  world: MovieWorld,
  sourceAssetId: string,
  changes: MovieAssetChanges,
  { id, now }: { id: string; now: number }
): { world: MovieWorld; asset: MovieAsset } => {
  const source = world.assets.find((asset) => asset.id === sourceAssetId);
  if (!source) throw new Error('The asset to update no longer exists.');
  const lineage = assetLineage(world.assets, source.lineageId);
  const lineageIds = new Set(lineage.map((asset) => asset.id));
  const asset: MovieAsset = {
    ...source,
    ...changes,
    tags: [...(changes.tags ?? source.tags)],
    id,
    version: (lineage[0]?.version ?? source.version) + 1,
    createdAt: now,
  };
  const repoint = (ids: readonly string[]) => {
    const next: string[] = [];
    for (const assetId of ids) {
      const value = lineageIds.has(assetId) ? id : assetId;
      if (!next.includes(value)) next.push(value);
    }
    return next;
  };

  return {
    asset,
    world: {
      ...world,
      assets: [...world.assets, asset],
      characters: world.characters.map((character) => ({
        ...character,
        looks: character.looks.map((look) => ({
          ...look,
          referenceAssetIds: repoint(look.referenceAssetIds),
        })),
      })),
      locations: world.locations.map((location) => ({
        ...location,
        referenceAssetIds: repoint(location.referenceAssetIds),
      })),
    },
  };
};
