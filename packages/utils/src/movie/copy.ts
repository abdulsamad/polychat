import type {
  MovieArc,
  MovieAsset,
  MovieCastMember,
  MovieIdFactory,
  MovieScene,
  MovieSpeaker,
  MovieSpeakerSlot,
  MovieStory,
  MovieTake,
  MovieTakeChecks,
  MovieTakeReference,
  MovieUniverseBundle,
  MovieWorld,
} from './types';

interface CopyOptions {
  newId: MovieIdFactory;
  now: number;
  name?: string;
}

/**
 * Gives every source id one fresh id, so all references to a record map to the same copy.
 * References to records that were not copied are dropped instead of pointing at the source.
 */
const createIdMap = (newId: MovieIdFactory) => {
  const ids = new Map<string, string>();
  const find = (id: string | undefined) => (id === undefined ? undefined : ids.get(id));
  return {
    add: (id: string) => {
      let next = ids.get(id);
      if (!next) {
        next = newId();
        ids.set(id, next);
      }
      return next;
    },
    get: (id: string) => {
      const next = ids.get(id);
      if (!next) throw new Error(`Copy is missing record ${id}.`);
      return next;
    },
    find,
    list: (values: readonly string[]) =>
      values.flatMap((value) => {
        const next = ids.get(value);
        return next ? [next] : [];
      }),
  };
};

type IdMap = ReturnType<typeof createIdMap>;

/** Drops keys whose value is undefined, so copies never carry stale optional fields. */
const compact = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

const copyCast = (ids: IdMap, cast: readonly MovieCastMember[]) =>
  cast.flatMap(({ characterId, lookId }) => {
    const nextCharacter = ids.find(characterId);
    const nextLook = ids.find(lookId);
    return nextCharacter && nextLook ? [{ characterId: nextCharacter, lookId: nextLook }] : [];
  });

const copySpeaker = (ids: IdMap, speaker: MovieSpeaker): MovieSpeaker | undefined => {
  if (speaker.type === 'character') {
    const characterId = ids.find(speaker.characterId);
    return characterId ? { type: 'character', characterId } : undefined;
  }
  const slotId = ids.find(speaker.slotId);
  return slotId ? { type: 'slot', slotId } : undefined;
};

const copyReferences = (ids: IdMap, references: readonly MovieTakeReference[]) =>
  references.flatMap((reference) => {
    const assetId = ids.find(reference.assetId);
    return assetId
      ? [compact({ ...reference, assetId, characterId: ids.find(reference.characterId) })]
      : [];
  });

const copyChecks = (ids: IdMap, checks?: MovieTakeChecks): MovieTakeChecks | undefined => {
  if (!checks?.consistency) return checks;
  return {
    ...checks,
    consistency: compact({
      ...checks.consistency,
      cost: undefined,
      characters: checks.consistency.characters.flatMap((entry) => {
        const characterId = ids.find(entry.characterId);
        return characterId ? [{ ...entry, characterId }] : [];
      }),
    }),
  };
};

const registerWorld = (ids: IdMap, world: MovieWorld) => {
  for (const character of world.characters) {
    ids.add(character.id);
    for (const look of character.looks) ids.add(look.id);
  }
  for (const location of world.locations) ids.add(location.id);
  for (const asset of world.assets) {
    ids.add(asset.id);
    ids.add(asset.lineageId);
  }
  for (const fact of world.canon) ids.add(fact.id);
  for (const arc of world.arcs) {
    ids.add(arc.id);
    for (const beat of arc.beats) ids.add(beat.id);
  }
};

const copyArc = (ids: IdMap, arc: MovieArc, universeId: string): MovieArc => ({
  ...arc,
  id: ids.get(arc.id),
  universeId,
  beats: arc.beats.map((beat) => ({ ...beat, id: ids.get(beat.id) })),
});

/** The scenes of a story in story order, ignoring ids that do not belong to it. */
const orderedScenes = (story: MovieStory, scenes: readonly MovieScene[]) => {
  const byId = new Map(scenes.map((scene) => [scene.id, scene]));
  return story.sceneIds.flatMap((sceneId) => {
    const scene = byId.get(sceneId);
    return scene && scene.storyId === story.id ? [scene] : [];
  });
};

/**
 * A full, independent copy with new ids. Asset blobs are immutable, so the copy shares them by
 * key. With stories, only finished takes are copied: their jobs belong to the original and their
 * cost was spent there, so the copy starts with no job ids and no spend.
 */
export const duplicateUniverse = (
  source: MovieUniverseBundle,
  { includeStories, newId, now, name }: CopyOptions & { includeStories: boolean }
): MovieUniverseBundle => {
  const src = structuredClone(source);
  const ids = createIdMap(newId);
  const universeId = ids.add(src.universe.id);
  registerWorld(ids, src.world);

  const stories = includeStories ? src.stories : [];
  const scenes = stories.flatMap((story) => orderedScenes(story, src.scenes));
  const sceneIds = new Set(scenes.map(({ id }) => id));
  const takes = src.takes.filter(
    (take) => sceneIds.has(take.sceneId) && take.status === 'ready' && !take.deletedAt
  );
  for (const story of stories) {
    ids.add(story.id);
    for (const slot of story.speakerSlots) ids.add(slot.id);
    for (const decision of story.aiDecisions ?? []) ids.add(decision.id);
  }
  for (const scene of scenes) {
    ids.add(scene.id);
    for (const line of scene.dialogue) ids.add(line.id);
    for (const decision of scene.aiDecisions) ids.add(decision.id);
  }
  for (const take of takes) {
    ids.add(take.id);
    for (const decision of take.aiDecisions) ids.add(decision.id);
  }

  const world: MovieWorld = {
    characters: src.world.characters.map((character) => ({
      ...character,
      id: ids.get(character.id),
      universeId,
      looks: character.looks.map((look) => ({
        ...look,
        id: ids.get(look.id),
        referenceAssetIds: ids.list(look.referenceAssetIds),
      })),
    })),
    locations: src.world.locations.map((location) => ({
      ...location,
      id: ids.get(location.id),
      universeId,
      referenceAssetIds: ids.list(location.referenceAssetIds),
    })),
    assets: src.world.assets.map((asset) => ({
      ...asset,
      id: ids.get(asset.id),
      universeId,
      lineageId: ids.get(asset.lineageId),
    })),
    canon: src.world.canon.map((fact) =>
      compact({
        ...fact,
        id: ids.get(fact.id),
        universeId,
        sourceStoryId: ids.find(fact.sourceStoryId),
      })
    ),
    arcs: src.world.arcs.map((arc) => copyArc(ids, arc, universeId)),
  };

  return {
    universe: compact({
      ...src.universe,
      id: universeId,
      name: name ?? `${src.universe.name} copy`,
      sourceUniverseId: src.universe.id,
      createdAt: now,
      updatedAt: now,
    }),
    world,
    // Spend stays with the original, as it does for takes.
    stories: stories.map(({ aiCalls: _aiCalls, ...story }) =>
      compact({
        ...story,
        id: ids.get(story.id),
        universeId,
        cast: copyCast(ids, story.cast),
        locationIds: ids.list(story.locationIds),
        assetIds: ids.list(story.assetIds),
        arcIds: ids.list(story.arcIds),
        sceneIds: ids.list(story.sceneIds),
        speakerSlots: story.speakerSlots.map((slot) => ({ ...slot, id: ids.get(slot.id) })),
        finalExportAssetId: ids.find(story.finalExportAssetId),
        aiDecisions: story.aiDecisions?.map((decision) => ({
          ...decision,
          id: ids.get(decision.id),
        })),
      })
    ),
    scenes: scenes.map((scene) =>
      compact({
        ...scene,
        id: ids.get(scene.id),
        storyId: ids.get(scene.storyId),
        cast: copyCast(ids, scene.cast),
        locationId: ids.find(scene.locationId),
        assetIds: ids.list(scene.assetIds),
        startFrameAssetId: ids.find(scene.startFrameAssetId),
        approvedTakeId: ids.find(scene.approvedTakeId),
        dialogue: scene.dialogue.flatMap((line) => {
          const speaker = copySpeaker(ids, line.speaker);
          return speaker ? [{ ...line, id: ids.get(line.id), speaker }] : [];
        }),
        insert:
          scene.insert &&
          compact({
            ...scene.insert,
            assetId: ids.find(scene.insert.assetId),
            soundAssetId: ids.find(scene.insert.soundAssetId),
          }),
        aiDecisions: scene.aiDecisions.map((decision) => ({
          ...decision,
          id: ids.get(decision.id),
        })),
      })
    ),
    takes: takes.map(
      ({ jobId: _jobId, sentAt: _sentAt, estimatedCost: _estimate, actualCost: _cost, ...take }) =>
        compact({
          ...take,
          id: ids.get(take.id),
          sceneId: ids.get(take.sceneId),
          references: copyReferences(ids, take.references),
          droppedReferences: copyReferences(ids, take.droppedReferences),
          firstFrameAssetId: ids.find(take.firstFrameAssetId),
          lastFrameAssetId: ids.find(take.lastFrameAssetId),
          checks: copyChecks(ids, take.checks),
          aiDecisions: take.aiDecisions.map((decision) => ({
            ...decision,
            id: ids.get(decision.id),
          })),
        } satisfies MovieTake)
    ),
  };
};

/**
 * Structure only: settings, arcs (beats reset to undone) and story skeletons with scene titles,
 * durations and speaker slots. No characters, locations, assets, canon, text or takes.
 */
export const saveAsTemplate = (
  source: MovieUniverseBundle,
  { newId, now, name }: CopyOptions
): MovieUniverseBundle => {
  const src = structuredClone(source);
  const ids = createIdMap(newId);
  const universeId = ids.add(src.universe.id);
  for (const arc of src.world.arcs) {
    ids.add(arc.id);
    for (const beat of arc.beats) ids.add(beat.id);
  }

  const stories: MovieStory[] = [];
  const scenes: MovieScene[] = [];
  for (const story of src.stories) {
    const storyId = ids.add(story.id);
    const storyScenes = orderedScenes(story, src.scenes);
    const slots: Array<MovieSpeakerSlot & { key: string }> = [];
    const slotFor = (speaker: MovieSpeaker) => {
      const key =
        speaker.type === 'character'
          ? `character:${speaker.characterId}`
          : `slot:${speaker.slotId}`;
      let slot = slots.find((entry) => entry.key === key);
      if (!slot) {
        const existing =
          speaker.type === 'slot'
            ? story.speakerSlots.find(({ id }) => id === speaker.slotId)
            : undefined;
        slot = { key, id: newId(), label: existing?.label ?? `Speaker ${slots.length + 1}` };
        slots.push(slot);
      }
      return slot.id;
    };

    for (const scene of storyScenes) {
      scenes.push(
        compact({
          id: ids.add(scene.id),
          storyId,
          type: scene.type,
          title: scene.title,
          action: '',
          camera: '',
          dialogue: scene.dialogue.map((line) => ({
            id: newId(),
            speaker: { type: 'slot' as const, slotId: slotFor(line.speaker) },
            line: '',
            delivery: '',
          })),
          audioNotes: '',
          durationSec: scene.durationSec,
          cast: [],
          assetIds: [],
          chainFromPrevious: scene.chainFromPrevious,
          renderOverride: scene.renderOverride,
          insert: scene.insert ? { layout: scene.insert.layout } : undefined,
          aiDecisions: [],
        } satisfies MovieScene)
      );
    }
    for (const unused of story.speakerSlots) slotFor({ type: 'slot', slotId: unused.id });

    stories.push(
      compact({
        id: storyId,
        universeId,
        title: story.title,
        logline: '',
        kind: story.kind,
        cast: [],
        locationIds: [],
        assetIds: [],
        arcIds: ids.list(story.arcIds),
        canonMode: story.canonMode,
        sceneIds: storyScenes.map((scene) => ids.get(scene.id)),
        speakerSlots: slots.map(({ id, label }) => ({ id, label })),
        aiOverride: story.aiOverride,
        createdAt: now,
        updatedAt: now,
      } satisfies MovieStory)
    );
  }

  return {
    universe: compact({
      ...src.universe,
      id: universeId,
      name: name ?? `${src.universe.name} template`,
      isTemplate: true,
      sourceUniverseId: src.universe.id,
      createdAt: now,
      updatedAt: now,
    }),
    world: {
      characters: [],
      locations: [],
      assets: [],
      canon: [],
      arcs: src.world.arcs.map((arc) => ({
        id: ids.get(arc.id),
        universeId,
        title: arc.title,
        description: arc.description,
        beats: arc.beats.map((beat) => ({ id: ids.get(beat.id), text: beat.text, done: false })),
        status: 'open',
      })),
    },
    stories,
    scenes,
    takes: [],
  };
};

/** A working universe built from a template. Its stories keep their speaker slots to fill. */
export const createUniverseFromTemplate = (
  template: MovieUniverseBundle,
  { newId, now, name }: CopyOptions
): MovieUniverseBundle => {
  const copy = duplicateUniverse(template, {
    includeStories: true,
    newId,
    now,
    name: name ?? template.universe.name.replace(/ template$/, ''),
  });
  return { ...copy, universe: { ...copy.universe, isTemplate: false } };
};

export type MovieImportPick = { type: 'character' | 'location' | 'asset'; id: string };

/**
 * Copies one character (with its looks and the asset versions they use), location or asset
 * version from another universe. Imported assets start a new lineage at version 1.
 */
export const importIntoUniverse = (
  sourceWorld: MovieWorld,
  target: { universeId: string; world: MovieWorld },
  pick: MovieImportPick,
  { newId, now }: Omit<CopyOptions, 'name'>
): { world: MovieWorld; importedId: string } => {
  const src = structuredClone(sourceWorld);
  const assetIds = new Map<string, string>();
  const assets: MovieAsset[] = [];
  const copyAssets = (ids: readonly string[]) =>
    ids.flatMap((assetId) => {
      const existing = assetIds.get(assetId);
      if (existing) return [existing];
      const asset = src.assets.find(({ id }) => id === assetId);
      if (!asset) return [];
      const id = newId();
      assetIds.set(assetId, id);
      assets.push({
        ...asset,
        id,
        universeId: target.universeId,
        lineageId: id,
        version: 1,
        createdAt: now,
      });
      return [id];
    });
  const world = target.world;

  if (pick.type === 'character') {
    const character = src.characters.find(({ id }) => id === pick.id);
    if (!character) throw new Error('That character is no longer in the source universe.');
    const id = newId();
    const looks = character.looks.map((look) => ({
      ...look,
      id: newId(),
      referenceAssetIds: copyAssets(look.referenceAssetIds),
    }));
    return {
      importedId: id,
      world: {
        ...world,
        characters: [
          ...world.characters,
          { ...character, id, universeId: target.universeId, looks },
        ],
        assets: [...world.assets, ...assets],
      },
    };
  }

  if (pick.type === 'location') {
    const location = src.locations.find(({ id }) => id === pick.id);
    if (!location) throw new Error('That location is no longer in the source universe.');
    const id = newId();
    const referenceAssetIds = copyAssets(location.referenceAssetIds);
    return {
      importedId: id,
      world: {
        ...world,
        locations: [
          ...world.locations,
          { ...location, id, universeId: target.universeId, referenceAssetIds },
        ],
        assets: [...world.assets, ...assets],
      },
    };
  }

  const [id] = copyAssets([pick.id]);
  if (!id) throw new Error('That asset is no longer in the source universe.');
  return { importedId: id, world: { ...world, assets: [...world.assets, ...assets] } };
};
