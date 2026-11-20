import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addAssetVersion, assetLineage, latestAssetVersions } from '../src/movie/assets';
import { formatCharacterBlock } from '../src/movie/prompt';
import { collectMovieBlobKeys, findMovieUsages } from '../src/movie/references';
import { createSampleUniverse } from '../src/movie/sample';
import { assertIntegrity, idFactory, sourceBundle } from './movie-fixtures';

test('the sample universe is text only and internally consistent', () => {
  const sample = createSampleUniverse({ newId: idFactory('sample'), now: 1 });
  assertIntegrity(sample);
  assert.equal(sample.universe.language, 'hi-IN');
  assert.equal(sample.universe.defaults.aspectRatio, '9:16');
  assert.deepEqual(
    sample.world.characters.map(({ name, looks }) => [name, looks.map((look) => look.name)]),
    [
      ['Sheru Bhai', ['Royal suit', 'Beggar disguise', 'Revealed']],
      ['Bholu', ['Delivery uniform']],
      ['Tiger Tony', ['Influencer']],
      ["Bholu's Maa", ['Saree']],
    ]
  );
  assert.equal(
    sample.world.assets.every(({ blobKey }) => blobKey === undefined),
    true
  );
  assert.deepEqual(
    sample.world.canon.map(({ text }) => text),
    ['Tony now knows the old man was Sheru Bhai.', 'Bholu owns the gold car.']
  );
  assert.equal(sample.world.arcs[0].title, "Bholu's rise");
  assert.deepEqual(
    createSampleUniverse({ newId: idFactory('sample'), now: 1 }),
    sample,
    'deterministic'
  );
});

test('a new asset version moves looks and locations but leaves stories pinned', () => {
  const { world, stories } = sourceBundle();
  const { world: next, asset } = addAssetVersion(
    world,
    'src-asset-hero-v1',
    { name: 'Hero (sharper)', blobKey: 'blob-hero-3' },
    { id: 'hero-v3', now: 50 }
  );

  assert.equal(
    asset.version,
    3,
    'numbered after the newest version, even when editing an older one'
  );
  assert.equal(asset.lineageId, 'src-asset-hero-v1');
  assert.deepEqual(asset.tags, ['hero']);
  assert.equal(world.assets.length, 5, 'the original world is not mutated');
  assert.deepEqual(next.characters[0].looks[0].referenceAssetIds, ['hero-v3', 'src-asset-car']);
  assert.deepEqual(stories[0].assetIds, ['src-asset-car']);
  assert.deepEqual(
    assetLineage(next.assets, 'src-asset-hero-v1').map(({ version }) => version),
    [3, 2, 1]
  );
  assert.equal(
    latestAssetVersions(next.assets).find(({ lineageId }) => lineageId === 'src-asset-hero-v1')?.id,
    'hero-v3'
  );
  assert.throws(
    () => addAssetVersion(world, 'missing', {}, { id: 'x', now: 1 }),
    /no longer exists/
  );
});

test('usages list every record that points at a character, location or asset', () => {
  const bundle = sourceBundle();
  const kinds = (ids: string[]) =>
    findMovieUsages(new Set(ids), bundle).map(({ kind, id }) => `${kind}:${id}`);

  assert.deepEqual(kinds(['src-asset-car']), [
    'look:src-look-suit',
    'story:src-story',
    'scene:src-scene-1',
    'take:src-take-ready',
  ]);
  assert.deepEqual(kinds(['src-friend']), ['story:src-story', 'scene:src-scene-1']);
  assert.deepEqual(kinds(['src-location']), ['story:src-story', 'scene:src-scene-1']);
  assert.deepEqual(kinds(['src-asset-mansion']), [
    'location:src-location',
    'scene:src-scene-2',
    'take:src-take-ready',
  ]);
  assert.deepEqual(kinds(['src-asset-hero-v1']), [], 'unused versions can be deleted');
});

test('blob keys cover asset media, take media and contact sheets', () => {
  const { world, takes } = sourceBundle();
  assert.deepEqual([...collectMovieBlobKeys([world], takes)].sort(), [
    'blob-frame',
    'blob-hero-1',
    'blob-hero-2',
    'blob-mansion',
    'blob-sheet',
    'blob-take',
  ]);
});

test('the character block is numbered, verbatim and stable', () => {
  const character = {
    name: ' Sheru Bhai ',
    bible: 'Lion Man.\nScar above left eyebrow.',
    voice: 'Deep bass.',
  };
  const look = { name: 'Royal suit', description: 'Black velvet three-piece.' };
  assert.equal(
    formatCharacterBlock(character, look, 1, 1),
    'Character 1: Sheru Bhai (matches reference image 1).\nLion Man.\nScar above left eyebrow.\nLook "Royal suit": Black velvet three-piece.\nVoice: Deep bass.'
  );
  assert.equal(
    formatCharacterBlock({ name: 'Bholu', bible: '', voice: '' }, undefined, 2),
    'Character 2: Bholu.'
  );
});
