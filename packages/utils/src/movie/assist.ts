/**
 * Optional AI assists: script draft, scene split, canon suggestions and the consistency check.
 * Everything here is deterministic: which questions to ask, the exact request, its cost bound and
 * the clean-up of whatever the model returns. The model only fills in the JSON it is given.
 */
import type { MovieCostEstimate } from './cost';
import { estimateDialogueSeconds, languageName } from './render';
import type {
  MovieAiDecision,
  MovieAiFeature,
  MovieArc,
  MovieArcBeat,
  MovieCanonFact,
  MovieCastMember,
  MovieCharacter,
  MovieLocation,
  MovieLook,
  MovieScene,
  MovieStory,
  MovieTake,
  MovieTakeChecks,
  MovieUniverse,
  MovieWorld,
} from './types';

/** Hard limits on what an assist may return. Anything beyond them is cut before the user sees it. */
export const MOVIE_ASSIST_LIMITS = {
  questions: 4,
  options: 4,
  dataOptions: 8,
  scenes: 12,
  dialogueLines: 8,
  decisions: 6,
  sceneDecisions: 3,
  newFacts: 5,
  otherIssues: 5,
  scriptChars: 12_000,
  chars: {
    question: 160,
    option: 160,
    title: 80,
    action: 700,
    camera: 240,
    audioNotes: 240,
    line: 280,
    delivery: 80,
    decisionField: 40,
    decisionValue: 140,
    fact: 200,
    note: 240,
  },
} as const;

/** The output cap sent with every call. It also bounds the cost estimate. */
export const MOVIE_ASSIST_MAX_OUTPUT_TOKENS: Record<MovieAiFeature | 'clarify', number> = {
  clarify: 800,
  scriptDraft: 4000,
  sceneSplit: 6000,
  canonSuggest: 1200,
  consistencyCheck: 1200,
};

/** Tokens counted per image for the estimate; above what common vision models charge for 1024 px. */
export const MOVIE_ASSIST_IMAGE_TOKENS = 1600;

/** A JSON schema as sent to the model. Lengths are enforced in code, not trusted to the model. */
export type MovieAssistSchema = Record<string, unknown>;

export interface MovieAssistImage {
  /** How the prompt refers to it, such as "Image 2". */
  label: string;
  name: string;
  blobKey: string;
}

/** Exactly what one assist call sends. The confirm step shows all of it. */
export interface MovieAssistRequest {
  feature: MovieAiFeature;
  step: 'clarify' | 'generate';
  system: string;
  prompt: string;
  /** Sent after the prompt, in this order. */
  images: MovieAssistImage[];
  schema: MovieAssistSchema;
  maxOutputTokens: number;
  temperature: number;
}

/** USD per token, plus a per-image charge when the model has one. */
export interface MovieTextPrice {
  input: number;
  output: number;
  image?: number;
}

const roundUsd = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * An upper bound for one call: input counted at two characters per token (most text is denser),
 * a fixed allowance per image, and the full output cap.
 */
export const estimateAssistCost = (
  request: Pick<MovieAssistRequest, 'system' | 'prompt' | 'images' | 'schema' | 'maxOutputTokens'>,
  price: MovieTextPrice | undefined
): MovieCostEstimate => {
  if (!price) return { reason: 'This model has no published price.' };
  const characters =
    request.system.length + request.prompt.length + JSON.stringify(request.schema).length;
  const inputTokens = Math.ceil(characters / 2) + request.images.length * MOVIE_ASSIST_IMAGE_TOKENS;
  const imageCharge = request.images.length * (price.image ?? 0);
  return {
    usd: roundUsd(inputTokens * price.input + imageCharge + request.maxOutputTokens * price.output),
    isUpperBound: true,
    basis: [
      `input ${inputTokens} tokens x ${price.input}`,
      `output up to ${request.maxOutputTokens} tokens x ${price.output}`,
      ...(imageCharge ? [`images ${request.images.length} x ${price.image}`] : []),
    ],
  };
};

// Labels ------------------------------------------------------------------------------------

/**
 * Short, stable labels the model uses instead of ids: C1 for a character, C1-L2 for its second
 * look, P1 for a place, F1 for an active canon fact, A1 for an arc and A1-B2 for its second beat.
 */
export interface MovieAssistLabels {
  characters: Map<string, MovieCharacter>;
  characterLabel: Map<string, string>;
  looks: Map<string, { character: MovieCharacter; look: MovieLook }>;
  lookLabel: Map<string, string>;
  places: Map<string, MovieLocation>;
  placeLabel: Map<string, string>;
  facts: Map<string, MovieCanonFact>;
  factLabel: Map<string, string>;
  arcs: Map<string, MovieArc>;
  arcLabel: Map<string, string>;
  beats: Map<string, { arc: MovieArc; beat: MovieArcBeat }>;
  beatLabel: Map<string, string>;
}

export const assistLabels = (world: MovieWorld): MovieAssistLabels => {
  const labels: MovieAssistLabels = {
    characters: new Map(),
    characterLabel: new Map(),
    looks: new Map(),
    lookLabel: new Map(),
    places: new Map(),
    placeLabel: new Map(),
    facts: new Map(),
    factLabel: new Map(),
    arcs: new Map(),
    arcLabel: new Map(),
    beats: new Map(),
    beatLabel: new Map(),
  };
  world.characters.forEach((character, index) => {
    const label = `C${index + 1}`;
    labels.characters.set(label, character);
    labels.characterLabel.set(character.id, label);
    character.looks.forEach((look, lookIndex) => {
      const lookLabel = `${label}-L${lookIndex + 1}`;
      labels.looks.set(lookLabel, { character, look });
      labels.lookLabel.set(look.id, lookLabel);
    });
  });
  world.locations.forEach((place, index) => {
    labels.places.set(`P${index + 1}`, place);
    labels.placeLabel.set(place.id, `P${index + 1}`);
  });
  world.canon
    .filter(({ status }) => status === 'active')
    .forEach((fact, index) => {
      labels.facts.set(`F${index + 1}`, fact);
      labels.factLabel.set(fact.id, `F${index + 1}`);
    });
  world.arcs.forEach((arc, index) => {
    const label = `A${index + 1}`;
    labels.arcs.set(label, arc);
    labels.arcLabel.set(arc.id, label);
    arc.beats.forEach((beat, beatIndex) => {
      labels.beats.set(`${label}-B${beatIndex + 1}`, { arc, beat });
      labels.beatLabel.set(beat.id, `${label}-B${beatIndex + 1}`);
    });
  });
  return labels;
};

/** Reads a label the model wrote, tolerating case and trailing words: "c1-l2 (Royal suit)". */
export const readLabel = (value: unknown) => {
  if (typeof value !== 'string') return '';
  const match = /^\s*([CPFA]\d+(?:-[LB]\d+)?)\b/i.exec(value);
  return match ? match[1].toUpperCase() : '';
};

// Clean-up helpers --------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One line of text, whitespace collapsed. Longer text is cut at a word and ends with "...". */
const cleanText = (value: unknown, max: number) => {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}...`;
};

const cleanList = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

const unique = <T>(values: readonly T[]) => [...new Set(values)];

const cleanDecisions = (value: unknown, max: number, labels: MovieAssistLabels) =>
  cleanList(value, max).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const field = cleanText(entry.field, MOVIE_ASSIST_LIMITS.chars.decisionField);
    const decided = prose(entry.value, MOVIE_ASSIST_LIMITS.chars.decisionValue, labels);
    return field && decided ? [{ field, value: decided }] : [];
  });

/**
 * Puts names back where a model wrote a label in prose, so "C2 steps in at P4" reads "Marcus
 * Vale steps in at The Fold". Labels belong only in the speaker, cast and place fields.
 */
export const withNames = (text: string, labels: MovieAssistLabels) =>
  text.replace(/\b([CP])(\d+)(?:-L\d+)?\b/g, (match, kind: string, number: string) =>
    kind === 'C'
      ? (labels.characters.get(`C${number}`)?.name ?? match)
      : (labels.places.get(`P${number}`)?.name ?? match)
  );

/** Text the user reads: cleaned, cut to `max`, with names instead of labels. */
const prose = (value: unknown, max: number, labels: MovieAssistLabels) =>
  cleanText(typeof value === 'string' ? withNames(value, labels) : value, max);

// Context -----------------------------------------------------------------------------------

/** What every assist may read: the universe, its world and one story with its scenes. */
export interface MovieAssistContext {
  universe: MovieUniverse;
  world: MovieWorld;
  story: MovieStory;
  /** The story's scenes in story order. */
  scenes: readonly MovieScene[];
}

const oneLine = (value: string, max = 600) => cleanText(value, max);

const universeLines = (universe: MovieUniverse) =>
  [
    `Universe: ${oneLine(universe.name, 120)}`,
    universe.description.trim() && `About: ${oneLine(universe.description)}`,
    universe.styleBlock.trim() && `Style: ${oneLine(universe.styleBlock)}`,
    `Dialogue language: ${languageName(universe.language)}`,
  ].filter(Boolean);

const characterLines = (world: MovieWorld, labels: MovieAssistLabels) =>
  world.characters.map((character) => {
    const label = labels.characterLabel.get(character.id);
    const aliases = character.aliases.length
      ? ` (also called ${character.aliases.map((alias) => oneLine(alias, 60)).join(', ')})`
      : '';
    const details = [
      character.bible.trim() && oneLine(character.bible),
      character.voice.trim() && `Voice: ${oneLine(character.voice, 200)}`,
      character.traits.trim() && `Traits: ${oneLine(character.traits, 200)}`,
      character.relationships.trim() && `Relationships: ${oneLine(character.relationships, 300)}`,
    ].filter(Boolean);
    const looks = character.looks
      .map(
        (look) =>
          `${labels.lookLabel.get(look.id)} "${oneLine(look.name, 60)}"${look.description.trim() ? `: ${oneLine(look.description, 300)}` : ''}`
      )
      .join('; ');
    return [
      `- ${label} ${oneLine(character.name, 80)}${aliases}. ${details.join(' ')}`.trim(),
      looks && `  Looks: ${looks}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

const placeLines = (world: MovieWorld, labels: MovieAssistLabels) =>
  world.locations.map(
    (place) =>
      `- ${labels.placeLabel.get(place.id)} ${oneLine(place.name, 80)}${place.description.trim() ? `: ${oneLine(place.description, 300)}` : ''}`
  );

const canonLines = (labels: MovieAssistLabels) =>
  [...labels.facts].map(([label, fact]) => `- ${label} ${oneLine(fact.text, 300)}`);

const arcLines = (arcs: readonly MovieArc[], labels: MovieAssistLabels) =>
  arcs.map((arc) => {
    const beats = arc.beats
      .map(
        (beat) =>
          `${labels.beatLabel.get(beat.id)} [${beat.done ? 'done' : 'open'}] ${oneLine(beat.text, 200)}`
      )
      .join('; ');
    return [
      `- ${labels.arcLabel.get(arc.id)} ${oneLine(arc.title, 100)} (${arc.status})${arc.description.trim() ? `: ${oneLine(arc.description, 300)}` : ''}`,
      beats && `  Beats: ${beats}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

const castText = (cast: readonly MovieCastMember[], labels: MovieAssistLabels) =>
  cast
    .flatMap(({ characterId, lookId }) => {
      const label = labels.lookLabel.get(lookId);
      const entry = label ? labels.looks.get(label) : undefined;
      return entry && entry.character.id === characterId
        ? [`${label} ${oneLine(entry.character.name, 80)} (${oneLine(entry.look.name, 60)})`]
        : [];
    })
    .join(', ');

const storyLines = (ctx: MovieAssistContext, labels: MovieAssistLabels) => {
  const { story, world } = ctx;
  const places = story.locationIds
    .flatMap((id) => {
      const label = labels.placeLabel.get(id);
      const place = world.locations.find((entry) => entry.id === id);
      return label && place ? [`${label} ${oneLine(place.name, 80)}`] : [];
    })
    .join(', ');
  const arcs = story.arcIds
    .flatMap((id) => {
      const label = labels.arcLabel.get(id);
      const arc = world.arcs.find((entry) => entry.id === id);
      return label && arc ? [`${label} ${oneLine(arc.title, 100)}`] : [];
    })
    .join(', ');
  return [
    `Story title: ${oneLine(story.title, 120)}`,
    story.logline.trim() && `Logline: ${oneLine(story.logline)}`,
    `Kind: ${story.kind}`,
    castText(story.cast, labels) && `Cast: ${castText(story.cast, labels)}`,
    places && `Places: ${places}`,
    arcs && `Arcs: ${arcs}`,
  ].filter(Boolean);
};

const section = (title: string, lines: readonly string[]) =>
  lines.length ? `${title}:\n${lines.join('\n')}` : '';

const joinSections = (sections: readonly string[]) => sections.filter(Boolean).join('\n\n');

// Questions ---------------------------------------------------------------------------------

export type MovieAssistGapId = 'premise' | 'cast' | 'length' | 'tone' | 'arc' | 'places';

export interface MovieAssistQuestion {
  gap: MovieAssistGapId;
  question: string;
  options: Array<{ value: string; label: string }>;
  multiple: boolean;
  /** Without an answer the result would be guesswork, so softer AI levels still ask. */
  blocking: boolean;
  /** Its options come from a small model call; the others are built from the universe for free. */
  phrased: boolean;
  /** The user may type their own answer. */
  allowOther: boolean;
}

/** A user's answer: chosen option values and optional own text, or "decide for me". */
export type MovieAssistAnswer = { values: string[]; other?: string } | 'decide';
export type MovieAssistAnswers = Partial<Record<MovieAssistGapId, MovieAssistAnswer>>;

const LENGTH_OPTIONS = [3, 5, 8];

/**
 * Free pre-check for vague input. It lists what is missing in the order it should be asked;
 * the AI level then decides which of these to ask and which the model fills.
 */
export const findAssistGaps = (
  feature: MovieAiFeature,
  ctx: MovieAssistContext,
  { notes = '' }: { notes?: string } = {}
): MovieAssistQuestion[] => {
  const { story, world } = ctx;
  const labels = assistLabels(world);
  const characterOptions = world.characters
    .filter(({ looks }) => looks.length > 0)
    .slice(0, MOVIE_ASSIST_LIMITS.dataOptions)
    .map((character) => ({
      value: labels.characterLabel.get(character.id)!,
      label: character.name,
    }));
  const castQuestion: MovieAssistQuestion = {
    gap: 'cast',
    question: 'Who is in this story?',
    options: characterOptions,
    multiple: true,
    blocking: true,
    phrased: false,
    allowOther: false,
  };
  if (feature === 'scriptDraft') {
    const openArcs = world.arcs.filter(({ status }) => status === 'open');
    return [
      !story.logline.trim() &&
        !notes.trim() && {
          gap: 'premise' as const,
          question: 'What is this story about?',
          options: [],
          multiple: false,
          blocking: true,
          phrased: true,
          allowOther: true,
        },
      story.cast.length === 0 && characterOptions.length > 0 && castQuestion,
      {
        gap: 'length' as const,
        question: 'How long should it be?',
        options: LENGTH_OPTIONS.map((count) => ({
          value: String(count),
          label: `${count} scenes`,
        })),
        multiple: false,
        blocking: false,
        phrased: false,
        allowOther: false,
      },
      {
        gap: 'tone' as const,
        question: 'What tone should it have?',
        options: [],
        multiple: false,
        blocking: false,
        phrased: true,
        allowOther: true,
      },
      story.arcIds.length === 0 &&
        openArcs.length > 0 && {
          gap: 'arc' as const,
          question: 'Should it move an arc forward?',
          options: [
            ...openArcs.slice(0, MOVIE_ASSIST_LIMITS.dataOptions - 1).map((arc) => ({
              value: labels.arcLabel.get(arc.id)!,
              label: arc.title,
            })),
            { value: 'none', label: 'No arc' },
          ],
          multiple: false,
          blocking: false,
          phrased: false,
          allowOther: false,
        },
    ].filter((entry): entry is MovieAssistQuestion => Boolean(entry));
  }
  if (feature === 'sceneSplit') {
    return [
      story.cast.length === 0 && characterOptions.length > 0 && castQuestion,
      story.locationIds.length === 0 &&
        world.locations.length > 0 && {
          gap: 'places' as const,
          question: 'Where does it take place?',
          options: world.locations.slice(0, MOVIE_ASSIST_LIMITS.dataOptions).map((place) => ({
            value: labels.placeLabel.get(place.id)!,
            label: place.name,
          })),
          multiple: true,
          blocking: false,
          phrased: false,
          allowOther: false,
        },
    ].filter((entry): entry is MovieAssistQuestion => Boolean(entry));
  }
  return [];
};

/**
 * Splits the gaps into questions to ask and gaps the model fills, by the clarify policy:
 * 'ask' and 'always' ask everything, 'blocking-only' asks only what blocks, 'fill' asks nothing.
 * At most four questions are asked; the rest are filled.
 */
export const planAssistQuestions = (
  questions: readonly MovieAssistQuestion[],
  clarify: 'ask' | 'blocking-only' | 'fill' | 'always'
) => {
  const wanted =
    clarify === 'fill'
      ? []
      : clarify === 'blocking-only'
        ? questions.filter(({ blocking }) => blocking)
        : questions;
  const ask = wanted.slice(0, MOVIE_ASSIST_LIMITS.questions);
  return { ask, fill: questions.filter((question) => !ask.includes(question)) };
};

const CLARIFY_SCHEMA: MovieAssistSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['topic', 'question', 'options'],
        properties: {
          topic: { type: 'string', enum: ['premise', 'tone'] },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

const topicHelp: Partial<Record<MovieAssistGapId, string>> = {
  premise: 'premise: what the story is about. Each option is a one-sentence premise.',
  tone: 'tone: the tone and genre, such as a comedy or a tense drama.',
};

/** One small call that words the questions needing ideas, such as premise and tone options. */
export const buildClarifyRequest = (
  feature: MovieAiFeature,
  ctx: MovieAssistContext,
  questions: readonly MovieAssistQuestion[],
  temperature: number
): MovieAssistRequest => {
  const labels = assistLabels(ctx.world);
  const topics = questions.filter(({ phrased }) => phrased);
  return {
    feature,
    step: 'clarify',
    system:
      'You write short multiple-choice questions that help someone specify a short AI video story. Options are distinct, fit the universe and are each one plain sentence of at most 15 words, with names instead of labels. Reply with JSON only, matching the schema. No commentary.',
    prompt: joinSections([
      universeLines(ctx.universe).join('\n'),
      section('Characters', characterLines(ctx.world, labels)),
      storyLines(ctx, labels).join('\n'),
      section(
        'Write one question for each topic, with 2 to 4 options',
        topics.map(({ gap }) => `- ${topicHelp[gap] ?? gap}`)
      ),
    ]),
    images: [],
    schema: CLARIFY_SCHEMA,
    maxOutputTokens: MOVIE_ASSIST_MAX_OUTPUT_TOKENS.clarify,
    temperature,
  };
};

/** Fills the worded questions from the model's answer. A topic it skipped keeps its own text. */
export const applyClarifyResult = (
  questions: readonly MovieAssistQuestion[],
  raw: unknown,
  world: MovieWorld
): MovieAssistQuestion[] => {
  const labels = assistLabels(world);
  const worded = new Map<string, { question: string; options: string[] }>();
  if (isRecord(raw))
    for (const entry of cleanList(raw.questions, MOVIE_ASSIST_LIMITS.questions)) {
      if (!isRecord(entry) || typeof entry.topic !== 'string') continue;
      const options = unique(
        cleanList(entry.options, MOVIE_ASSIST_LIMITS.options)
          .map((option) => prose(option, MOVIE_ASSIST_LIMITS.chars.option, labels))
          .filter(Boolean)
      );
      worded.set(entry.topic, {
        question: prose(entry.question, MOVIE_ASSIST_LIMITS.chars.question, labels),
        options,
      });
    }
  return questions.map((question) => {
    const entry = question.phrased ? worded.get(question.gap) : undefined;
    if (!entry) return question;
    return {
      ...question,
      question: entry.question || question.question,
      options: entry.options.map((label, index) => ({ value: `option-${index + 1}`, label })),
    };
  });
};

const gapNames: Record<MovieAssistGapId, string> = {
  premise: 'Premise',
  cast: 'Cast',
  length: 'Length',
  tone: 'Tone',
  arc: 'Arc',
  places: 'Places',
};

const gapTasks: Record<MovieAssistGapId, string> = {
  premise: 'the premise',
  cast: 'the cast',
  length: 'the length',
  tone: 'the tone',
  arc: 'whether an arc moves forward',
  places: 'the places',
};

/** The user's answers as lines for the prompt. Labels stay so the model can use them. */
const answerLines = (
  questions: readonly MovieAssistQuestion[],
  answers: MovieAssistAnswers,
  labels: MovieAssistLabels
) =>
  questions.flatMap((question) => {
    const answer = answers[question.gap];
    if (!answer || answer === 'decide') return [];
    const chosen = answer.values.flatMap((value) => {
      if (question.gap === 'cast') {
        const character = labels.characters.get(value);
        return character ? [`${value} ${character.name}`] : [];
      }
      if (question.gap === 'places') {
        const place = labels.places.get(value);
        return place ? [`${value} ${place.name}`] : [];
      }
      if (question.gap === 'arc') {
        if (value === 'none') return ['none'];
        const arc = labels.arcs.get(value);
        return arc ? [`${value} ${arc.title}`] : [];
      }
      if (question.gap === 'length') return [`${value} scenes`];
      const option = question.options.find((entry) => entry.value === value);
      return option ? [option.label] : [];
    });
    const other = answer.other?.trim() ? [oneLine(answer.other, 400)] : [];
    const text = [...chosen, ...other].join('; ');
    return text ? [`- ${gapNames[question.gap]}: ${text}`] : [];
  });

/** Gaps nobody answered: the model decides them and reports each choice. */
const fillLines = (questions: readonly MovieAssistQuestion[], answers: MovieAssistAnswers) =>
  questions
    .filter((question) => {
      const answer = answers[question.gap];
      return !answer || answer === 'decide' || (!answer.values.length && !answer.other?.trim());
    })
    .map(({ gap }) => `- ${gapTasks[gap]}`);

const notesLines = (notes: string) =>
  notes.trim() ? [`Notes from the user: ${oneLine(notes, 1000)}`] : [];

// Script draft ------------------------------------------------------------------------------

const DIALOGUE_ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['speaker', 'line', 'delivery'],
  properties: {
    speaker: { type: 'string', description: 'Character label, such as C1.' },
    line: { type: 'string' },
    delivery: { type: 'string' },
  },
};

const DECISION_ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['field', 'value'],
  properties: { field: { type: 'string' }, value: { type: 'string' } },
};

const SCRIPT_SCHEMA: MovieAssistSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['scenes', 'decisions'],
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heading', 'place', 'action', 'dialogue'],
        properties: {
          heading: { type: 'string' },
          place: { type: 'string', description: 'Place label, such as P1, or empty.' },
          action: { type: 'string' },
          dialogue: { type: 'array', items: DIALOGUE_ITEM },
        },
      },
    },
    decisions: { type: 'array', items: DECISION_ITEM },
  },
};

export interface MovieAssistInput {
  ctx: MovieAssistContext;
  notes: string;
  questions: readonly MovieAssistQuestion[];
  answers: MovieAssistAnswers;
  temperature: number;
}

const canonSection = (ctx: MovieAssistContext, labels: MovieAssistLabels) =>
  ctx.story.canonMode === 'current' ? section('Canon (true now)', canonLines(labels)) : '';

export const buildScriptDraftRequest = ({
  ctx,
  notes,
  questions,
  answers,
  temperature,
}: MovieAssistInput): MovieAssistRequest => {
  const labels = assistLabels(ctx.world);
  const decided = answerLines(questions, answers, labels);
  const toFill = fillLines(questions, answers);
  return {
    feature: 'scriptDraft',
    step: 'generate',
    system: [
      'You draft scripts for short AI-generated videos built from separate clips of up to 8 seconds.',
      'Use only the characters, looks and places listed. Put labels only in the speaker and place fields; in headings, action and dialogue, call people and places by name. Each scene is one clip: one place, a few visible actions, at most a few short lines of dialogue.',
      `Write dialogue in ${languageName(ctx.universe.language)}. Describe only what the camera sees and hears.`,
      `Write at most ${MOVIE_ASSIST_LIMITS.scenes} scenes. Reply with JSON only, matching the schema. No commentary, no markdown.`,
    ].join(' '),
    prompt: joinSections([
      universeLines(ctx.universe).join('\n'),
      section('Characters', characterLines(ctx.world, labels)),
      section('Places', placeLines(ctx.world, labels)),
      canonSection(ctx, labels),
      section(
        'Open arcs',
        arcLines(
          ctx.world.arcs.filter(({ status }) => status === 'open'),
          labels
        )
      ),
      storyLines(ctx, labels).join('\n'),
      section('The user decided', decided),
      notesLines(notes).join('\n'),
      section(
        'Decide these yourself and record each choice in "decisions" as a short field and value. List nothing else there',
        toFill
      ),
    ]),
    images: [],
    schema: SCRIPT_SCHEMA,
    maxOutputTokens: MOVIE_ASSIST_MAX_OUTPUT_TOKENS.scriptDraft,
    temperature,
  };
};

export interface MovieScriptDraft {
  scenes: Array<{
    heading: string;
    locationId?: string;
    action: string;
    dialogue: Array<{ characterId: string; line: string; delivery: string }>;
  }>;
  decisions: Array<{ field: string; value: string }>;
}

const cleanDialogue = (value: unknown, labels: MovieAssistLabels) =>
  cleanList(value, MOVIE_ASSIST_LIMITS.dialogueLines).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const character = labels.characters.get(readLabel(entry.speaker));
    const line = prose(entry.line, MOVIE_ASSIST_LIMITS.chars.line, labels);
    return character && line
      ? [
          {
            characterId: character.id,
            line,
            delivery: prose(entry.delivery, MOVIE_ASSIST_LIMITS.chars.delivery, labels),
          },
        ]
      : [];
  });

/** Keeps the scenes that make sense, with known speakers and places only. */
export const parseScriptDraft = (raw: unknown, world: MovieWorld): MovieScriptDraft | null => {
  if (!isRecord(raw)) return null;
  const labels = assistLabels(world);
  const scenes = cleanList(raw.scenes, MOVIE_ASSIST_LIMITS.scenes).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const action = prose(entry.action, MOVIE_ASSIST_LIMITS.chars.action, labels);
    const dialogue = cleanDialogue(entry.dialogue, labels);
    if (!action && !dialogue.length) return [];
    const place = labels.places.get(readLabel(entry.place));
    return [
      {
        heading: prose(entry.heading, MOVIE_ASSIST_LIMITS.chars.title, labels),
        ...(place ? { locationId: place.id } : {}),
        action,
        dialogue,
      },
    ];
  });
  if (!scenes.length) return null;
  return {
    scenes,
    decisions: cleanDecisions(raw.decisions, MOVIE_ASSIST_LIMITS.decisions, labels),
  };
};

/** The draft as plain script text, the same every time for the same draft. */
export const formatScript = (draft: MovieScriptDraft, world: MovieWorld) =>
  draft.scenes
    .map((scene, index) => {
      const place = world.locations.find(({ id }) => id === scene.locationId);
      const title = scene.heading || `Scene ${index + 1}`;
      // Models often name the place in the heading already; it is not repeated.
      const heading =
        place && !title.toLowerCase().includes(place.name.toLowerCase())
          ? `${title} - ${place.name}`
          : title;
      const lines = scene.dialogue.map(({ characterId, line, delivery }) => {
        const name = world.characters.find(({ id }) => id === characterId)?.name ?? 'Someone';
        return `${name}${delivery ? ` (${delivery})` : ''}: ${line}`;
      });
      return [`${index + 1}. ${heading}`, scene.action, ...lines].filter(Boolean).join('\n');
    })
    .join('\n\n')
    .slice(0, MOVIE_ASSIST_LIMITS.scriptChars);

// Scene split -------------------------------------------------------------------------------

const SPLIT_SCHEMA: MovieAssistSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['scenes'],
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title',
          'place',
          'cast',
          'action',
          'camera',
          'dialogue',
          'audioNotes',
          'continuesPrevious',
          'decisions',
        ],
        properties: {
          title: { type: 'string' },
          place: { type: 'string', description: 'Place label, such as P1, or empty.' },
          cast: {
            type: 'array',
            items: { type: 'string', description: 'Look label, such as C1-L2.' },
          },
          action: { type: 'string' },
          camera: { type: 'string' },
          dialogue: { type: 'array', items: DIALOGUE_ITEM },
          audioNotes: { type: 'string' },
          continuesPrevious: { type: 'boolean' },
          decisions: { type: 'array', items: DECISION_ITEM },
        },
      },
    },
  },
};

export interface MovieSceneSplitInput extends MovieAssistInput {
  script: string;
  /** Clip lengths the draft model supports, in seconds. */
  durations: readonly number[];
}

/** The clip length scenes default to: 8 seconds when supported, else the longest. */
export const preferredSceneDuration = (durations: readonly number[]) => {
  const supported = durations.filter((value) => value > 0);
  if (!supported.length) return 8;
  return supported.includes(8) ? 8 : Math.max(...supported);
};

export const buildSceneSplitRequest = ({
  ctx,
  notes,
  questions,
  answers,
  temperature,
  script,
  durations,
}: MovieSceneSplitInput): MovieAssistRequest => {
  const labels = assistLabels(ctx.world);
  const longest = Math.max(preferredSceneDuration(durations), ...durations.filter((v) => v > 0));
  const { wordsPerSecond } = ctx.universe.readinessConfig;
  const decided = answerLines(questions, answers, labels);
  const toFill = fillLines(questions, answers);
  return {
    feature: 'sceneSplit',
    step: 'generate',
    system: [
      `You split a script into scenes for AI video clips of at most ${longest} seconds each.`,
      `A scene has one place and one continuous action, and its dialogue must be speakable in its clip at about ${wordsPerSecond} words per second.`,
      "Keep the script's events, order and dialogue; do not invent events. Split a long moment into several scenes.",
      'Use only the labels listed, and only in the cast, place and speaker fields; elsewhere call people and places by name. Every speaker must be in the scene cast. Write action as what the camera sees, in the present tense.',
      'In "decisions", record only choices the script left open, such as a look, a camera style or a place, and leave it empty otherwise. Never explain timing, word counts or scene order there.',
      `Set continuesPrevious when a scene picks up exactly where the one before ended. Write at most ${MOVIE_ASSIST_LIMITS.scenes} scenes.`,
      'Reply with JSON only, matching the schema. No commentary, no markdown.',
    ].join(' '),
    prompt: joinSections([
      universeLines(ctx.universe).join('\n'),
      section('Characters', characterLines(ctx.world, labels)),
      section('Places', placeLines(ctx.world, labels)),
      storyLines(ctx, labels).join('\n'),
      ctx.scenes.length
        ? `The story already has ${ctx.scenes.length} scenes; these come after them.`
        : '',
      section('The user decided', decided),
      notesLines(notes).join('\n'),
      section(
        'Decide these yourself and record the choice in the first scene\'s "decisions"',
        toFill
      ),
      `Script:\n<<<\n${script.trim().slice(0, MOVIE_ASSIST_LIMITS.scriptChars)}\n>>>`,
    ]),
    images: [],
    schema: SPLIT_SCHEMA,
    maxOutputTokens: MOVIE_ASSIST_MAX_OUTPUT_TOKENS.sceneSplit,
    temperature,
  };
};

export interface MovieSceneSuggestion {
  title: string;
  action: string;
  camera: string;
  audioNotes: string;
  durationSec: number;
  cast: MovieCastMember[];
  locationId?: string;
  dialogue: Array<{ characterId: string; line: string; delivery: string }>;
  chainFromPrevious: boolean;
  decisions: Array<{ field: string; value: string }>;
  /** The dialogue needs longer than the longest clip, so it should be trimmed or split. */
  tooLong: boolean;
}

/**
 * Turns the model's scenes into ready-to-add scenes: unknown labels are dropped, a speaker missing
 * from the cast is added in their story look, and the clip length is picked to fit the dialogue.
 */
export const parseSceneSplit = (
  raw: unknown,
  ctx: MovieAssistContext,
  durations: readonly number[]
): MovieSceneSuggestion[] => {
  if (!isRecord(raw)) return [];
  const labels = assistLabels(ctx.world);
  const supported = [...new Set(durations.filter((value) => value > 0))].sort((a, b) => a - b);
  const preferred = preferredSceneDuration(supported);
  const longest = supported.length ? Math.max(...supported) : preferred;
  const lookFor = (character: MovieCharacter) =>
    ctx.story.cast.find(({ characterId }) => characterId === character.id)?.lookId ??
    character.looks[0]?.id;

  return cleanList(raw.scenes, MOVIE_ASSIST_LIMITS.scenes).flatMap((entry, index) => {
    if (!isRecord(entry)) return [];
    const cast: MovieCastMember[] = [];
    const addCast = (character: MovieCharacter, lookId: string | undefined) => {
      if (!lookId || cast.some(({ characterId }) => characterId === character.id)) return;
      cast.push({ characterId: character.id, lookId });
    };
    for (const value of cleanList(entry.cast, MOVIE_ASSIST_LIMITS.dataOptions)) {
      const label = readLabel(value);
      const look = labels.looks.get(label);
      if (look) addCast(look.character, look.look.id);
      else {
        const character = labels.characters.get(label);
        if (character) addCast(character, lookFor(character));
      }
    }
    const lines = cleanDialogue(entry.dialogue, labels);
    for (const { characterId } of lines) {
      const character = ctx.world.characters.find(({ id }) => id === characterId);
      if (character) addCast(character, lookFor(character));
    }
    // A speaker without any look cannot be cast, so their lines cannot be rendered.
    const dialogue = lines.filter(({ characterId }) =>
      cast.some((member) => member.characterId === characterId)
    );
    const action = prose(entry.action, MOVIE_ASSIST_LIMITS.chars.action, labels);
    if (!action && !dialogue.length) return [];

    const needed = estimateDialogueSeconds(
      dialogue.map(({ characterId, line }, position) => ({
        id: String(position),
        speaker: { type: 'character' as const, characterId },
        line,
        delivery: '',
      })),
      ctx.universe.readinessConfig
    );
    const fits = supported.find((value) => value >= needed);
    const durationSec = needed <= preferred ? preferred : (fits ?? longest);
    const place = labels.places.get(readLabel(entry.place));
    const locationId = place?.id ?? ctx.story.locationIds[0];
    return [
      {
        title:
          prose(entry.title, MOVIE_ASSIST_LIMITS.chars.title, labels) ||
          `Scene ${ctx.scenes.length + index + 1}`,
        action,
        camera: prose(entry.camera, MOVIE_ASSIST_LIMITS.chars.camera, labels),
        audioNotes: prose(entry.audioNotes, MOVIE_ASSIST_LIMITS.chars.audioNotes, labels),
        durationSec,
        cast,
        ...(locationId ? { locationId } : {}),
        dialogue,
        chainFromPrevious: entry.continuesPrevious === true && (index > 0 || ctx.scenes.length > 0),
        decisions: cleanDecisions(entry.decisions, MOVIE_ASSIST_LIMITS.sceneDecisions, labels),
        tooLong: needed > longest,
      },
    ];
  });
};

/** A suggested scene as a scene record, its AI choices recorded so they can be reviewed. */
export const sceneFromSuggestion = (
  suggestion: MovieSceneSuggestion,
  { storyId, newId, now }: { storyId: string; newId: () => string; now: number }
): MovieScene => ({
  id: newId(),
  storyId,
  type: 'generated',
  title: suggestion.title,
  action: suggestion.action,
  camera: suggestion.camera,
  dialogue: suggestion.dialogue.map(({ characterId, line, delivery }) => ({
    id: newId(),
    speaker: { type: 'character', characterId },
    line,
    delivery,
  })),
  audioNotes: suggestion.audioNotes,
  durationSec: suggestion.durationSec,
  cast: suggestion.cast,
  ...(suggestion.locationId ? { locationId: suggestion.locationId } : {}),
  assetIds: [],
  chainFromPrevious: suggestion.chainFromPrevious,
  aiDecisions: suggestion.decisions.map(({ field, value }): MovieAiDecision => ({
    id: newId(),
    source: 'sceneSplit',
    field,
    value,
    createdAt: now,
  })),
});

// Canon suggestions -------------------------------------------------------------------------

const CANON_SCHEMA: MovieAssistSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['newFacts', 'retireFacts', 'beatsDone', 'resolveArcs'],
  properties: {
    newFacts: { type: 'array', items: { type: 'string' } },
    retireFacts: {
      type: 'array',
      items: { type: 'string', description: 'Fact label, such as F1.' },
    },
    beatsDone: {
      type: 'array',
      items: { type: 'string', description: 'Beat label, such as A1-B2.' },
    },
    resolveArcs: {
      type: 'array',
      items: { type: 'string', description: 'Arc label, such as A1.' },
    },
  },
};

const sceneSummary = (scene: MovieScene, index: number, world: MovieWorld) => {
  const lines = scene.dialogue.map(({ speaker, line }) => {
    const name =
      speaker.type === 'character'
        ? world.characters.find(({ id }) => id === speaker.characterId)?.name
        : undefined;
    return `  ${name ?? 'Someone'}: ${oneLine(line, 200)}`;
  });
  const text =
    scene.type === 'insert'
      ? `${index + 1}. ${oneLine(scene.title, 80)} (an inserted image)`
      : `${index + 1}. ${oneLine(scene.title, 80)}: ${oneLine(scene.action, 500)}`;
  return [text, ...lines].join('\n');
};

export const buildCanonSuggestRequest = (
  ctx: MovieAssistContext,
  temperature: number
): MovieAssistRequest => {
  const labels = assistLabels(ctx.world);
  const arcs = ctx.world.arcs.filter(({ id }) => ctx.story.arcIds.includes(id));
  return {
    feature: 'canonSuggest',
    step: 'generate',
    system: [
      "You keep a story universe's canon consistent.",
      'From a finished story, suggest new facts that are now true, existing facts it made untrue, beats it completed and arcs it resolved.',
      `Suggest only what the story clearly shows. Each new fact is one short sentence that names people and places, never labels. At most ${MOVIE_ASSIST_LIMITS.newFacts} new facts.`,
      'Use only the labels listed. Reply with JSON only, matching the schema. Empty lists are fine.',
    ].join(' '),
    prompt: joinSections([
      universeLines(ctx.universe).join('\n'),
      section('Canon (true before this story)', canonLines(labels)),
      section('Arcs this story touches', arcLines(arcs, labels)),
      storyLines(ctx, labels).join('\n'),
      section(
        'Scenes',
        ctx.scenes.map((scene, index) => sceneSummary(scene, index, ctx.world))
      ),
    ]),
    images: [],
    schema: CANON_SCHEMA,
    maxOutputTokens: MOVIE_ASSIST_MAX_OUTPUT_TOKENS.canonSuggest,
    temperature,
  };
};

export interface MovieCanonSuggestions {
  newFacts: string[];
  retireFactIds: string[];
  beats: Array<{ arcId: string; beatId: string }>;
  resolveArcIds: string[];
}

/** Only suggestions that change something: new facts not already canon, open beats, open arcs. */
export const parseCanonSuggest = (
  raw: unknown,
  ctx: MovieAssistContext
): MovieCanonSuggestions | null => {
  if (!isRecord(raw)) return null;
  const labels = assistLabels(ctx.world);
  const known = new Set(
    ctx.world.canon
      .filter(({ status }) => status === 'active')
      .map(({ text }) => text.trim().toLowerCase())
  );
  const newFacts = unique(
    cleanList(raw.newFacts, MOVIE_ASSIST_LIMITS.newFacts)
      .map((fact) => prose(fact, MOVIE_ASSIST_LIMITS.chars.fact, labels))
      .filter((fact) => fact && !known.has(fact.toLowerCase()))
  );
  const retireFactIds = unique(
    cleanList(raw.retireFacts, 20).flatMap((value) => {
      const fact = labels.facts.get(readLabel(value));
      return fact ? [fact.id] : [];
    })
  );
  const beats = cleanList(raw.beatsDone, 40).flatMap((value) => {
    const entry = labels.beats.get(readLabel(value));
    return entry && ctx.story.arcIds.includes(entry.arc.id) && !entry.beat.done
      ? [{ arcId: entry.arc.id, beatId: entry.beat.id }]
      : [];
  });
  const resolveArcIds = unique(
    cleanList(raw.resolveArcs, 10).flatMap((value) => {
      const arc = labels.arcs.get(readLabel(value));
      return arc && ctx.story.arcIds.includes(arc.id) && arc.status === 'open' ? [arc.id] : [];
    })
  );
  return {
    newFacts,
    retireFactIds,
    beats: beats.filter(
      (beat, index) => beats.findIndex(({ beatId }) => beatId === beat.beatId) === index
    ),
    resolveArcIds,
  };
};

// Consistency check -------------------------------------------------------------------------

const CONSISTENCY_SCHEMA: MovieAssistSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['characters', 'otherIssues'],
  properties: {
    characters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'present', 'matchesReference', 'notes'],
        properties: {
          id: { type: 'string', description: 'Character label, such as C1.' },
          present: { type: 'boolean' },
          matchesReference: { type: 'boolean' },
          notes: { type: 'string' },
        },
      },
    },
    otherIssues: { type: 'array', items: { type: 'string' } },
  },
};

/** Who a consistency check looks for, with the image the clip was rendered from when there was one. */
export interface MovieConsistencySubject {
  character: MovieCharacter;
  look?: MovieLook;
  /** Asset of the primary reference image, when it has media. */
  referenceBlobKey?: string;
  referenceName?: string;
}

/**
 * The scene cast, each with the reference image the take sent for them, or else their look's
 * primary image as it is now.
 */
export const consistencySubjects = (
  scene: MovieScene,
  take: Pick<MovieTake, 'references'>,
  world: MovieWorld
): MovieConsistencySubject[] => {
  const assets = new Map(world.assets.map((asset) => [asset.id, asset]));
  return scene.cast.flatMap(({ characterId, lookId }) => {
    const character = world.characters.find(({ id }) => id === characterId);
    if (!character) return [];
    const look = character.looks.find(({ id }) => id === lookId);
    const sent = take.references.find(
      (reference) => reference.role === 'character' && reference.characterId === characterId
    );
    const asset = assets.get(sent?.assetId ?? look?.referenceAssetIds[0] ?? '');
    return [
      {
        character,
        ...(look ? { look } : {}),
        ...(asset?.blobKey && asset.kind === 'image'
          ? { referenceBlobKey: asset.blobKey, referenceName: asset.name }
          : {}),
      },
    ];
  });
};

export const buildConsistencyRequest = ({
  universe,
  world,
  scene,
  subjects,
  contactSheetBlobKey,
  temperature,
}: {
  universe: MovieUniverse;
  world: MovieWorld;
  scene: MovieScene;
  subjects: readonly MovieConsistencySubject[];
  contactSheetBlobKey: string;
  temperature: number;
}): MovieAssistRequest => {
  const labels = assistLabels(world);
  const images: MovieAssistImage[] = [
    { label: 'Image 1', name: 'Contact sheet', blobKey: contactSheetBlobKey },
  ];
  const lines = subjects.map((subject) => {
    let reference = 'no reference image; judge from the description';
    if (subject.referenceBlobKey) {
      const label = `Image ${images.length + 1}`;
      images.push({
        label,
        name: subject.referenceName ?? subject.character.name,
        blobKey: subject.referenceBlobKey,
      });
      reference = `reference ${label.toLowerCase()}`;
    }
    const look = subject.look
      ? ` Look "${oneLine(subject.look.name, 60)}"${subject.look.description.trim() ? `: ${oneLine(subject.look.description, 300)}` : ''}.`
      : '';
    return `- ${labels.characterLabel.get(subject.character.id)} ${oneLine(subject.character.name, 80)} (${reference}). ${oneLine(subject.character.bible)}${look}`;
  });
  return {
    feature: 'consistencyCheck',
    step: 'generate',
    system: [
      'You check frames of an AI-generated video against character references.',
      'Be strict about identity: species, face, hair or fur, build and outfit must match the reference and description in every frame.',
      'Reply with JSON only, matching the schema. Keep notes short.',
    ].join(' '),
    prompt: joinSections([
      'Image 1 is a contact sheet: 10 frames of the clip in order, left to right, top to bottom.',
      `Scene: ${oneLine(scene.action, 500)}`,
      section('Characters who should appear', lines),
      [
        'For each character give present (seen in any frame), matchesReference (false if they differ from their reference or description in any frame, or turn into someone else) and notes (what differs, or empty).',
        'In otherIssues list other visible problems: extra or missing limbs, warped faces, on-screen text, logos or watermarks, someone who should not be there. Leave it empty when there is nothing to report.',
      ].join('\n'),
    ]),
    images,
    schema: CONSISTENCY_SCHEMA,
    maxOutputTokens: MOVIE_ASSIST_MAX_OUTPUT_TOKENS.consistencyCheck,
    temperature,
  };
};

export type MovieConsistencyResult = Pick<
  NonNullable<MovieTakeChecks['consistency']>,
  'characters' | 'otherIssues'
>;

/**
 * Results for exactly the characters checked. One the model left out is reported as not seen,
 * so a skipped character is never shown as fine.
 */
export const parseConsistency = (
  raw: unknown,
  subjects: readonly MovieConsistencySubject[],
  world: MovieWorld
): MovieConsistencyResult | null => {
  if (!isRecord(raw)) return null;
  const labels = assistLabels(world);
  const reported = new Map<
    string,
    { present: boolean; matchesReference: boolean; notes: string }
  >();
  for (const entry of cleanList(raw.characters, 20)) {
    if (!isRecord(entry)) continue;
    const character = labels.characters.get(readLabel(entry.id));
    if (!character || reported.has(character.id)) continue;
    const present = entry.present === true;
    reported.set(character.id, {
      present,
      matchesReference: present && entry.matchesReference === true,
      notes: prose(entry.notes, MOVIE_ASSIST_LIMITS.chars.note, labels),
    });
  }
  return {
    characters: subjects.map(({ character }) => ({
      characterId: character.id,
      ...(reported.get(character.id) ?? {
        present: false,
        matchesReference: false,
        notes: 'The model did not report on this character.',
      }),
    })),
    otherIssues: cleanList(raw.otherIssues, MOVIE_ASSIST_LIMITS.otherIssues)
      .map((issue) => prose(issue, MOVIE_ASSIST_LIMITS.chars.note, labels))
      .filter(Boolean),
  };
};

/** How many problems a consistency result reports. */
export const consistencyIssueCount = (result: MovieConsistencyResult) =>
  result.characters.filter(({ present, matchesReference }) => !present || !matchesReference)
    .length + result.otherIssues.length;

// Availability ------------------------------------------------------------------------------

/** Why an assist cannot run yet, in words that say what to do; undefined when it can. */
export const assistBlockedReason = (
  feature: MovieAiFeature,
  ctx: MovieAssistContext,
  {
    model,
    hasApiKey,
    script,
  }: { model: string | null | undefined; hasApiKey: boolean; script?: string }
) => {
  if (!hasApiKey) return 'Add your OpenRouter key in Settings to use AI assists.';
  if (!model)
    return feature === 'consistencyCheck'
      ? "Choose a checking model in the universe's Settings."
      : "Choose a writing model in the universe's Settings.";
  const hasCharacters = ctx.world.characters.some(({ looks }) => looks.length > 0);
  if ((feature === 'scriptDraft' || feature === 'sceneSplit') && !hasCharacters)
    return 'Add a character with a look to the universe first.';
  if (feature === 'sceneSplit' && !script?.trim()) return 'Write or draft a script first.';
  if (
    feature === 'canonSuggest' &&
    !ctx.scenes.some(({ action, dialogue }) => action.trim() || dialogue.length)
  )
    return 'Write some scenes first.';
  return undefined;
};
