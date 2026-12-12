import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyAiLevel, defaultMovieAiSettings } from '../src/movie/ai';
import { createMovieStory, createMovieUniverse } from '../src/movie/defaults';
import {
  assembleScenePrompt,
  estimateDialogueSeconds,
  fillSpeakerSlots,
  getSceneReadiness,
  planSceneRender,
  readinessGate,
  referenceLimitFor,
  resolveRenderSettings,
  resolveTakeSeed,
  selectSceneReferences,
  type MovieSceneContext,
} from '../src/movie/render';
import type { MovieAsset, MovieScene, MovieTake } from '../src/movie/types';

const image = (
  id: string,
  name: string,
  blobKey: string | undefined = `blob-${id}`
): MovieAsset => ({
  id,
  universeId: 'u',
  lineageId: id,
  version: 1,
  kind: 'image',
  origin: 'upload',
  name,
  description: name === 'Gold hypercar' ? 'A gold hypercar.' : '',
  tags: [],
  ...(blobKey ? { blobKey } : {}),
  createdAt: 1,
});

const scene = (fields: Partial<MovieScene> & Pick<MovieScene, 'id'>): MovieScene => ({
  storyId: 'story',
  type: 'generated',
  title: 'Cafe',
  action: 'Sheru Bhai walks slowly towards the cafe table and sits.',
  camera: 'Low angle, slow push in.',
  dialogue: [],
  audioNotes: '',
  durationSec: 8,
  cast: [{ characterId: 'sheru', lookId: 'suit' }],
  locationId: 'cafe',
  assetIds: [],
  chainFromPrevious: false,
  aiDecisions: [],
  ...fields,
});

const veo = {
  durations: [4, 6, 8],
  resolutions: ['720p', '1080p', '4K'],
  aspectRatios: ['16:9', '9:16'],
  generateAudio: true,
  pricingSkus: {
    duration_seconds_with_audio: '0.40',
    duration_seconds_with_audio_4k: '0.60',
    duration_seconds_without_audio: '0.20',
    duration_seconds_without_audio_4k: '0.40',
  },
};

const context = (overrides: Partial<MovieSceneContext> = {}): MovieSceneContext => {
  const universe = createMovieUniverse({
    id: 'u',
    now: 1,
    language: 'hi-IN',
    styleBlock: 'Premium 3D animated film.',
    defaults: {
      draftModel: 'test/video-model',
      finalModel: 'test/video-model',
      imageModel: 'image-model',
      aspectRatio: '9:16',
      resolution: '720p',
      generateAudio: true,
    },
  });
  const cafe = scene({ id: 'scene-1' });
  return {
    universe,
    story: createMovieStory({ id: 'story', universeId: 'u', now: 1, sceneIds: ['scene-1'] }),
    scene: cafe,
    scenes: [cafe],
    world: {
      characters: [
        {
          id: 'sheru',
          universeId: 'u',
          name: 'Sheru Bhai',
          aliases: [],
          bible: 'Lion Man with a scar above the left eyebrow.',
          voice: 'Deep bass.',
          traits: '',
          relationships: '',
          looks: [
            {
              id: 'suit',
              name: 'Royal suit',
              description: 'Black velvet suit.',
              referenceAssetIds: ['sheru-img'],
            },
            { id: 'beggar', name: 'Beggar', description: 'Brown shawl.', referenceAssetIds: [] },
          ],
        },
        {
          id: 'bholu',
          universeId: 'u',
          name: 'Bholu',
          aliases: [],
          bible: 'Bear Man with NO mane.',
          voice: '',
          traits: '',
          relationships: '',
          looks: [
            {
              id: 'uniform',
              name: 'Delivery uniform',
              description: 'Orange t-shirt.',
              referenceAssetIds: ['bholu-img'],
            },
          ],
        },
      ],
      locations: [
        {
          id: 'cafe',
          universeId: 'u',
          name: 'Seaside cafe',
          description: 'Sunset promenade.',
          referenceAssetIds: ['cafe-img'],
        },
      ],
      assets: [
        image('sheru-img', 'Sheru'),
        image('bholu-img', 'Bholu'),
        image('cafe-img', 'Cafe'),
        image('car-img', 'Gold hypercar'),
        image('note', 'Note', ''),
        image('frame-img', 'Last frame'),
      ],
      canon: [
        {
          id: 'canon',
          universeId: 'u',
          text: 'Tony knows the secret.',
          status: 'active',
          createdAt: 1,
        },
      ],
      arcs: [],
    },
    takes: [],
    ...overrides,
  };
};

const withScene = (ctx: MovieSceneContext, fields: Partial<MovieScene>) => {
  const next = { ...ctx.scene, ...fields };
  return {
    ...ctx,
    scene: next,
    scenes: ctx.scenes.map((entry) => (entry.id === next.id ? next : entry)),
  };
};

const plan = (
  ctx: MovieSceneContext,
  tier: 'draft' | 'final' | 'preview' = 'draft',
  hasApiKey = true
) => planSceneRender(ctx, { tier, capabilities: veo, hasApiKey });

const codes = (ctx: MovieSceneContext, tier: 'draft' | 'final' | 'preview' = 'draft') =>
  plan(ctx, tier).issues.map(({ code, level }) => `${level}:${code}`);

test('the prompt follows the fixed order, uses user text verbatim and never sends canon', () => {
  const ctx = withScene(context(), {
    cast: [
      { characterId: 'sheru', lookId: 'suit' },
      { characterId: 'bholu', lookId: 'uniform' },
    ],
    assetIds: ['car-img'],
    dialogue: [
      {
        id: 'l1',
        speaker: { type: 'character', characterId: 'bholu' },
        line: 'Namaste, Sheru Bhai.',
        delivery: 'nervous',
      },
      {
        id: 'l2',
        speaker: { type: 'character', characterId: 'sheru' },
        line: 'Baitho.',
        delivery: '',
      },
    ],
    audioNotes: 'Waves and a distant horn.',
  });
  const { prompt, references } = plan(ctx);

  assert.deepEqual(
    references.map(({ assetId }) => assetId),
    ['sheru-img', 'bholu-img', 'cafe-img', 'car-img']
  );
  assert.equal(
    prompt,
    [
      'Format: 8-second video, 9:16 aspect ratio. Premium 3D animated film.',
      'Location: Seaside cafe (matches reference image 3). Sunset promenade.',
      'Character 1: Sheru Bhai (matches reference image 1).\nLion Man with a scar above the left eyebrow.\nLook "Royal suit": Black velvet suit.\nVoice: Deep bass.\n\nCharacter 2: Bholu (matches reference image 2).\nBear Man with NO mane.\nLook "Delivery uniform": Orange t-shirt.',
      'Props:\n- Gold hypercar (matches reference image 4): A gold hypercar.',
      'Action: Sheru Bhai walks slowly towards the cafe table and sits.\nCamera: Low angle, slow push in.',
      'Dialogue in Hindi, spoken in this order. Only the character who is speaking moves their mouth; everyone else keeps their mouth closed and stays silent.\nBholu (nervous): "Namaste, Sheru Bhai."\nSheru Bhai: "Baitho."',
      'Audio: Waves and a distant horn.',
      'No subtitles, captions, on-screen text, logos or watermarks.',
    ].join('\n\n')
  );
  assert.equal(prompt.includes('Tony knows'), false, 'canon is not sent to the video model');
  assert.equal(plan(ctx).prompt, prompt, 'the same input gives the same prompt');
});

test('a preview frame leaves out dialogue and audio, and an override is sent exactly', () => {
  const ctx = withScene(context(), {
    dialogue: [
      {
        id: 'l1',
        speaker: { type: 'character', characterId: 'sheru' },
        line: 'Baitho.',
        delivery: '',
      },
    ],
    audioNotes: 'Waves.',
  });
  const preview = planSceneRender(ctx, {
    tier: 'preview',
    imagePricing: [[{ billable: 'output_image', unit: 'image', cost_usd: 0.02 }]],
    hasApiKey: true,
  });
  assert.match(
    preview.prompt,
    /^Format: a single still frame showing the opening moment of the shot, 9:16 aspect ratio\./
  );
  assert.equal(preview.prompt.includes('Dialogue'), false);
  assert.equal(preview.prompt.includes('Audio'), false);
  assert.equal(preview.settings.generateAudio, false);
  assert.equal(preview.estimate.usd, 0.02);

  const override = '  My exact prompt, untouched.\n';
  assert.equal(plan(withScene(ctx, { promptOverride: override })).prompt, override);
});

test('references keep their order, skip media-less assets and drop from the end past the limit', () => {
  const previous = scene({ id: 'scene-0', approvedTakeId: 'take-0' });
  const base = context();
  const chained = withScene(
    {
      ...base,
      scenes: [previous, base.scene],
      takes: [
        {
          id: 'take-0',
          sceneId: 'scene-0',
          tier: 'draft',
          model: 'm',
          settings: {
            durationSec: 8,
            resolution: '720p',
            aspectRatio: '9:16',
            generateAudio: true,
          },
          assembledPrompt: '',
          references: [],
          droppedReferences: [],
          status: 'ready',
          lastFrameAssetId: 'frame-img',
          aiDecisions: [],
          createdAt: 1,
        },
      ],
    },
    {
      chainFromPrevious: true,
      cast: [
        { characterId: 'sheru', lookId: 'suit' },
        { characterId: 'bholu', lookId: 'uniform' },
        { characterId: 'sheru', lookId: 'suit' },
      ],
      assetIds: ['note', 'car-img', 'cafe-img'],
    }
  );

  const all = selectSceneReferences(chained, 10);
  assert.deepEqual(
    all.sent.map(({ assetId, role }) => `${role}:${assetId}`),
    [
      'character:sheru-img',
      'character:bholu-img',
      'location:cafe-img',
      'scene-asset:car-img',
      'previous-frame:frame-img',
    ]
  );
  const limited = selectSceneReferences(chained, 3);
  assert.deepEqual(
    limited.sent.map(({ assetId }) => assetId),
    ['sheru-img', 'bholu-img', 'cafe-img']
  );
  assert.deepEqual(
    limited.dropped.map(({ assetId }) => assetId),
    ['car-img', 'frame-img']
  );
  assert.equal(plan(chained).references.length, 4, 'a model with no known limit gets 4');
  const onVeo = {
    ...chained,
    universe: {
      ...chained.universe,
      defaults: { ...chained.universe.defaults, draftModel: 'google/veo-3.1-fast' },
    },
  };
  assert.deepEqual(
    plan(onVeo).dropped.map(({ assetId }) => assetId),
    ['car-img', 'frame-img'],
    'Veo 3.1 takes 3 reference images'
  );
  assert.equal(
    planSceneRender(onVeo, {
      tier: 'draft',
      capabilities: { ...veo, maxReferences: 2 },
      hasApiKey: true,
    }).references.length,
    2,
    'a limit the provider reports wins'
  );
  assert.equal(
    plan(chained).prompt.includes('Continuity'),
    false,
    'a dropped frame is not mentioned'
  );
  assert.match(
    assembleScenePrompt({
      ...chained,
      references: all.sent,
      settings: { durationSec: 8, aspectRatio: '9:16' },
      tier: 'draft',
    }),
    /Continuity: the shot continues directly from reference image 5, the last frame of the previous scene\./
  );
  assert.ok(codes(chained).includes('warning:references-dropped'));
});

test('a complete scene is ready, and each missing piece is named', () => {
  assert.deepEqual(codes(context()), []);
  assert.equal(readinessGate(plan(context()).issues, 'block'), 'ready');

  assert.deepEqual(codes(withScene(context(), { cast: [] })), ['error:no-cast']);
  assert.deepEqual(
    codes(withScene(context(), { cast: [{ characterId: 'sheru', lookId: 'gone' }] })),
    ['error:missing-look']
  );
  assert.deepEqual(
    codes(withScene(context(), { cast: [{ characterId: 'sheru', lookId: 'beggar' }] })),
    ['warning:look-without-reference']
  );
  assert.deepEqual(codes(withScene(context(), { locationId: undefined })), ['error:no-location']);
  assert.deepEqual(codes(withScene(context(), { action: 'He sits.' })), ['error:short-action']);
  assert.deepEqual(
    codes(withScene(context(), { action: '', promptOverride: 'Exact prompt' })),
    ['warning:prompt-override'],
    'an override replaces the action check'
  );
  assert.deepEqual(codes(withScene(context(), { durationSec: 5 })), ['hard:unsupported-duration']);
  assert.deepEqual(
    codes(withScene(context(), { renderOverride: { resolution: '2K', aspectRatio: '4:3' } })),
    ['hard:unsupported-resolution', 'hard:unsupported-aspect-ratio']
  );
  assert.deepEqual(codes(withScene(context(), { type: 'insert' })), ['hard:insert-scene']);
});

test('dialogue speakers must be cast and the lines must fit the clip', () => {
  const line = (characterId: string, text: string) => ({
    id: text,
    speaker: { type: 'character' as const, characterId },
    line: text,
    delivery: '',
  });
  assert.deepEqual(codes(withScene(context(), { dialogue: [line('bholu', 'Hello there.')] })), [
    'error:speaker-not-in-cast',
  ]);
  assert.deepEqual(
    codes(
      withScene(context(), {
        dialogue: [
          { id: 's', speaker: { type: 'slot', slotId: 'slot-1' }, line: 'Hi.', delivery: '' },
        ],
      })
    ),
    ['error:unfilled-slot']
  );

  const config = { minActionWords: 6, wordsPerSecond: 2.5, speakerChangePauseSec: 0.3 };
  const twoSpeakers = [
    line('sheru', 'one two three four five'),
    line('bholu', 'six seven eight nine ten'),
  ];
  assert.equal(estimateDialogueSeconds(twoSpeakers, config), 10 / 2.5 + 0.3);

  const cast = [
    { characterId: 'sheru', lookId: 'suit' },
    { characterId: 'bholu', lookId: 'uniform' },
  ];
  const twentyOneWords = Array.from({ length: 21 }, (_, index) => `word${index}`).join(' ');
  assert.deepEqual(
    codes(withScene(context(), { cast, dialogue: [line('sheru', twentyOneWords)] })),
    ['error:dialogue-too-long']
  );
  assert.deepEqual(codes(withScene(context(), { cast, dialogue: twoSpeakers })), []);
});

test('chaining needs an approved previous take, and finals need an approved draft', () => {
  const ctx = withScene(context(), { chainFromPrevious: true });
  assert.deepEqual(codes(ctx), ['error:chain-first-scene']);

  const previous = scene({ id: 'scene-0' });
  const second = { ...ctx, scenes: [previous, ctx.scene] };
  assert.deepEqual(codes(second), ['error:chain-not-approved']);

  assert.deepEqual(codes(context(), 'final'), ['hard:draft-required']);
  const approved: MovieTake = {
    id: 'draft-1',
    sceneId: 'scene-1',
    tier: 'draft',
    model: 'm',
    settings: { durationSec: 8, resolution: '720p', aspectRatio: '9:16', generateAudio: true },
    assembledPrompt: '',
    references: [],
    droppedReferences: [],
    status: 'ready',
    aiDecisions: [],
    createdAt: 1,
    actualCost: 0.5,
  };
  const withDraft = { ...withScene(context(), { approvedTakeId: 'draft-1' }), takes: [approved] };
  assert.deepEqual(codes(withDraft, 'final'), []);
  const relaxed = {
    ...context(),
    universe: { ...context().universe, requireDraftBeforeFinal: false },
  };
  assert.deepEqual(codes(relaxed, 'final'), []);
});

test('budget, price, model and key limits are hard and never overridable', () => {
  const overBudget = { ...context(), story: { ...context().story, budget: 3 } };
  assert.equal(plan(overBudget).estimate.usd, 3.2);
  assert.deepEqual(codes(overBudget), ['hard:over-budget']);

  const noModel = {
    ...context(),
    universe: {
      ...context().universe,
      defaults: { ...context().universe.defaults, draftModel: null },
    },
  };
  assert.deepEqual(codes(noModel), ['hard:no-model']);
  assert.deepEqual(
    planSceneRender(context(), {
      tier: 'draft',
      capabilities: { ...veo, pricingSkus: { video_tokens: '0.000007' } },
      hasApiKey: true,
    }).issues.map(({ code }) => code),
    ['no-price']
  );
  assert.deepEqual(
    plan(context(), 'draft', false).issues.map(({ code }) => code),
    ['no-key']
  );
  assert.deepEqual(
    plan(withScene(context(), { promptOverride: 'x'.repeat(4001) })).issues.map(({ code }) => code),
    ['prompt-override', 'prompt-too-long']
  );

  const errors = plan(withScene(context(), { cast: [] })).issues;
  assert.equal(readinessGate(errors, 'block'), 'blocked');
  assert.equal(readinessGate(errors, 'warn'), 'override');
  assert.equal(readinessGate([...errors, ...plan(overBudget).issues], 'warn'), 'blocked');
});

test('settings come from scene overrides, then universe defaults', () => {
  const universe = { defaults: { ...context().universe.defaults, finalModel: 'final-model' } };
  assert.deepEqual(resolveRenderSettings(universe, { durationSec: 6 }, 'final'), {
    model: 'final-model',
    durationSec: 6,
    resolution: '720p',
    aspectRatio: '9:16',
    generateAudio: true,
  });
  assert.equal(
    resolveRenderSettings(
      universe,
      { durationSec: 6, renderOverride: { draftModel: 'cheap', generateAudio: false } },
      'draft'
    ).model,
    'cheap'
  );
  assert.equal(resolveRenderSettings(universe, { durationSec: 6 }, 'preview').model, 'image-model');
});

test('a locked seed is reused for every retake; a new seed changes every time', () => {
  assert.deepEqual(
    resolveTakeSeed({}, 'locked', () => 0.5),
    { seed: 1073741823, sceneSeed: 1073741823 }
  );
  assert.deepEqual(
    resolveTakeSeed({ seed: 42 }, 'locked', () => 0.9),
    { seed: 42, sceneSeed: 42 }
  );
  assert.deepEqual(
    resolveTakeSeed({ seed: 42 }, 'new', () => 0.25),
    { seed: 536870911, sceneSeed: 42 }
  );
});

test('filling speaker slots binds lines, scene casts and the story cast', () => {
  const story = createMovieStory({
    id: 'story',
    universeId: 'u',
    now: 1,
    speakerSlots: [
      { id: 'slot-1', label: 'Speaker 1' },
      { id: 'slot-2', label: 'Speaker 2' },
    ],
  });
  const scenes = [
    scene({
      id: 'a',
      cast: [],
      dialogue: [
        { id: 'l1', speaker: { type: 'slot', slotId: 'slot-1' }, line: 'Hi', delivery: '' },
        { id: 'l2', speaker: { type: 'slot', slotId: 'slot-2' }, line: 'Yo', delivery: '' },
      ],
    }),
    scene({ id: 'other-story', storyId: 'elsewhere', cast: [] }),
  ];
  const result = fillSpeakerSlots(story, scenes, {
    'slot-1': { characterId: 'sheru', lookId: 'suit' },
  });

  assert.deepEqual(result.story.speakerSlots, [{ id: 'slot-2', label: 'Speaker 2' }]);
  assert.deepEqual(result.story.cast, [{ characterId: 'sheru', lookId: 'suit' }]);
  assert.deepEqual(result.scenes[0].cast, [{ characterId: 'sheru', lookId: 'suit' }]);
  assert.deepEqual(
    result.scenes[0].dialogue.map(({ speaker }) => speaker),
    [
      { type: 'character', characterId: 'sheru' },
      { type: 'slot', slotId: 'slot-2' },
    ]
  );
  assert.equal(result.scenes[1], scenes[1], 'other stories are untouched');
});

test('the readiness policy follows the AI level', () => {
  const issues = getSceneReadiness(withScene(context(), { cast: [] }), {
    tier: 'draft',
    settings: resolveRenderSettings(context().universe, context().scene, 'draft'),
    capabilities: veo,
    references: [],
    dropped: [],
    prompt: 'x',
    estimate: { usd: 1, isUpperBound: false, basis: [] },
    spent: 0,
    hasApiKey: true,
  });
  assert.equal(
    readinessGate(issues, applyAiLevel(defaultMovieAiSettings(), 'manual').readiness),
    'blocked'
  );
  assert.equal(
    readinessGate(issues, applyAiLevel(defaultMovieAiSettings(), 'assisted').readiness),
    'override'
  );
});

test('a reported reference limit of 0 means none, and a missing one falls back to the cap', () => {
  assert.equal(referenceLimitFor(0), 0);
  assert.equal(referenceLimitFor(2), 2);
  assert.equal(referenceLimitFor(99), referenceLimitFor(undefined));
});
