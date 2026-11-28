import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyClarifyResult,
  assistBlockedReason,
  assistLabels,
  buildCanonSuggestRequest,
  buildClarifyRequest,
  buildConsistencyRequest,
  buildSceneSplitRequest,
  buildScriptDraftRequest,
  consistencyIssueCount,
  consistencySubjects,
  estimateAssistCost,
  findAssistGaps,
  formatScript,
  parseCanonSuggest,
  parseConsistency,
  parseSceneSplit,
  parseScriptDraft,
  planAssistQuestions,
  readLabel,
  sceneFromSuggestion,
  withNames,
  type MovieAssistContext,
} from '../src/movie/assist';
import { duplicateUniverse } from '../src/movie/copy';
import { summarizeStorySpend } from '../src/movie/cost';
import { createMovieStory, createMovieUniverse } from '../src/movie/defaults';
import type { MovieScene, MovieTake, MovieWorld } from '../src/movie/types';
import { idFactory, sourceBundle } from './movie-fixtures';

const world = (): MovieWorld => ({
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
          description: 'Black velvet.',
          referenceAssetIds: ['sheru-img'],
        },
        { id: 'beggar', name: 'Beggar', description: 'Brown shawl.', referenceAssetIds: [] },
      ],
    },
    {
      id: 'bholu',
      universeId: 'u',
      name: 'Bholu',
      aliases: ['Bholu bhai'],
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
    {
      id: 'ghost',
      universeId: 'u',
      name: 'No looks yet',
      aliases: [],
      bible: '',
      voice: '',
      traits: '',
      relationships: '',
      looks: [],
    },
  ],
  locations: [
    {
      id: 'cafe',
      universeId: 'u',
      name: 'Seaside cafe',
      description: 'Sunset.',
      referenceAssetIds: [],
    },
    {
      id: 'mansion',
      universeId: 'u',
      name: 'Marble mansion',
      description: '',
      referenceAssetIds: [],
    },
  ],
  assets: [
    {
      id: 'sheru-img',
      universeId: 'u',
      lineageId: 'sheru-img',
      version: 1,
      kind: 'image',
      origin: 'upload',
      name: 'Sheru',
      description: '',
      tags: [],
      blobKey: 'blob-sheru',
      createdAt: 1,
    },
    {
      id: 'bholu-img',
      universeId: 'u',
      lineageId: 'bholu-img',
      version: 1,
      kind: 'image',
      origin: 'upload',
      name: 'Bholu',
      description: '',
      tags: [],
      blobKey: 'blob-bholu',
      createdAt: 1,
    },
  ],
  canon: [
    { id: 'f1', universeId: 'u', text: 'Bholu owns the gold car.', status: 'active', createdAt: 1 },
    { id: 'f-old', universeId: 'u', text: 'Retired fact.', status: 'retired', createdAt: 1 },
    {
      id: 'f2',
      universeId: 'u',
      text: 'Tony does not know Sheru.',
      status: 'active',
      createdAt: 2,
    },
  ],
  arcs: [
    {
      id: 'rise',
      universeId: 'u',
      title: "Bholu's rise",
      description: 'From delivery boy to boss.',
      beats: [
        { id: 'b1', text: 'Gets the car', done: true },
        { id: 'b2', text: 'Wins respect', done: false },
      ],
      status: 'open',
    },
    {
      id: 'closed',
      universeId: 'u',
      title: 'Old arc',
      description: '',
      beats: [],
      status: 'resolved',
    },
  ],
});

const context = (fields: Partial<MovieAssistContext['story']> = {}): MovieAssistContext => ({
  universe: createMovieUniverse({
    id: 'u',
    now: 1,
    name: 'Sheru Bhai Universe',
    language: 'hi-IN',
  }),
  world: world(),
  story: createMovieStory({ id: 's', universeId: 'u', now: 1, title: 'The ring', ...fields }),
  scenes: [],
});

const scene = (fields: Partial<MovieScene> = {}): MovieScene => ({
  id: 'scene-1',
  storyId: 's',
  type: 'generated',
  title: 'Cafe',
  action: 'Sheru sits down.',
  camera: '',
  dialogue: [],
  audioNotes: '',
  durationSec: 8,
  cast: [
    { characterId: 'sheru', lookId: 'suit' },
    { characterId: 'bholu', lookId: 'uniform' },
  ],
  locationId: 'cafe',
  assetIds: [],
  chainFromPrevious: false,
  aiDecisions: [],
  ...fields,
});

test('labels are short, stable and read back leniently', () => {
  const labels = assistLabels(world());
  assert.equal(labels.characterLabel.get('bholu'), 'C2');
  assert.equal(labels.lookLabel.get('beggar'), 'C1-L2');
  assert.equal(labels.placeLabel.get('mansion'), 'P2');
  assert.equal(labels.factLabel.get('f2'), 'F2', 'retired facts get no label');
  assert.equal(labels.beatLabel.get('b2'), 'A1-B2');
  assert.equal(readLabel(' c1-l2 (Royal suit)'), 'C1-L2');
  assert.equal(readLabel('P1'), 'P1');
  assert.equal(readLabel('Sheru'), '');
  assert.equal(readLabel(12), '');
});

test('a vague script request lists what is missing, blocking gaps first', () => {
  const vague = findAssistGaps('scriptDraft', context());
  assert.deepEqual(
    vague.map(({ gap, blocking }) => `${gap}:${blocking}`),
    ['premise:true', 'cast:true', 'length:false', 'tone:false', 'arc:false']
  );
  assert.deepEqual(
    vague.find(({ gap }) => gap === 'cast')?.options.map(({ value, label }) => `${value} ${label}`),
    ['C1 Sheru Bhai', 'C2 Bholu'],
    'characters without a look cannot be cast'
  );
  assert.deepEqual(
    vague.find(({ gap }) => gap === 'arc')?.options.map(({ value }) => value),
    ['A1', 'none'],
    'only open arcs are offered'
  );

  const specified = findAssistGaps(
    'scriptDraft',
    context({
      logline: 'Sheru tests Bholu.',
      cast: [{ characterId: 'sheru', lookId: 'suit' }],
      arcIds: ['rise'],
    })
  );
  assert.deepEqual(
    specified.map(({ gap }) => gap),
    ['length', 'tone']
  );
  assert.equal(
    findAssistGaps('scriptDraft', context(), { notes: 'A heist' }).some(
      ({ gap }) => gap === 'premise'
    ),
    false,
    'notes count as a premise'
  );
  assert.deepEqual(
    findAssistGaps('sceneSplit', context()).map(({ gap }) => gap),
    ['cast', 'places']
  );
  assert.deepEqual(findAssistGaps('canonSuggest', context()), []);
});

test('the clarify policy decides what is asked and what the model fills', () => {
  const gaps = findAssistGaps('scriptDraft', context());
  const ask = planAssistQuestions(gaps, 'ask');
  assert.deepEqual(
    ask.ask.map(({ gap }) => gap),
    ['premise', 'cast', 'length', 'tone'],
    'at most four questions'
  );
  assert.deepEqual(
    ask.fill.map(({ gap }) => gap),
    ['arc']
  );
  const blocking = planAssistQuestions(gaps, 'blocking-only');
  assert.deepEqual(
    blocking.ask.map(({ gap }) => gap),
    ['premise', 'cast']
  );
  assert.deepEqual(
    blocking.fill.map(({ gap }) => gap),
    ['length', 'tone', 'arc']
  );
  assert.deepEqual(planAssistQuestions(gaps, 'fill').ask, []);
  assert.deepEqual(
    planAssistQuestions(gaps, 'always').ask.map(({ gap }) => gap),
    ask.ask.map(({ gap }) => gap)
  );
});

test('only premise and tone need a model to word them, and its answer is cleaned', () => {
  const ctx = context();
  const gaps = findAssistGaps('scriptDraft', ctx);
  const request = buildClarifyRequest('scriptDraft', ctx, gaps, 0.2);
  assert.equal(request.step, 'clarify');
  assert.match(request.prompt, /- premise:/);
  assert.match(request.prompt, /- tone:/);
  assert.doesNotMatch(request.prompt, /- length:/);

  const worded = applyClarifyResult(
    gaps,
    {
      questions: [
        {
          topic: 'tone',
          question: '  Which   mood? ',
          options: ['Slapstick', 'Slapstick', 'Underworld drama', 'x'.repeat(500), 'Five', 'Six'],
        },
        { topic: 'cast', question: 'Ignored', options: ['nope'] },
      ],
    },
    ctx.world
  );
  const tone = worded.find(({ gap }) => gap === 'tone')!;
  assert.equal(tone.question, 'Which mood?');
  assert.deepEqual(
    tone.options.map(({ value }) => value),
    ['option-1', 'option-2', 'option-3'],
    'duplicates go and at most four options are read'
  );
  assert.equal(tone.options[2].label.length, 160);
  assert.ok(tone.options[2].label.endsWith('...'), 'cut text says so');
  assert.equal(worded.find(({ gap }) => gap === 'cast')?.question, 'Who is in this story?');
  assert.equal(
    worded.find(({ gap }) => gap === 'premise')?.question,
    'What is this story about?',
    'a topic the model skipped keeps its own wording'
  );
  assert.deepEqual(applyClarifyResult(gaps, 'not json', ctx.world), gaps);

  const answered = buildScriptDraftRequest({
    ctx,
    notes: '',
    questions: worded,
    answers: { tone: { values: ['option-2'] }, premise: { values: [], other: 'A heist' } },
    temperature: 0.2,
  });
  assert.match(answered.prompt, /- Premise: A heist\n- Tone: Underworld drama/);
});

test('a script draft request is the same every time and says who decided what', () => {
  const ctx = context({ logline: 'Sheru tests Bholu.', canonMode: 'current' });
  const questions = findAssistGaps('scriptDraft', ctx);
  const input = {
    ctx,
    notes: 'End on a laugh.',
    questions,
    answers: {
      cast: { values: ['C1', 'C2', 'C9'] },
      length: { values: ['5'] },
      tone: 'decide' as const,
    },
    temperature: 0.7,
  };
  const request = buildScriptDraftRequest(input);
  assert.deepEqual(buildScriptDraftRequest(input), request);
  assert.equal(request.temperature, 0.7);
  assert.equal(request.maxOutputTokens, 4000);
  assert.match(request.system, /Write dialogue in Hindi/);
  assert.match(request.prompt, /- C1 Sheru Bhai\. Lion Man/);
  assert.match(request.prompt, /Looks: C1-L1 "Royal suit": Black velvet\.; C1-L2 "Beggar"/);
  assert.match(request.prompt, /- Cast: C1 Sheru Bhai; C2 Bholu\n- Length: 5 scenes/);
  assert.match(
    request.prompt,
    /Decide these yourself[^\n]*:\n- the tone\n- whether an arc moves forward/
  );
  assert.match(request.prompt, /Notes from the user: End on a laugh\./);
  assert.match(request.prompt, /F1 Bholu owns the gold car\./);
  assert.doesNotMatch(request.prompt, /Retired fact/);

  const ignored = buildScriptDraftRequest({
    ...input,
    ctx: { ...ctx, story: { ...ctx.story, canonMode: 'ignore' } },
  });
  assert.doesNotMatch(ignored.prompt, /gold car/, "a prequel does not see today's canon");
});

test('the estimate is an upper bound from the prompt size, images and output cap', () => {
  const request = {
    system: 'ab',
    prompt: 'cdef',
    images: [{ label: 'Image 1', name: 'Sheet', blobKey: 'k' }],
    schema: {},
    maxOutputTokens: 100,
  };
  // (2 + 4 + 2) / 2 = 4 text tokens, + 1600 for the image.
  assert.deepEqual(
    estimateAssistCost(request, { input: 0.000001, output: 0.00001, image: 0.002 }),
    {
      usd: 0.004604,
      isUpperBound: true,
      basis: [
        'input 1604 tokens x 0.000001',
        'output up to 100 tokens x 0.00001',
        'images 1 x 0.002',
      ],
    }
  );
  assert.equal(estimateAssistCost(request, undefined).usd, undefined);
});

test('a script draft keeps known speakers and places and formats the same way', () => {
  const draft = parseScriptDraft(
    {
      scenes: [
        {
          heading: 'Arrival',
          place: 'p1',
          action: '  Sheru   walks in. ',
          dialogue: [
            { speaker: 'C1', line: 'Baitho.', delivery: 'calm' },
            { speaker: 'C7', line: 'Who am I?', delivery: '' },
            { speaker: 'C2', line: '', delivery: '' },
          ],
        },
        { heading: 'Empty', place: '', action: '', dialogue: [] },
        { heading: '', place: 'P9', action: 'Bholu laughs.', dialogue: [] },
      ],
      decisions: [
        { field: 'Tone', value: 'Comedy' },
        { field: '', value: 'skip' },
      ],
    },
    world()
  );
  assert.ok(draft);
  assert.equal(draft.scenes.length, 2, 'a scene with no action or lines is dropped');
  assert.deepEqual(draft.scenes[0].dialogue, [
    { characterId: 'sheru', line: 'Baitho.', delivery: 'calm' },
  ]);
  assert.equal(draft.scenes[1].locationId, undefined);
  assert.deepEqual(draft.decisions, [{ field: 'Tone', value: 'Comedy' }]);
  assert.equal(
    formatScript(draft, world()),
    '1. Arrival - Seaside cafe\nSheru walks in.\nSheru Bhai (calm): Baitho.\n\n2. Scene 2\nBholu laughs.'
  );
  assert.equal(parseScriptDraft({ scenes: [] }, world()), null);
  assert.equal(parseScriptDraft('oops', world()), null);
});

test('a scene split casts every speaker and picks a clip length that fits', () => {
  const ctx = context({
    cast: [{ characterId: 'bholu', lookId: 'uniform' }],
    locationIds: ['mansion'],
  });
  const request = buildSceneSplitRequest({
    ctx,
    notes: '',
    questions: [],
    answers: {},
    temperature: 0.2,
    script: 'Sheru meets Bholu.',
    durations: [4, 6, 8, 10],
  });
  assert.match(request.system, /at most 10 seconds/);
  assert.match(request.prompt, /Script:\n<<<\nSheru meets Bholu\.\n>>>/);

  const long = Array.from({ length: 30 }, () => 'word').join(' ');
  const suggestions = parseSceneSplit(
    {
      scenes: [
        {
          title: 'Meet',
          place: '',
          cast: ['C1-L2', 'C1-L1', 'C9-L1'],
          action: 'They meet.',
          camera: 'Wide.',
          dialogue: [
            { speaker: 'C2', line: 'Namaste.', delivery: '' },
            { speaker: 'C3', line: 'I have no look.', delivery: '' },
          ],
          audioNotes: '',
          continuesPrevious: true,
          decisions: [{ field: 'Look', value: 'Beggar' }],
        },
        {
          title: '',
          place: 'P1',
          cast: ['C2'],
          action: 'Bholu talks.',
          camera: '',
          dialogue: [{ speaker: 'C2', line: long, delivery: '' }],
          audioNotes: '',
          continuesPrevious: true,
          decisions: [],
        },
        {
          title: 'Speech',
          place: 'P1',
          cast: [],
          action: 'Sheru talks.',
          camera: '',
          dialogue: [{ speaker: 'C1', line: `${long} ${long}`, delivery: '' }],
          audioNotes: '',
          continuesPrevious: false,
          decisions: [],
        },
      ],
    },
    ctx,
    [4, 6, 8, 10]
  );
  assert.equal(suggestions.length, 3);
  const [meet, talk, speech] = suggestions;
  assert.deepEqual(
    meet.cast,
    [
      { characterId: 'sheru', lookId: 'beggar' },
      { characterId: 'bholu', lookId: 'uniform' },
    ],
    'the first look given wins, and a speaker joins in their story look'
  );
  assert.deepEqual(
    meet.dialogue.map(({ characterId }) => characterId),
    ['bholu'],
    'a character without a look cannot speak'
  );
  assert.equal(meet.locationId, 'mansion', 'no place falls back to the story place');
  assert.equal(meet.chainFromPrevious, false, 'the first scene of an empty story chains nothing');
  assert.equal(meet.durationSec, 8);
  assert.equal(talk.title, 'Scene 2');
  assert.equal(talk.locationId, 'cafe');
  assert.equal(talk.chainFromPrevious, true);
  assert.equal(talk.durationSec, 10, '30 words at 2.5 a second need 12s, so the longest clip');
  assert.equal(talk.tooLong, true);
  assert.equal(speech.tooLong, true);
  assert.deepEqual(speech.cast, [{ characterId: 'sheru', lookId: 'suit' }]);
  assert.deepEqual(parseSceneSplit({ scenes: 'no' }, ctx, [8]), []);

  const record = sceneFromSuggestion(meet, { storyId: 's', newId: idFactory('n'), now: 5 });
  assert.equal(record.id, 'n-1');
  assert.deepEqual(record.dialogue[0], {
    id: 'n-2',
    speaker: { type: 'character', characterId: 'bholu' },
    line: 'Namaste.',
    delivery: '',
  });
  assert.deepEqual(record.aiDecisions, [
    { id: 'n-3', source: 'sceneSplit', field: 'Look', value: 'Beggar', createdAt: 5 },
  ]);
});

test('canon suggestions only include changes the story could make', () => {
  const ctx: MovieAssistContext = {
    ...context({ arcIds: ['rise'] }),
    scenes: [
      scene({
        dialogue: [
          {
            id: 'l',
            speaker: { type: 'character', characterId: 'bholu' },
            line: 'Namaste.',
            delivery: '',
          },
        ],
      }),
    ],
  };
  const request = buildCanonSuggestRequest(ctx, 0.2);
  assert.match(
    request.prompt,
    /A1 Bholu's rise \(open\): From delivery boy to boss\.\n {2}Beats: A1-B1 \[done\] Gets the car; A1-B2 \[open\] Wins respect/
  );
  assert.match(request.prompt, /1\. Cafe: Sheru sits down\.\n {2}Bholu: Namaste\./);

  assert.deepEqual(
    parseCanonSuggest(
      {
        newFacts: ['Bholu owns the gold car.', 'Sheru trusts Bholu.', 'Sheru trusts Bholu.'],
        retireFacts: ['F2', 'F9'],
        beatsDone: ['A1-B1', 'A1-B2', 'A2-B1'],
        resolveArcs: ['A1', 'A2'],
      },
      ctx
    ),
    {
      newFacts: ['Sheru trusts Bholu.'],
      retireFactIds: ['f2'],
      beats: [{ arcId: 'rise', beatId: 'b2' }],
      resolveArcIds: ['rise'],
    }
  );
});

test('a consistency check sends the sheet and the images each character was rendered from', () => {
  const ctx = context();
  const take = {
    references: [
      { assetId: 'bholu-img', version: 1, role: 'character' as const, characterId: 'bholu' },
    ],
  } satisfies Pick<MovieTake, 'references'>;
  const noImage = { ...ctx.world, assets: ctx.world.assets.filter(({ id }) => id !== 'sheru-img') };
  const subjects = consistencySubjects(scene(), take, noImage);
  assert.deepEqual(
    subjects.map(({ character, referenceBlobKey }) => [character.id, referenceBlobKey]),
    [
      ['sheru', undefined],
      ['bholu', 'blob-bholu'],
    ]
  );
  const request = buildConsistencyRequest({
    universe: ctx.universe,
    world: noImage,
    scene: scene(),
    subjects,
    contactSheetBlobKey: 'sheet',
    temperature: 0.2,
  });
  assert.deepEqual(
    request.images.map(({ label, blobKey }) => `${label}:${blobKey}`),
    ['Image 1:sheet', 'Image 2:blob-bholu']
  );
  assert.match(
    request.prompt,
    /- C1 Sheru Bhai \(no reference image; judge from the description\)/
  );
  assert.match(request.prompt, /- C2 Bholu \(reference image 2\)\. Bear Man with NO mane\./);

  const result = parseConsistency(
    {
      characters: [
        { id: 'C2', present: true, matchesReference: false, notes: 'Grows a mane at the end.' },
        { id: 'C1', present: false, matchesReference: true, notes: '' },
        { id: 'C2', present: true, matchesReference: true, notes: 'Duplicate ignored.' },
      ],
      otherIssues: ['Text on a sign.', ''],
    },
    subjects,
    noImage
  );
  assert.deepEqual(result, {
    characters: [
      { characterId: 'sheru', present: false, matchesReference: false, notes: '' },
      {
        characterId: 'bholu',
        present: true,
        matchesReference: false,
        notes: 'Grows a mane at the end.',
      },
    ],
    otherIssues: ['Text on a sign.'],
  });
  assert.equal(consistencyIssueCount(result!), 3);
  assert.deepEqual(
    parseConsistency({ characters: [], otherIssues: [] }, subjects, noImage)?.characters[0],
    {
      characterId: 'sheru',
      present: false,
      matchesReference: false,
      notes: 'The model did not report on this character.',
    }
  );
});

test('assists count toward story spend, and copies leave that spend behind', () => {
  const calls = [
    {
      id: 'a',
      feature: 'scriptDraft',
      step: 'generate',
      model: 'm',
      estimatedCost: 0.02,
      actualCost: 0.005,
      status: 'done',
      createdAt: 1,
    },
    {
      id: 'b',
      feature: 'scriptDraft',
      step: 'clarify',
      model: 'm',
      estimatedCost: 0.001,
      status: 'invalid',
      createdAt: 2,
    },
    {
      id: 'c',
      feature: 'sceneSplit',
      step: 'generate',
      model: 'm',
      estimatedCost: 0.03,
      status: 'failed',
      createdAt: 3,
    },
  ] as const;
  const spend = summarizeStorySpend([], [], [...calls]);
  assert.equal(spend.assists, 0.006);
  assert.equal(spend.spent, 0.006);

  const source = sourceBundle();
  source.stories[0] = {
    ...source.stories[0],
    script: '1. Opening',
    aiCalls: [...calls],
    aiDecisions: [
      { id: 'src-decision', source: 'scriptDraft', field: 'Tone', value: 'Comedy', createdAt: 1 },
    ],
  };
  const copy = duplicateUniverse(source, { includeStories: true, newId: idFactory('new'), now: 9 });
  assert.equal(copy.stories[0].script, '1. Opening');
  assert.equal(copy.stories[0].aiCalls, undefined);
  assert.notEqual(copy.stories[0].aiDecisions?.[0].id, 'src-decision');
  assert.equal(copy.stories[0].aiDecisions?.[0].value, 'Comedy');
});

test('a blocked assist says what to do', () => {
  const ctx = context();
  assert.match(
    assistBlockedReason('scriptDraft', ctx, { model: 'm', hasApiKey: false }) ?? '',
    /OpenRouter key/
  );
  assert.match(
    assistBlockedReason('consistencyCheck', ctx, { model: null, hasApiKey: true }) ?? '',
    /checking model/
  );
  assert.match(
    assistBlockedReason('sceneSplit', ctx, { model: 'm', hasApiKey: true, script: ' ' }) ?? '',
    /script first/
  );
  assert.match(
    assistBlockedReason('canonSuggest', ctx, { model: 'm', hasApiKey: true }) ?? '',
    /scenes first/
  );
  assert.equal(assistBlockedReason('scriptDraft', ctx, { model: 'm', hasApiKey: true }), undefined);
  assert.match(
    assistBlockedReason(
      'scriptDraft',
      { ...ctx, world: { ...ctx.world, characters: [] } },
      { model: 'm', hasApiKey: true }
    ) ?? '',
    /character/
  );
});

test('labels in prose become names, long text is cut at a word, and places are not repeated', () => {
  const labels = assistLabels(world());
  assert.equal(
    withNames('C2 waves at C1-L2 near P1. ABC12 and C9 stay.', labels),
    'Bholu waves at Sheru Bhai near Seaside cafe. ABC12 and C9 stay.'
  );
  const draft = parseScriptDraft(
    {
      scenes: [
        {
          heading: 'INT. SEASIDE CAFE - DUSK',
          place: 'P1',
          action: 'C1 enters P1 and C2 stands up.',
          dialogue: [{ speaker: 'C2', line: 'Welcome, C1.', delivery: 'nervous' }],
        },
      ],
      decisions: [{ field: 'Look', value: 'C1-L2 for the reveal' }],
    },
    world()
  )!;
  assert.equal(draft.scenes[0].action, 'Sheru Bhai enters Seaside cafe and Bholu stands up.');
  assert.equal(draft.scenes[0].dialogue[0].line, 'Welcome, Sheru Bhai.');
  assert.deepEqual(draft.decisions, [{ field: 'Look', value: 'Sheru Bhai for the reveal' }]);
  assert.equal(
    formatScript(draft, world()).split('\n')[0],
    '1. INT. SEASIDE CAFE - DUSK',
    'the heading already names the place'
  );

  const premise = parseCanonSuggest(
    {
      newFacts: [`C2 ${'really '.repeat(40)}trusts C1.`],
      retireFacts: [],
      beatsDone: [],
      resolveArcs: [],
    },
    context({ arcIds: ['rise'] })
  )!.newFacts[0];
  assert.ok(premise.startsWith('Bholu really'));
  assert.ok(premise.endsWith('really...'), 'cut at a word');
  assert.ok(premise.length <= 200);
});
