import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  analyzeAudioSamples,
  evaluateTechnicalChecks,
  loudnessGainDb,
  summarizeChecks,
} from '../src/movie/checks';
import { createMovieStory, createMovieUniverse } from '../src/movie/defaults';
import { canCopyClips, planStoryExport, type MovieClipFormat } from '../src/movie/export';
import { planSceneRender, type MovieSceneContext } from '../src/movie/render';
import type { MovieAsset, MovieScene, MovieTake } from '../src/movie/types';

const asset = (
  id: string,
  kind: MovieAsset['kind'] = 'image',
  blobKey: string | null = `blob-${id}`
): MovieAsset => ({
  id,
  universeId: 'u',
  lineageId: id,
  version: 1,
  kind,
  origin: id.startsWith('frame') ? 'frame' : 'upload',
  name: id,
  description: '',
  tags: [],
  ...(blobKey ? { blobKey } : {}),
  createdAt: 1,
});

const scene = (fields: Partial<MovieScene> & Pick<MovieScene, 'id'>): MovieScene => ({
  storyId: 'story',
  type: 'generated',
  title: fields.id,
  action: 'Bholu parks the gold car outside the cafe and waves.',
  camera: '',
  dialogue: [],
  audioNotes: '',
  durationSec: 8,
  cast: [{ characterId: 'bholu', lookId: 'uniform' }],
  locationId: 'cafe',
  assetIds: [],
  chainFromPrevious: false,
  aiDecisions: [],
  ...fields,
});

const take = (fields: Partial<MovieTake> & Pick<MovieTake, 'id' | 'sceneId'>): MovieTake => ({
  tier: 'draft',
  model: 'm',
  settings: { durationSec: 8, resolution: '720p', aspectRatio: '9:16', generateAudio: true },
  assembledPrompt: '',
  references: [],
  droppedReferences: [],
  status: 'ready',
  mediaBlobKey: `media-${fields.id}`,
  aiDecisions: [],
  createdAt: 1,
  ...fields,
});

const chainedContext = (chainStart: MovieScene['chainStart']): MovieSceneContext => {
  const first = scene({ id: 'one', approvedTakeId: 'take-one' });
  const second = scene({ id: 'two', chainFromPrevious: true, chainStart });
  return {
    universe: createMovieUniverse({
      id: 'u',
      now: 1,
      defaults: {
        draftModel: 'm',
        finalModel: 'm',
        imageModel: 'i',
        aspectRatio: '9:16',
        resolution: '720p',
        generateAudio: true,
      },
    }),
    story: createMovieStory({ id: 'story', universeId: 'u', now: 1, sceneIds: ['one', 'two'] }),
    scene: second,
    scenes: [first, second],
    world: {
      characters: [
        {
          id: 'bholu',
          universeId: 'u',
          name: 'Bholu',
          aliases: [],
          bible: 'Bear Man.',
          voice: '',
          traits: '',
          relationships: '',
          looks: [
            {
              id: 'uniform',
              name: 'Uniform',
              description: 'Orange.',
              referenceAssetIds: ['bholu-img'],
            },
          ],
        },
      ],
      locations: [
        {
          id: 'cafe',
          universeId: 'u',
          name: 'Cafe',
          description: '',
          referenceAssetIds: ['cafe-img'],
        },
      ],
      assets: [asset('bholu-img'), asset('cafe-img'), asset('frame-last')],
      canon: [],
      arcs: [],
    },
    takes: [take({ id: 'take-one', sceneId: 'one', lastFrameAssetId: 'frame-last' })],
  };
};

const capabilities = {
  durations: [8],
  resolutions: ['720p'],
  aspectRatios: ['9:16'],
  generateAudio: true,
  frameImages: ['first_frame', 'last_frame'],
  pricingSkus: { duration_seconds: '0.1' },
};

test('by default the previous last frame is one more reference after the cast and location', () => {
  const plan = planSceneRender(chainedContext(undefined), {
    tier: 'draft',
    capabilities,
    hasApiKey: true,
  });
  assert.deepEqual(
    plan.references.map(({ role, assetId }) => `${role}:${assetId}`),
    ['character:bholu-img', 'location:cafe-img', 'previous-frame:frame-last']
  );
  assert.match(plan.prompt, /continues directly from reference image 3/);
  assert.deepEqual(plan.issues, []);
});

test('exact-frame chaining sends only the frame and says so', () => {
  const plan = planSceneRender(chainedContext('exact'), {
    tier: 'draft',
    capabilities,
    hasApiKey: true,
  });
  assert.deepEqual(
    plan.references.map(({ role, assetId }) => `${role}:${assetId}`),
    ['first-frame:frame-last']
  );
  assert.match(plan.prompt, /starts exactly on the provided first frame/);
  assert.equal(plan.prompt.includes('matches reference image'), false, 'no reference numbers');
  assert.deepEqual(
    plan.issues.map(({ code }) => code),
    ['exact-frame-only']
  );

  const unsupported = planSceneRender(chainedContext('exact'), {
    tier: 'draft',
    capabilities: { ...capabilities, frameImages: ['last_frame'] },
    hasApiKey: true,
  });
  assert.ok(
    unsupported.issues.some(
      ({ code, level }) => code === 'unsupported-first-frame' && level === 'hard'
    )
  );

  const preview = planSceneRender(chainedContext('exact'), {
    tier: 'preview',
    imagePricing: [[{ billable: 'output_image', unit: 'image', cost_usd: 0.02 }]],
    hasApiKey: true,
  });
  assert.equal(
    preview.references.at(-1)?.role,
    'previous-frame',
    'a still uses the frame as a reference'
  );

  const ctx = chainedContext('exact');
  const noFrame = { ...ctx, takes: [take({ id: 'take-one', sceneId: 'one' })] };
  const issues = planSceneRender(noFrame, { tier: 'draft', capabilities, hasApiKey: true }).issues;
  assert.ok(issues.some(({ code, level }) => code === 'chain-no-frame' && level === 'error'));
});

test('a start frame locks how draft and final renders begin, and previews still make one', () => {
  const base = chainedContext(undefined);
  const keyed = (fields: Partial<MovieScene>, assets = base.world.assets) => {
    const second = { ...base.scene, ...fields };
    return {
      ...base,
      scene: second,
      scenes: [base.scenes[0], second],
      world: { ...base.world, assets: [...assets, asset('frame-start')] },
    };
  };
  const plan = planSceneRender(keyed({ startFrameAssetId: 'frame-start' }), {
    tier: 'draft',
    capabilities,
    hasApiKey: true,
  });
  assert.deepEqual(
    plan.references.map(({ role, assetId }) => `${role}:${assetId}`),
    ['first-frame:frame-start'],
    'the start frame replaces the chained previous frame'
  );
  assert.match(plan.prompt, /starts exactly on the provided first frame and continues the action/);
  assert.equal(plan.prompt.includes('previous scene'), false);
  assert.deepEqual(
    plan.issues.map(({ code }) => code),
    ['start-frame-replaces-chain']
  );

  const unchained = planSceneRender(
    keyed({ startFrameAssetId: 'frame-start', chainFromPrevious: false }),
    { tier: 'draft', capabilities, hasApiKey: true }
  );
  assert.deepEqual(unchained.issues, [], 'no chain checks once a start frame is set');

  const preview = planSceneRender(keyed({ startFrameAssetId: 'frame-start' }), {
    tier: 'preview',
    imagePricing: [[{ billable: 'output_image', unit: 'image', cost_usd: 0.02 }]],
    hasApiKey: true,
  });
  assert.deepEqual(
    preview.references.map(({ role }) => role),
    ['character', 'location', 'previous-frame'],
    'a preview uses the references, so a new start frame can be made'
  );
  assert.match(preview.prompt, /single still frame showing the opening moment of the shot/);

  const unsupported = planSceneRender(keyed({ startFrameAssetId: 'frame-start' }), {
    tier: 'draft',
    capabilities: { ...capabilities, frameImages: ['last_frame'] },
    hasApiKey: true,
  });
  assert.ok(
    unsupported.issues.some(
      ({ code, level }) => code === 'unsupported-first-frame' && level === 'hard'
    )
  );

  const missing = planSceneRender(keyed({ startFrameAssetId: 'frame-gone' }), {
    tier: 'draft',
    capabilities,
    hasApiKey: true,
  });
  assert.deepEqual(
    missing.references.map(({ role }) => role),
    ['character', 'location', 'previous-frame'],
    'a missing start frame falls back to the references instead of sending none'
  );
  assert.ok(
    missing.issues.some(({ code, level }) => code === 'start-frame-missing' && level === 'error')
  );
});

test('a start frame counts as used, and a replaced one goes once nothing points at it', async () => {
  const { findMovieUsages, removeUnusedFrame } = await import('../src/movie/references');
  const ctx = chainedContext(undefined);
  const keyed = { ...ctx.scene, startFrameAssetId: 'frame-start' };
  const world = { ...ctx.world, assets: [...ctx.world.assets, asset('frame-start')] };
  assert.deepEqual(
    findMovieUsages(new Set(['frame-start']), { world, scenes: [keyed] }).map(({ id }) => id),
    ['two']
  );
  assert.equal(
    removeUnusedFrame(world, 'frame-start', { scenes: [keyed], takes: [] }),
    world,
    'kept while the scene starts on it'
  );
  const rendered = take({
    id: 'rendered',
    sceneId: 'two',
    references: [{ assetId: 'frame-start', version: 1, role: 'first-frame' }],
  });
  assert.equal(
    removeUnusedFrame(world, 'frame-start', { scenes: [ctx.scene], takes: [rendered] }),
    world,
    'kept while a take records it as sent'
  );
  assert.equal(
    removeUnusedFrame(world, 'frame-start', { scenes: [ctx.scene], takes: [] }).assets.some(
      ({ id }) => id === 'frame-start'
    ),
    false
  );
  assert.equal(
    removeUnusedFrame(world, 'cafe-img', { scenes: [], takes: [] }),
    world,
    'only frames are ever removed'
  );
});

test('technical checks compare the clip with what was requested, with tolerance', () => {
  const requested = { durationSec: 8, resolution: '720p', aspectRatio: '9:16' };
  assert.deepEqual(
    evaluateTechnicalChecks(requested, {
      durationSec: 8.04,
      width: 720,
      height: 1280,
      hasAudio: true,
    }),
    {
      durationSec: 8.04,
      width: 720,
      height: 1280,
      hasAudio: true,
      durationMatches: true,
      resolutionMatches: true,
      aspectRatioMatches: true,
    }
  );
  const off = evaluateTechnicalChecks(requested, {
    durationSec: 5,
    width: 1920,
    height: 1080,
    hasAudio: false,
  });
  assert.deepEqual(
    [off.durationMatches, off.resolutionMatches, off.aspectRatioMatches, off.hasAudio],
    [false, false, false, false]
  );
  assert.equal(
    evaluateTechnicalChecks(
      { ...requested, resolution: '1K' },
      { durationSec: 8, width: 720, height: 1280, hasAudio: true }
    ).resolutionMatches,
    null
  );
  assert.deepEqual(summarizeChecks({ technical: off }), [
    'Runs 5s',
    '1920x1080',
    'Wrong shape',
    'No audio',
  ]);
});

test('audio analysis reports levels and long silences', () => {
  const sampleRate = 1000;
  const tone = (seconds: number, amplitude: number) =>
    Array.from({ length: seconds * sampleRate }, (_, index) => amplitude * Math.sin(index / 3));
  const samples = Float32Array.from([...tone(1, 0.5), ...tone(2, 0), ...tone(1, 0.5)]);
  const result = analyzeAudioSamples([samples, samples], sampleRate);
  assert.ok(result.peakDb > -6.1 && result.peakDb <= -6, `peak ${result.peakDb}`);
  assert.ok(result.rmsDb < result.peakDb);
  assert.deepEqual(result.silentGaps, [{ startSec: 1, endSec: 3 }]);
  assert.deepEqual(analyzeAudioSamples([], sampleRate), {
    peakDb: -120,
    rmsDb: -120,
    silentGaps: [],
  });
  assert.deepEqual(
    summarizeChecks({ audio: { peakDb: 0, rmsDb: -10, silentGaps: [{ startSec: 1, endSec: 3 }] } }),
    ['Audio clipping', '1 silent gap']
  );
});

test('loudness gain moves a clip toward the target, within limits, and never boosts silence', () => {
  assert.equal(loudnessGainDb(-26), 6);
  assert.equal(loudnessGainDb(-14), -6);
  assert.equal(loudnessGainDb(-40), 12);
  assert.equal(loudnessGainDb(-70), 0);
  assert.equal(loudnessGainDb(undefined), 0);
});

test('the export plan follows story order and names what is missing', () => {
  const scenes = [
    scene({ id: 'a', approvedTakeId: 'a-take' }),
    scene({
      id: 'b',
      type: 'insert',
      durationSec: 3,
      insert: { assetId: 'invite', layout: 'phone-screen', soundAssetId: 'ding' },
    }),
    scene({ id: 'c' }),
    scene({ id: 'd', type: 'insert', durationSec: 3, insert: { layout: 'full-frame' } }),
    scene({ id: 'e', approvedTakeId: 'e-preview' }),
  ];
  const takes = [
    take({
      id: 'a-take',
      sceneId: 'a',
      checks: {
        technical: {
          durationSec: 7.9,
          width: 720,
          height: 1280,
          hasAudio: true,
          durationMatches: true,
          resolutionMatches: true,
          aspectRatioMatches: true,
        },
      },
    }),
    take({ id: 'e-preview', sceneId: 'e', tier: 'preview' }),
  ];
  const plan = planStoryExport(scenes, takes, [asset('invite'), asset('ding', 'audio')]);
  assert.deepEqual(
    plan.segments.map(
      (segment) =>
        `${segment.number}:${segment.kind}:${segment.durationSec}${segment.kind === 'insert' ? `:${segment.sound?.id ?? ''}` : ''}`
    ),
    ['1:take:7.9', '2:insert:3:ding']
  );
  assert.deepEqual(
    plan.missing.map(({ number }) => number),
    [3, 4, 5]
  );
  assert.equal(plan.durationSec, 10.9);
});

test('clips are copied without re-encoding only when everything matches', () => {
  const clip: MovieClipFormat = {
    video: { codec: 'avc', width: 720, height: 1280, description: 'aa' },
    audio: { codec: 'aac', sampleRate: 48000, channels: 2, description: 'bb' },
  };
  const options = { hasInserts: false, evenLoudness: false, endCard: false };
  assert.equal(canCopyClips([clip, structuredClone(clip)], options), true);
  assert.equal(
    canCopyClips([clip, { ...clip, video: { ...clip.video!, description: 'cc' } }], options),
    false
  );
  assert.equal(canCopyClips([clip, { ...clip, audio: null }], options), false);
  assert.equal(canCopyClips([clip], { ...options, evenLoudness: true }), false);
  assert.equal(canCopyClips([clip], { ...options, hasInserts: true }), false);
  assert.equal(canCopyClips([], options), false);
});

test('deleting a take removes its frames unless another take still uses them', async () => {
  const { removeTakeFrames } = await import('../src/movie/references');
  const world = {
    characters: [],
    locations: [],
    assets: [asset('frame-first'), asset('frame-last'), asset('frame-other')],
    canon: [],
    arcs: [],
  };
  const removed = take({
    id: 'old',
    sceneId: 'a',
    firstFrameAssetId: 'frame-first',
    lastFrameAssetId: 'frame-last',
  });
  const continuing = take({
    id: 'next',
    sceneId: 'b',
    references: [{ assetId: 'frame-last', version: 1, role: 'previous-frame' }],
  });
  assert.deepEqual(
    removeTakeFrames(world, [removed], [continuing]).assets.map(({ id }) => id),
    ['frame-last', 'frame-other']
  );
  assert.deepEqual(
    removeTakeFrames(world, [removed], []).assets.map(({ id }) => id),
    ['frame-other']
  );
  assert.equal(
    removeTakeFrames(world, [take({ id: 'x', sceneId: 'a' })], []),
    world,
    'unchanged when there is nothing to remove'
  );
  assert.deepEqual(summarizeChecks({ audio: { peakDb: -80, rmsDb: -90, silentGaps: [] } }), [
    'Silent audio',
  ]);
});
