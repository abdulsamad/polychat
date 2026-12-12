import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createUniverseFromTemplate,
  duplicateUniverse,
  importIntoUniverse,
  saveAsTemplate,
} from '../src/movie/copy';
import { emptyMovieWorld } from '../src/movie/defaults';
import { assertIntegrity, idFactory, sourceBundle, stringsIn } from './movie-fixtures';

/** Source ids all start with "src-", so any such string left in a copy points at the source. */
const sourcePointers = (value: unknown, allowed: string[] = []) =>
  stringsIn(value).filter(([path, text]) => text.startsWith('src-') && !allowed.includes(path));

test('duplicating a universe remaps every id and keeps references inside the copy', () => {
  const source = sourceBundle();
  const before = structuredClone(source);
  const copy = duplicateUniverse(source, {
    includeStories: true,
    newId: idFactory('new'),
    now: 100,
  });

  assert.deepEqual(source, before, 'the source is not mutated');
  assertIntegrity(copy);
  assert.deepEqual(sourcePointers(copy, ['$.universe.sourceUniverseId']), []);
  assert.equal(copy.universe.sourceUniverseId, 'src-universe');
  assert.equal(copy.universe.name, 'Source copy');
  assert.equal(copy.universe.createdAt, 100);
  assert.equal(copy.world.characters.length, 2);
  assert.equal(copy.world.assets.length, 5);

  const [heroV1, heroV2] = copy.world.assets;
  assert.equal(heroV1.lineageId, heroV2.lineageId, 'versions of one asset stay in one lineage');
  assert.equal(heroV1.lineageId, heroV1.id, 'the lineage still starts at version 1');
  assert.equal(heroV2.blobKey, 'blob-hero-2', 'immutable blobs are shared by key');

  const [story] = copy.stories;
  assert.equal(story.sceneIds.length, 2);
  assert.equal(
    copy.scenes.find(({ id }) => id === story.sceneIds[0])?.title,
    'Invite',
    'order kept'
  );
  assert.equal(story.budget, 5);
  assert.equal(copy.world.canon[0].sourceStoryId, story.id);
});

test('a duplicate copies only finished takes, without job ids or spend', () => {
  const copy = duplicateUniverse(sourceBundle(), {
    includeStories: true,
    newId: idFactory('new'),
    now: 100,
  });

  assert.equal(copy.takes.length, 1);
  const [take] = copy.takes;
  assert.equal(take.status, 'ready');
  assert.equal('jobId' in take, false);
  assert.equal('estimatedCost' in take, false);
  assert.equal('actualCost' in take, false);
  assert.equal(take.checks?.consistency?.cost, undefined);
  assert.equal(take.mediaBlobKey, 'blob-take');
  assert.equal(take.references.length, 2);
  assert.equal(take.droppedReferences.length, 1);
  const cafe = copy.scenes.find(({ title }) => title === 'Cafe');
  assert.equal(cafe?.approvedTakeId, take.id);
  assert.equal(cafe?.seed, 42);
});

test('a duplicate without stories drops story links but keeps the world', () => {
  const copy = duplicateUniverse(sourceBundle(), {
    includeStories: false,
    newId: idFactory('new'),
    now: 100,
    name: 'World only',
  });

  assertIntegrity(copy);
  assert.deepEqual(sourcePointers(copy, ['$.universe.sourceUniverseId']), []);
  assert.equal(copy.universe.name, 'World only');
  assert.deepEqual([copy.stories, copy.scenes, copy.takes], [[], [], []]);
  assert.equal('sourceStoryId' in copy.world.canon[0], false);
  assert.equal(copy.world.arcs[0].beats[0].done, true, 'arc progress is part of the world');
});

test('copies are deterministic for the same input and id sequence', () => {
  const first = duplicateUniverse(sourceBundle(), {
    includeStories: true,
    newId: idFactory('n'),
    now: 5,
  });
  const second = duplicateUniverse(sourceBundle(), {
    includeStories: true,
    newId: idFactory('n'),
    now: 5,
  });
  assert.deepEqual(first, second);
  assert.deepEqual(
    saveAsTemplate(sourceBundle(), { newId: idFactory('t'), now: 5 }),
    saveAsTemplate(sourceBundle(), { newId: idFactory('t'), now: 5 })
  );
});

test('a template keeps structure only', () => {
  const template = saveAsTemplate(sourceBundle(), { newId: idFactory('tpl'), now: 100 });

  assertIntegrity(template);
  assert.deepEqual(sourcePointers(template, ['$.universe.sourceUniverseId']), []);
  assert.equal(template.universe.isTemplate, true);
  assert.equal(template.universe.name, 'Source template');
  assert.equal(template.universe.styleBlock, 'Cinematic');
  assert.deepEqual(
    [
      template.world.characters,
      template.world.locations,
      template.world.assets,
      template.world.canon,
      template.takes,
    ],
    [[], [], [], [], []]
  );
  const [arc] = template.world.arcs;
  assert.deepEqual(
    arc.beats.map(({ text, done }) => ({ text, done })),
    [
      { text: 'Gets the car', done: false },
      { text: 'Opens a shop', done: false },
    ]
  );
  assert.equal(arc.status, 'open');

  const [story] = template.stories;
  assert.deepEqual(
    {
      logline: story.logline,
      cast: story.cast,
      locationIds: story.locationIds,
      assetIds: story.assetIds,
    },
    { logline: '', cast: [], locationIds: [], assetIds: [] }
  );
  assert.deepEqual(story.arcIds, [arc.id]);
  assert.equal(story.budget, undefined);
  assert.deepEqual(
    story.speakerSlots.map(({ label }) => label),
    ['Speaker 1', 'Speaker 2'],
    'one slot per distinct speaker, in order of first appearance'
  );

  const scenes = story.sceneIds.map((id) => template.scenes.find((scene) => scene.id === id)!);
  assert.deepEqual(
    scenes.map(({ title, type, durationSec }) => ({ title, type, durationSec })),
    [
      { title: 'Invite', type: 'insert', durationSec: 3 },
      { title: 'Cafe', type: 'generated', durationSec: 6 },
    ]
  );
  const cafe = scenes[1];
  assert.deepEqual(
    { action: cafe.action, cast: cafe.cast, approvedTakeId: cafe.approvedTakeId, seed: cafe.seed },
    { action: '', cast: [], approvedTakeId: undefined, seed: undefined }
  );
  assert.deepEqual(
    cafe.dialogue.map(({ speaker, line }) => ({ speaker, line })),
    [
      { speaker: { type: 'slot', slotId: story.speakerSlots[0].id }, line: '' },
      { speaker: { type: 'slot', slotId: story.speakerSlots[1].id }, line: '' },
    ]
  );
  assert.deepEqual(scenes[0].insert, { layout: 'phone-screen' });
  assert.equal(
    stringsIn(template).some(([, text]) => text.startsWith('blob-')),
    false,
    'no media'
  );
});

test('a universe made from a template is independent of the template', () => {
  const template = saveAsTemplate(sourceBundle(), { newId: idFactory('tpl'), now: 100 });
  const universe = createUniverseFromTemplate(template, { newId: idFactory('new'), now: 200 });

  assertIntegrity(universe);
  assert.equal(universe.universe.isTemplate, false);
  assert.equal(universe.universe.name, 'Source');
  assert.equal(universe.universe.sourceUniverseId, template.universe.id);
  const templateIds = new Set(
    stringsIn(template)
      .filter(([path]) => /\.id$/.test(path))
      .map(([, id]) => id)
  );
  assert.equal(
    stringsIn(universe).some(
      ([path, text]) => path !== '$.universe.sourceUniverseId' && templateIds.has(text)
    ),
    false
  );
  assert.equal(universe.stories[0].speakerSlots.length, 2, 'slots remain to be filled');
});

test('importing a character copies its looks and only the asset versions they use', () => {
  const source = sourceBundle();
  const target = { universeId: 'target', world: emptyMovieWorld() };
  const { world, importedId } = importIntoUniverse(
    source.world,
    target,
    { type: 'character', id: 'src-hero' },
    { newId: idFactory('imp'), now: 300 }
  );

  assert.deepEqual(sourcePointers(world), []);
  assert.equal(target.world.characters.length, 0, 'the target world is not mutated');
  const character = world.characters[0];
  assert.equal(character.id, importedId);
  assert.equal(character.universeId, 'target');
  assert.equal(character.name, 'Hero');
  assert.deepEqual(
    world.assets.map(({ name, version, blobKey, universeId }) => ({
      name,
      version,
      blobKey,
      universeId,
    })),
    [
      { name: 'Hero', version: 1, blobKey: 'blob-hero-2', universeId: 'target' },
      { name: 'Car', version: 1, blobKey: undefined, universeId: 'target' },
    ]
  );
  assert.deepEqual(
    character.looks[0].referenceAssetIds,
    world.assets.map(({ id }) => id)
  );
  for (const asset of world.assets) assert.equal(asset.lineageId, asset.id, 'a new lineage');
});

test('importing a location or asset copies it with new ids', () => {
  const source = sourceBundle();
  const target = { universeId: 'target', world: emptyMovieWorld() };
  const options = { newId: idFactory('imp'), now: 300 };

  const location = importIntoUniverse(
    source.world,
    target,
    { type: 'location', id: 'src-location' },
    options
  );
  assert.deepEqual(sourcePointers(location.world), []);
  assert.equal(location.world.locations[0].referenceAssetIds[0], location.world.assets[0].id);

  const asset = importIntoUniverse(
    source.world,
    target,
    { type: 'asset', id: 'src-asset-mansion' },
    options
  );
  assert.deepEqual(sourcePointers(asset.world), []);
  assert.equal(asset.world.assets[0].id, asset.importedId);

  assert.throws(
    () => importIntoUniverse(source.world, target, { type: 'character', id: 'missing' }, options),
    /no longer/
  );
});
