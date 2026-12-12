import assert from 'node:assert/strict';

import { createMovieStory, createMovieUniverse } from '../src/movie/defaults';
import type { MovieTake, MovieUniverseBundle } from '../src/movie/types';

export const idFactory = (prefix: string) => {
  let count = 0;
  return () => `${prefix}-${++count}`;
};

const take = (
  fields: Partial<MovieTake> & Pick<MovieTake, 'id' | 'sceneId' | 'status'>
): MovieTake => ({
  tier: 'draft',
  model: 'video-model',
  settings: {
    durationSec: 5,
    resolution: '720p',
    aspectRatio: '9:16',
    generateAudio: true,
    seed: 7,
  },
  assembledPrompt: 'Character 1: Hero',
  references: [],
  droppedReferences: [],
  aiDecisions: [],
  createdAt: 10,
  ...fields,
});

/** A universe that uses every kind of cross-record reference. Every id starts with "src-". */
export const sourceBundle = (): MovieUniverseBundle => ({
  universe: createMovieUniverse({
    id: 'src-universe',
    now: 1,
    name: 'Source',
    styleBlock: 'Cinematic',
  }),
  world: {
    characters: [
      {
        id: 'src-hero',
        universeId: 'src-universe',
        name: 'Hero',
        aliases: ['H'],
        bible: 'A tall lion.',
        voice: 'Deep.',
        traits: '',
        relationships: '',
        looks: [
          {
            id: 'src-look-suit',
            name: 'Suit',
            description: 'Black suit.',
            referenceAssetIds: ['src-asset-hero-v2', 'src-asset-car'],
          },
        ],
      },
      {
        id: 'src-friend',
        universeId: 'src-universe',
        name: 'Friend',
        aliases: [],
        bible: 'A bear.',
        voice: '',
        traits: '',
        relationships: '',
        looks: [
          {
            id: 'src-look-uniform',
            name: 'Uniform',
            description: 'Orange.',
            referenceAssetIds: [],
          },
        ],
      },
    ],
    locations: [
      {
        id: 'src-location',
        universeId: 'src-universe',
        name: 'Mansion',
        description: 'Marble.',
        referenceAssetIds: ['src-asset-mansion'],
      },
    ],
    assets: [
      {
        id: 'src-asset-hero-v1',
        universeId: 'src-universe',
        lineageId: 'src-asset-hero-v1',
        version: 1,
        kind: 'image',
        origin: 'upload',
        name: 'Hero',
        description: '',
        tags: ['hero'],
        blobKey: 'blob-hero-1',
        createdAt: 1,
      },
      {
        id: 'src-asset-hero-v2',
        universeId: 'src-universe',
        lineageId: 'src-asset-hero-v1',
        version: 2,
        kind: 'image',
        origin: 'upload',
        name: 'Hero',
        description: '',
        tags: ['hero'],
        blobKey: 'blob-hero-2',
        createdAt: 2,
      },
      {
        id: 'src-asset-car',
        universeId: 'src-universe',
        lineageId: 'src-asset-car',
        version: 1,
        kind: 'image',
        origin: 'upload',
        name: 'Car',
        description: 'Gold car.',
        tags: [],
        createdAt: 1,
      },
      {
        id: 'src-asset-mansion',
        universeId: 'src-universe',
        lineageId: 'src-asset-mansion',
        version: 1,
        kind: 'image',
        origin: 'upload',
        name: 'Mansion',
        description: '',
        tags: [],
        blobKey: 'blob-mansion',
        createdAt: 1,
      },
      {
        id: 'src-asset-frame',
        universeId: 'src-universe',
        lineageId: 'src-asset-frame',
        version: 1,
        kind: 'image',
        origin: 'frame',
        name: 'Last frame',
        description: '',
        tags: [],
        blobKey: 'blob-frame',
        createdAt: 3,
      },
    ],
    canon: [
      {
        id: 'src-canon',
        universeId: 'src-universe',
        text: 'Hero owns the car.',
        sourceStoryId: 'src-story',
        status: 'active',
        createdAt: 1,
      },
    ],
    arcs: [
      {
        id: 'src-arc',
        universeId: 'src-universe',
        title: 'Rise',
        description: 'Friend rises.',
        beats: [
          { id: 'src-beat-1', text: 'Gets the car', done: true },
          { id: 'src-beat-2', text: 'Opens a shop', done: false },
        ],
        status: 'open',
      },
    ],
  },
  stories: [
    createMovieStory({
      id: 'src-story',
      universeId: 'src-universe',
      now: 1,
      title: 'Episode 1',
      logline: 'Hero tests Friend.',
      cast: [
        { characterId: 'src-hero', lookId: 'src-look-suit' },
        { characterId: 'src-friend', lookId: 'src-look-uniform' },
      ],
      locationIds: ['src-location'],
      assetIds: ['src-asset-car'],
      arcIds: ['src-arc'],
      sceneIds: ['src-scene-2', 'src-scene-1'],
      budget: 5,
      finalExportAssetId: 'src-asset-frame',
    }),
  ],
  scenes: [
    {
      id: 'src-scene-1',
      storyId: 'src-story',
      type: 'generated',
      title: 'Cafe',
      action: 'Hero waits at the cafe.',
      camera: 'Wide.',
      dialogue: [
        {
          id: 'src-line-1',
          speaker: { type: 'character', characterId: 'src-friend' },
          line: 'Namaste.',
          delivery: 'Warm.',
        },
        {
          id: 'src-line-2',
          speaker: { type: 'character', characterId: 'src-hero' },
          line: 'Baitho.',
          delivery: 'Slow.',
        },
      ],
      audioNotes: 'Waves.',
      durationSec: 6,
      cast: [
        { characterId: 'src-hero', lookId: 'src-look-suit' },
        { characterId: 'src-friend', lookId: 'src-look-uniform' },
      ],
      locationId: 'src-location',
      assetIds: ['src-asset-car'],
      chainFromPrevious: true,
      startFrameAssetId: 'src-asset-frame',
      seed: 42,
      approvedTakeId: 'src-take-ready',
      aiDecisions: [
        { id: 'src-decision', source: 'gap-fill', field: 'camera', value: 'Wide', createdAt: 1 },
      ],
    },
    {
      id: 'src-scene-2',
      storyId: 'src-story',
      type: 'insert',
      title: 'Invite',
      action: '',
      camera: '',
      dialogue: [],
      audioNotes: '',
      durationSec: 3,
      cast: [],
      assetIds: [],
      chainFromPrevious: false,
      insert: { assetId: 'src-asset-mansion', layout: 'phone-screen' },
      aiDecisions: [],
    },
  ],
  takes: [
    take({
      id: 'src-take-ready',
      sceneId: 'src-scene-1',
      status: 'ready',
      jobId: 'job-1',
      estimatedCost: 0.4,
      actualCost: 0.5,
      mediaBlobKey: 'blob-take',
      contactSheetBlobKey: 'blob-sheet',
      references: [
        { assetId: 'src-asset-hero-v2', version: 2, role: 'character', characterId: 'src-hero' },
        { assetId: 'src-asset-mansion', version: 1, role: 'location' },
      ],
      droppedReferences: [{ assetId: 'src-asset-car', version: 1, role: 'scene-asset' }],
      lastFrameAssetId: 'src-asset-frame',
      checks: {
        consistency: {
          model: 'vision',
          cost: 0.01,
          checkedAt: 11,
          otherIssues: [],
          characters: [
            { characterId: 'src-hero', present: true, matchesReference: true, notes: '' },
          ],
        },
      },
      aiDecisions: [
        { id: 'src-take-decision', source: 'gap-fill', field: 'look', value: 'Suit', createdAt: 1 },
      ],
    }),
    take({ id: 'src-take-failed', sceneId: 'src-scene-1', status: 'failed', actualCost: 0.2 }),
    take({ id: 'src-take-running', sceneId: 'src-scene-1', status: 'generating', jobId: 'job-2' }),
    take({ id: 'src-take-deleted', sceneId: 'src-scene-1', status: 'ready', deletedAt: 20 }),
  ],
});

/** Collects every string in a value, with the path it was found at. */
export const stringsIn = (value: unknown, path = '$'): Array<[string, string]> => {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value))
    return value.flatMap((entry, index) => stringsIn(entry, `${path}[${index}]`));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, entry]) => stringsIn(entry, `${path}.${key}`));
  return [];
};

/** Fails when any reference inside the bundle points at a record that is not in the bundle. */
export const assertIntegrity = (bundle: MovieUniverseBundle) => {
  const { universe, world, stories, scenes, takes } = bundle;
  const assetIds = new Set(world.assets.map(({ id }) => id));
  const characters = new Map(world.characters.map((character) => [character.id, character]));
  const locationIds = new Set(world.locations.map(({ id }) => id));
  const arcIds = new Set(world.arcs.map(({ id }) => id));
  const storyIds = new Set(stories.map(({ id }) => id));
  const sceneIds = new Set(scenes.map(({ id }) => id));
  const takeIds = new Set(takes.map(({ id }) => id));
  const checkCast = (cast: { characterId: string; lookId: string }[]) => {
    for (const member of cast) {
      const character = characters.get(member.characterId);
      assert.ok(character, `cast character ${member.characterId}`);
      assert.ok(
        character.looks.some(({ id }) => id === member.lookId),
        `cast look ${member.lookId}`
      );
    }
  };

  for (const record of [
    ...world.characters,
    ...world.locations,
    ...world.assets,
    ...world.canon,
    ...world.arcs,
  ])
    assert.equal(record.universeId, universe.id);
  for (const character of world.characters)
    for (const look of character.looks)
      for (const assetId of look.referenceAssetIds)
        assert.ok(assetIds.has(assetId), `look asset ${assetId}`);
  for (const location of world.locations)
    for (const assetId of location.referenceAssetIds) assert.ok(assetIds.has(assetId));
  const lineages = new Map<string, Set<number>>();
  for (const asset of world.assets) {
    const versions = lineages.get(asset.lineageId) ?? new Set<number>();
    assert.ok(!versions.has(asset.version), 'duplicate asset version');
    versions.add(asset.version);
    lineages.set(asset.lineageId, versions);
  }
  for (const fact of world.canon)
    if (fact.sourceStoryId) assert.ok(storyIds.has(fact.sourceStoryId));
  for (const story of stories) {
    assert.equal(story.universeId, universe.id);
    checkCast(story.cast);
    for (const id of story.locationIds) assert.ok(locationIds.has(id));
    for (const id of story.assetIds) assert.ok(assetIds.has(id));
    for (const id of story.arcIds) assert.ok(arcIds.has(id));
    for (const id of story.sceneIds) assert.ok(sceneIds.has(id), `story scene ${id}`);
    if (story.finalExportAssetId) assert.ok(assetIds.has(story.finalExportAssetId));
  }
  for (const scene of scenes) {
    assert.ok(storyIds.has(scene.storyId));
    checkCast(scene.cast);
    if (scene.locationId) assert.ok(locationIds.has(scene.locationId));
    for (const id of scene.assetIds) assert.ok(assetIds.has(id));
    if (scene.approvedTakeId) assert.ok(takeIds.has(scene.approvedTakeId));
    if (scene.startFrameAssetId) assert.ok(assetIds.has(scene.startFrameAssetId), 'start frame');
    if (scene.insert?.assetId) assert.ok(assetIds.has(scene.insert.assetId));
    const story = stories.find(({ id }) => id === scene.storyId);
    for (const { speaker } of scene.dialogue) {
      if (speaker.type === 'character') assert.ok(characters.has(speaker.characterId));
      else
        assert.ok(
          story?.speakerSlots.some(({ id }) => id === speaker.slotId),
          'slot'
        );
    }
  }
  for (const take of takes) {
    assert.ok(sceneIds.has(take.sceneId));
    for (const reference of [...take.references, ...take.droppedReferences]) {
      assert.ok(assetIds.has(reference.assetId));
      if (reference.characterId) assert.ok(characters.has(reference.characterId));
    }
    if (take.lastFrameAssetId) assert.ok(assetIds.has(take.lastFrameAssetId));
    if (take.firstFrameAssetId) assert.ok(assetIds.has(take.firstFrameAssetId));
  }
};
