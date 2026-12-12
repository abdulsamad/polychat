import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addAssetVersion, assetLineage, latestAssetVersions } from '../src/movie/assets';
import { formatCharacterBlock } from '../src/movie/prompt';
import { collectMovieBlobKeys, findMovieUsages } from '../src/movie/references';
import { planSceneRender } from '../src/movie/render';
import {
  createHalcyonGuardSample,
  MOVIE_SAMPLES,
  movieSampleMediaSchema,
  type MovieSampleKeyframe,
  type MovieSampleMedia,
} from '../src/movie/sample';
import { assertIntegrity, idFactory, sourceBundle } from './movie-fixtures';

test('the Halcyon Guard sample has scripted stories that pass the render checks', () => {
  const { bundle: sample, files } = createHalcyonGuardSample({
    newId: idFactory('halcyon'),
    now: 1,
  });
  assert.deepEqual(files, [], 'text only without media');
  assertIntegrity(sample);
  assert.deepEqual(
    createHalcyonGuardSample({ newId: idFactory('halcyon'), now: 1 }).bundle,
    sample,
    'deterministic'
  );
  assert.equal(
    new Set([...sample.world.characters, ...sample.scenes].map(({ id }) => id)).size,
    sample.world.characters.length + sample.scenes.length,
    'unique ids'
  );
  assert.equal(
    sample.world.assets.every(({ blobKey }) => blobKey === undefined),
    true
  );
  assert.deepEqual(
    sample.stories.map(({ title, sceneIds }) => [title, sceneIds.length]),
    [
      ['First Spark', 16],
      ['The Night Bus', 4],
    ]
  );

  // Veo takes three reference images, cast first. Each unchained First Spark scene must fit its
  // cast, its place and its props in three, or the place is the first thing left out. These
  // scenes need four; each starts on its keyframe, which is then the only image sent, so its
  // place is left out only when that keyframe is removed.
  const needsKeyframe = new Set(['The Cartographer', 'Overload', 'Home']);
  const firstSpark = sample.stories.find(({ title }) => title === 'First Spark')!;
  for (const id of firstSpark.sceneIds) {
    const scene = sample.scenes.find((entry) => entry.id === id)!;
    if (scene.type === 'insert' || scene.chainFromPrevious || needsKeyframe.has(scene.title)) {
      continue;
    }
    assert.ok(
      scene.cast.length + (scene.locationId ? 1 : 0) + scene.assetIds.length <= 3,
      `${scene.title} fits three reference images`
    );
  }

  // With a model chosen, the only blockers left are approving the scene a chained scene follows.
  const universe = {
    ...sample.universe,
    defaults: { ...sample.universe.defaults, draftModel: 'stub/draft' },
  };
  const capabilities = {
    durations: [4, 6, 8],
    resolutions: ['720p'],
    aspectRatios: ['16:9'],
    generateAudio: true,
    pricingSkus: { duration_seconds_with_audio: '0.40' },
  };
  for (const story of sample.stories) {
    const scenes = story.sceneIds.map((id) => sample.scenes.find((scene) => scene.id === id)!);
    for (const scene of scenes) {
      if (scene.type === 'insert') continue;
      const { issues } = planSceneRender(
        { universe, story, scene, scenes, world: sample.world, takes: [] },
        { tier: 'draft', capabilities, hasApiKey: true }
      );
      const blocking = issues.filter(({ level }) => level !== 'warning').map(({ code }) => code);
      assert.deepEqual(
        blocking,
        scene.chainFromPrevious ? ['chain-not-approved'] : [],
        `${story.title} / ${scene.title}`
      );
    }
  }
});

test('every sample builds a consistent universe', () => {
  assert.deepEqual(
    MOVIE_SAMPLES.map(({ id }) => id),
    ['halcyon-guard']
  );
  for (const sample of MOVIE_SAMPLES)
    assertIntegrity(sample.create({ newId: idFactory(sample.id), now: 1 }).bundle);
});

const fakeImage = (file: string) => ({
  file,
  mediaType: 'image/jpeg',
  bytes: 10,
  width: 100,
  height: 150,
});
const fakeSettings = { durationSec: 8, resolution: '720p', aspectRatio: '16:9', seed: 7 };
const fakeKeyframe = (
  name: string,
  references: MovieSampleKeyframe['references']
): MovieSampleKeyframe => ({
  ...fakeImage(`${name}-keyframe.jpg`),
  model: 'stub/image',
  prompt: `keyframe ${name}`,
  settings: { ...fakeSettings, generateAudio: false },
  references,
  droppedReferences: [],
});
const fakeTake = (
  name: string,
  references: MovieSampleMedia['takes'][string]['references']
): MovieSampleMedia['takes'][string] => ({
  file: `${name}.mp4`,
  mediaType: 'video/mp4',
  bytes: 100,
  model: 'stub/video',
  prompt: `prompt ${name}`,
  settings: { ...fakeSettings, generateAudio: true },
  references,
  droppedReferences: [],
  firstFrame: fakeImage(`${name}-first.jpg`),
  lastFrame: fakeImage(`${name}-last.jpg`),
  contactSheet: { file: `${name}-sheet.jpg`, mediaType: 'image/jpeg', bytes: 5 },
  checks: {},
});

test('sample media wires images into the world, keyframes into start frames, and takes into approved scenes', () => {
  const ids = () => ({ newId: idFactory('media'), now: 1 });
  const { imageSlots, takeSlots } = createHalcyonGuardSample(ids());
  assert.deepEqual(
    takeSlots.map(({ key }) => key),
    [
      'first-spark/bridge-ride',
      'first-spark/the-crack',
      'first-spark/the-catch',
      'first-spark/bulwark-arrives',
      'first-spark/the-watcher',
      'first-spark/juno-knows',
      'first-spark/rooftop-offer',
      'first-spark/suit-up',
      'first-spark/the-city-folds',
      'first-spark/into-the-fold',
      'first-spark/the-cartographer',
      'first-spark/overload',
      'first-spark/home',
      'first-spark/tidewire',
      'first-spark/next-time',
    ]
  );
  assert.deepEqual(imageSlots.find(({ key }) => key === 'riya-suit')?.referenceKeys, [
    'riya-street',
  ]);
  assert.equal(imageSlots.find(({ key }) => key === 'news-alert')?.handmade, true);

  const media = movieSampleMediaSchema.parse({
    version: 1,
    images: Object.fromEntries(imageSlots.map(({ key }) => [key, fakeImage(`${key}.jpg`)])),
    keyframes: {
      'first-spark/bridge-ride': fakeKeyframe('bridge', [
        { key: 'riya-street', role: 'character', character: 'riya' },
        { key: 'harbor-bridge', role: 'location' },
      ]),
      // A reference the sample cannot resolve: the keyframe is left out rather than misreported.
      'first-spark/the-crack': fakeKeyframe('crack', [{ key: 'missing', role: 'location' }]),
    },
    takes: {
      'first-spark/bridge-ride': fakeTake('bridge', [
        { key: 'first-spark/bridge-ride#start', role: 'first-frame' },
      ]),
      // Its keyframe was left out, so the take that started on it goes too.
      'first-spark/the-crack': fakeTake('crack', [
        { key: 'first-spark/the-crack#start', role: 'first-frame' },
      ]),
      // Frames of other takes still resolve.
      'first-spark/the-catch': fakeTake('catch', [
        { key: 'first-spark/bridge-ride#last', role: 'previous-frame' },
        { key: 'riya-street', role: 'character', character: 'riya' },
      ]),
    },
  });
  const build = createHalcyonGuardSample(ids(), media);
  const { bundle, files } = build;
  assertIntegrity(bundle);
  assert.deepEqual(createHalcyonGuardSample(ids(), media), build, 'deterministic');

  for (const character of bundle.world.characters)
    for (const look of character.looks) assert.equal(look.referenceAssetIds.length, 1, look.name);
  for (const location of bundle.world.locations)
    assert.equal(location.referenceAssetIds.length, 1, location.name);
  const byName = (name: string) => bundle.world.assets.find((asset) => asset.name === name)!;
  for (const name of ['Halcyon Guard emblem', 'Bridge news alert', "The Cartographer's map"])
    assert.ok(byName(name).blobKey, name);
  const insert = bundle.scenes.find(({ type }) => type === 'insert');
  assert.equal(insert?.insert?.assetId, byName('Bridge news alert').id);

  const scene = (title: string) => bundle.scenes.find((entry) => entry.title === title)!;
  const [keyframe, bridgeTake, catchTake] = bundle.takes;
  assert.equal(bundle.takes.length, 3);
  assert.deepEqual([keyframe.tier, keyframe.status], ['preview', 'ready']);
  assert.equal(keyframe.references.length, 2);

  // The keyframe is the scene's start frame, as "Use as start frame" leaves it.
  const bridge = scene('Bridge at dusk');
  const startFrame = bundle.world.assets.find(({ id }) => id === bridge.startFrameAssetId)!;
  assert.deepEqual(startFrame.tags, ['frame', 'start']);
  assert.equal(startFrame.origin, 'frame');
  assert.equal(startFrame.blobKey, keyframe.mediaBlobKey, 'shares the preview image');
  assert.equal(bridge.approvedTakeId, bridgeTake.id);
  assert.equal(bridge.seed, 7);
  assert.deepEqual(
    bridgeTake.references.map(({ assetId, role }) => [assetId, role]),
    [[startFrame.id, 'first-frame']]
  );

  assert.equal(scene('The crack').startFrameAssetId, undefined);
  assert.equal(scene('The crack').approvedTakeId, undefined);
  assert.equal(catchTake.references[0].assetId, bridgeTake.lastFrameAssetId);
  assert.equal(scene('The catch').approvedTakeId, catchTake.id);

  const blobKeys = files.map(({ blobKey }) => blobKey);
  assert.equal(new Set(blobKeys).size, blobKeys.length, 'one blob key per file');
  assert.equal(
    files.length,
    imageSlots.length + 1 + 2 * 4,
    'images, the keyframe, then video, sheet and 2 frames per take'
  );
  assert.deepEqual(
    new Set(blobKeys),
    collectMovieBlobKeys([bundle.world], bundle.takes),
    'every stored file is used'
  );

  // A scene with a keyframe renders from it alone; one without sends its references.
  const story = bundle.stories[0];
  const storyScenes = story.sceneIds.map((id) => bundle.scenes.find((entry) => entry.id === id)!);
  const plan = (title: string) =>
    planSceneRender(
      {
        universe: {
          ...bundle.universe,
          defaults: { ...bundle.universe.defaults, draftModel: 'stub/draft' },
        },
        story,
        scene: scene(title),
        scenes: storyScenes,
        world: bundle.world,
        takes: bundle.takes,
      },
      {
        tier: 'draft',
        hasApiKey: true,
        capabilities: {
          pricingSkus: { duration_seconds: '0.1' },
          frameImages: ['first_frame', 'last_frame'],
        },
      }
    );
  for (const title of ['Bridge at dusk', 'The crack'])
    assert.deepEqual(
      plan(title)
        .issues.filter(({ level }) => level !== 'warning')
        .map(({ code }) => code),
      [],
      title
    );
  assert.deepEqual(
    plan('Bridge at dusk').references.map(({ role }) => role),
    ['first-frame']
  );
  assert.deepEqual(
    plan('The crack').references.map(({ role }) => role),
    ['character', 'location']
  );
});

test('sample media file names cannot leave the media folder', () => {
  const parse = (file: string) =>
    movieSampleMediaSchema.safeParse({ version: 1, images: { x: fakeImage(file) }, takes: {} })
      .success;
  assert.equal(parse('riya-street.jpg'), true);
  for (const file of ['../secret.jpg', '/etc/passwd', 'a/b.jpg', '.hidden', 'x\\y.jpg'])
    assert.equal(parse(file), false, file);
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
