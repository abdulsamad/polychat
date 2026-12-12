import { languages } from '../languages';
import type { VideoModelCapabilities } from '../models';
import { MAX_VIDEO_INPUT_REFERENCES, MAX_VIDEO_PROMPT_CHARS } from '../schemas';
import {
  estimateImageCost,
  estimateVideoCost,
  summarizeStorySpend,
  type MovieCostEstimate,
  type MovieImagePrice,
} from './cost';
import { formatCharacterBlock } from './prompt';
import type {
  MovieAsset,
  MovieCastMember,
  MovieScene,
  MovieSeedMode,
  MovieSpeakerSlot,
  MovieStory,
  MovieTake,
  MovieTakeReference,
  MovieTakeTier,
  MovieUniverse,
  MovieWorld,
} from './types';

/** Everything a scene render depends on. `scenes` and `takes` belong to the scene's story. */
export interface MovieSceneContext {
  universe: MovieUniverse;
  story: MovieStory;
  scene: MovieScene;
  /** The story's scenes in story order. */
  scenes: readonly MovieScene[];
  world: MovieWorld;
  takes: readonly MovieTake[];
}

export interface MovieRenderSettings {
  model: string | null;
  durationSec: number;
  resolution: string;
  aspectRatio: string;
  generateAudio: boolean;
}

/** Model and clip settings for a tier: the scene's overrides, then the universe defaults. */
export const resolveRenderSettings = (
  universe: Pick<MovieUniverse, 'defaults'>,
  scene: Pick<MovieScene, 'durationSec' | 'renderOverride'>,
  tier: MovieTakeTier
): MovieRenderSettings => {
  const override = scene.renderOverride ?? {};
  const defaults = universe.defaults;
  const model =
    tier === 'preview'
      ? (override.imageModel ?? defaults.imageModel)
      : tier === 'final'
        ? (override.finalModel ?? defaults.finalModel)
        : (override.draftModel ?? defaults.draftModel);
  return {
    model: model ?? null,
    durationSec: scene.durationSec,
    resolution: override.resolution ?? defaults.resolution,
    aspectRatio: override.aspectRatio ?? defaults.aspectRatio,
    generateAudio: tier === 'preview' ? false : (override.generateAudio ?? defaults.generateAudio),
  };
};

/**
 * Reference image limits that providers document but OpenRouter's model list does not report,
 * matched by model id prefix. Veo 3.1: https://ai.google.dev/gemini-api/docs/veo
 */
const DOCUMENTED_VIDEO_REFERENCE_LIMITS: ReadonlyArray<readonly [prefix: string, limit: number]> = [
  ['google/veo-3.1', 3],
];

/** The documented reference limit for a video model, when its provider publishes one. */
export const documentedVideoReferenceLimit = (model: string | null | undefined) =>
  model
    ? DOCUMENTED_VIDEO_REFERENCE_LIMITS.find(([prefix]) => model.startsWith(prefix))?.[1]
    : undefined;

/**
 * The reference limit for a model: its reported limit, never above the request cap. A reported 0
 * means the model takes none.
 */
export const referenceLimitFor = (reported?: number) =>
  reported !== undefined && reported >= 0
    ? Math.min(reported, MAX_VIDEO_INPUT_REFERENCES)
    : MAX_VIDEO_INPUT_REFERENCES;

const usableImage = (asset: MovieAsset | undefined): asset is MovieAsset =>
  Boolean(asset && asset.kind === 'image' && asset.blobKey);

/** The approved take of the scene before this one, when it finished and was not deleted. */
export const previousApprovedTake = (
  ctx: Pick<MovieSceneContext, 'scene' | 'scenes' | 'takes'>
) => {
  const index = ctx.scenes.findIndex(({ id }) => id === ctx.scene.id);
  const previous = index > 0 ? ctx.scenes[index - 1] : undefined;
  const take = previous && ctx.takes.find(({ id }) => id === previous.approvedTakeId);
  return take && take.status === 'ready' && !take.deletedAt ? take : undefined;
};

/**
 * Whether a video render starts on an exact frame: the scene's own start frame, or the previous
 * scene's last frame when chained exactly. Previews never do; they are how start frames are made.
 */
export const startsFromExactFrame = (
  scene: Pick<MovieScene, 'chainFromPrevious' | 'chainStart' | 'startFrameAssetId'>,
  tier: MovieTakeTier
) =>
  tier !== 'preview' &&
  (Boolean(scene.startFrameAssetId) || (scene.chainFromPrevious && scene.chainStart === 'exact'));

/**
 * Reference images in a fixed order: each cast member's primary look image, the location image,
 * the scene's extra images, then the previous scene's last frame when chained. Duplicates are
 * skipped, and anything past the model's limit is dropped from the end.
 */
export const selectSceneReferences = (
  ctx: Pick<MovieSceneContext, 'scene' | 'scenes' | 'takes' | 'world'>,
  limit: number,
  tier: MovieTakeTier = 'draft'
): { sent: MovieTakeReference[]; dropped: MovieTakeReference[] } => {
  const { scene, world } = ctx;
  const assets = new Map(world.assets.map((asset) => [asset.id, asset]));
  if (startsFromExactFrame(scene, tier)) {
    // Providers ignore other references when a first frame is given, so only the frame is sent.
    // Without a usable frame the scene falls back to the usual references below.
    const frame = assets.get(
      scene.startFrameAssetId ?? previousApprovedTake(ctx)?.lastFrameAssetId ?? ''
    );
    if (usableImage(frame))
      return {
        sent: [{ assetId: frame.id, version: frame.version, role: 'first-frame' }],
        dropped: [],
      };
  }
  const candidates: MovieTakeReference[] = [];
  const add = (
    assetId: string | undefined,
    reference: Omit<MovieTakeReference, 'assetId' | 'version'>
  ) => {
    const asset = assetId ? assets.get(assetId) : undefined;
    if (!usableImage(asset) || candidates.some((entry) => entry.assetId === asset.id)) return;
    candidates.push({ assetId: asset.id, version: asset.version, ...reference });
  };

  for (const member of scene.cast) {
    const character = world.characters.find(({ id }) => id === member.characterId);
    const look = character?.looks.find(({ id }) => id === member.lookId);
    add(look?.referenceAssetIds[0], { role: 'character', characterId: member.characterId });
  }
  const location = world.locations.find(({ id }) => id === scene.locationId);
  add(location?.referenceAssetIds[0], { role: 'location' });
  for (const assetId of scene.assetIds) add(assetId, { role: 'scene-asset' });
  if (scene.chainFromPrevious)
    add(previousApprovedTake(ctx)?.lastFrameAssetId, { role: 'previous-frame' });

  const max = Math.max(0, limit);
  return { sent: candidates.slice(0, max), dropped: candidates.slice(max) };
};

export const languageName = (code: string) =>
  languages.find((language) => language.code === code)?.text ?? code;

const speakerName = (
  speaker: MovieScene['dialogue'][number]['speaker'],
  world: MovieWorld,
  slots: readonly MovieSpeakerSlot[]
) =>
  speaker.type === 'character'
    ? (world.characters.find(({ id }) => id === speaker.characterId)?.name ?? 'Unknown character')
    : (slots.find(({ id }) => id === speaker.slotId)?.label ?? 'Unassigned speaker');

/**
 * The prompt in a fixed order: format and style, location, cast, props, continuity, action and
 * camera, dialogue, audio, then what to avoid. User text is used verbatim. Canon is never sent:
 * the video prompt describes only what is on screen. A preview frame is a still, so it leaves
 * out dialogue and audio. A prompt override is returned exactly as written.
 */
export const assembleScenePrompt = ({
  universe,
  story,
  scene,
  world,
  references,
  settings,
  tier,
}: Pick<MovieSceneContext, 'universe' | 'story' | 'scene' | 'world'> & {
  references: readonly MovieTakeReference[];
  settings: Pick<MovieRenderSettings, 'durationSec' | 'aspectRatio'>;
  tier: MovieTakeTier;
}) => {
  if (scene.promptOverride?.trim()) return scene.promptOverride;
  const imageNumber = (match: (reference: MovieTakeReference) => boolean) => {
    const index = references.findIndex(match);
    return index === -1 ? undefined : index + 1;
  };
  const matchesImage = (number: number | undefined) =>
    number === undefined ? '' : ` (matches reference image ${number})`;
  const sections: string[] = [];
  const style = universe.styleBlock.trim();

  sections.push(
    (tier === 'preview'
      ? `Format: a single still frame showing the opening moment of the shot, ${settings.aspectRatio} aspect ratio.`
      : `Format: ${settings.durationSec}-second video, ${settings.aspectRatio} aspect ratio.`) +
      (style ? ` ${style}` : '')
  );

  const location = world.locations.find(({ id }) => id === scene.locationId);
  if (location) {
    const number = imageNumber(({ role }) => role === 'location');
    const description = location.description.trim();
    sections.push(
      `Location: ${location.name.trim()}${matchesImage(number)}.${description ? ` ${description}` : ''}`
    );
  }

  const cast = scene.cast.flatMap((member, index) => {
    const character = world.characters.find(({ id }) => id === member.characterId);
    if (!character) return [];
    const look = character.looks.find(({ id }) => id === member.lookId);
    const number = imageNumber(
      ({ role, characterId }) => role === 'character' && characterId === member.characterId
    );
    return [formatCharacterBlock(character, look, index + 1, number)];
  });
  if (cast.length) sections.push(cast.join('\n\n'));

  const props = scene.assetIds.flatMap((assetId) => {
    const asset = world.assets.find(({ id }) => id === assetId);
    if (!asset) return [];
    const number = imageNumber((reference) => reference.assetId === assetId);
    const description = asset.description.trim();
    return [
      `- ${asset.name.trim()}${matchesImage(number)}${description ? `: ${description}` : ''}`,
    ];
  });
  if (props.length) sections.push(`Props:\n${props.join('\n')}`);

  const frame = imageNumber(({ role }) => role === 'previous-frame');
  if (frame !== undefined)
    sections.push(
      `Continuity: the shot continues directly from reference image ${frame}, the last frame of the previous scene.`
    );
  else if (references.some(({ role }) => role === 'first-frame'))
    sections.push(
      scene.startFrameAssetId
        ? 'Continuity: the video starts exactly on the provided first frame and continues the action from it.'
        : 'Continuity: the video starts exactly on the provided first frame, the last frame of the previous scene.'
    );

  const action = scene.action.trim();
  const camera = scene.camera.trim();
  if (action || camera)
    sections.push(
      [action && `Action: ${action}`, camera && `Camera: ${camera}`].filter(Boolean).join('\n')
    );

  if (tier !== 'preview' && scene.dialogue.length) {
    const lines = scene.dialogue.map(({ speaker, line, delivery }) => {
      const name = speakerName(speaker, world, story.speakerSlots);
      const note = delivery.trim() ? ` (${delivery.trim()})` : '';
      return `${name}${note}: "${line.trim()}"`;
    });
    sections.push(
      `Dialogue in ${languageName(universe.language)}, spoken in this order. Only the character who is speaking moves their mouth; everyone else keeps their mouth closed and stays silent.\n${lines.join('\n')}`
    );
  }

  const audio = scene.audioNotes.trim();
  if (tier !== 'preview' && audio) sections.push(`Audio: ${audio}`);

  const negatives = universe.negativesLine.trim();
  if (negatives) sections.push(negatives);
  return sections.join('\n\n');
};

export type MovieReadinessLevel = 'hard' | 'error' | 'warning';

export interface MovieReadinessIssue {
  code: string;
  /** Hard issues always block. Errors block unless the AI level allows overriding them. */
  level: MovieReadinessLevel;
  message: string;
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Seconds the dialogue needs at the universe speaking rate, with a pause per speaker change. */
export const estimateDialogueSeconds = (
  dialogue: MovieScene['dialogue'],
  { wordsPerSecond, speakerChangePauseSec }: MovieUniverse['readinessConfig']
) => {
  let changes = 0;
  for (let index = 1; index < dialogue.length; index++) {
    if (JSON.stringify(dialogue[index].speaker) !== JSON.stringify(dialogue[index - 1].speaker))
      changes += 1;
  }
  const words = dialogue.reduce((total, { line }) => total + wordCount(line), 0);
  return words / Math.max(wordsPerSecond, 0.1) + changes * speakerChangePauseSec;
};

const sameValue = (options: readonly (string | number)[], value: string | number) =>
  options.some((option) => String(option).toLowerCase() === String(value).toLowerCase());

/**
 * Free, deterministic checks that run before any render. The render buttons stay disabled while
 * a hard issue remains, or while an error remains and the readiness policy is "block".
 */
export const getSceneReadiness = (
  ctx: MovieSceneContext,
  {
    tier,
    settings,
    capabilities,
    references,
    dropped,
    prompt,
    estimate,
    spent,
    hasApiKey,
  }: {
    tier: MovieTakeTier;
    settings: MovieRenderSettings;
    capabilities?: VideoModelCapabilities;
    references: readonly MovieTakeReference[];
    dropped: readonly MovieTakeReference[];
    prompt: string;
    estimate: MovieCostEstimate;
    spent: number;
    hasApiKey: boolean;
  }
): MovieReadinessIssue[] => {
  const { universe, story, scene, world } = ctx;
  const issues: MovieReadinessIssue[] = [];
  const hard = (code: string, message: string) => issues.push({ code, level: 'hard', message });
  const error = (code: string, message: string) => issues.push({ code, level: 'error', message });
  const warning = (code: string, message: string) =>
    issues.push({ code, level: 'warning', message });
  const isVideo = tier !== 'preview';

  if (scene.type === 'insert') {
    hard(
      'insert-scene',
      'Insert scenes are built from their asset at export and are never rendered.'
    );
    return issues;
  }

  if (!scene.cast.length) error('no-cast', 'Add at least one character to the scene.');
  for (const member of scene.cast) {
    const character = world.characters.find(({ id }) => id === member.characterId);
    const look = character?.looks.find(({ id }) => id === member.lookId);
    if (!character)
      error('missing-character', 'A cast member no longer exists. Remove them from the scene.');
    else if (!look) error('missing-look', `Choose a look for ${character.name}.`);
    else if (!look.referenceAssetIds.length)
      warning(
        'look-without-reference',
        `${character.name}'s "${look.name}" look has no reference image.`
      );
  }
  if (!scene.locationId || !world.locations.some(({ id }) => id === scene.locationId))
    error('no-location', 'Choose a location.');

  if (scene.promptOverride?.trim()) {
    warning('prompt-override', 'A manual prompt is sent instead of the assembled one.');
  } else if (wordCount(scene.action) < universe.readinessConfig.minActionWords) {
    error(
      'short-action',
      `Describe the action in at least ${universe.readinessConfig.minActionWords} words.`
    );
  }

  if (isVideo) {
    if (!(settings.durationSec > 0)) error('no-duration', 'Choose a duration.');
    if (
      capabilities?.durations?.length &&
      settings.durationSec > 0 &&
      !sameValue(capabilities.durations, settings.durationSec)
    )
      hard(
        'unsupported-duration',
        `This model cannot render ${settings.durationSec} seconds. It supports ${capabilities.durations.filter((value) => value > 0).join(', ')} seconds.`
      );
    if (
      capabilities?.resolutions?.length &&
      !sameValue(capabilities.resolutions, settings.resolution)
    )
      hard(
        'unsupported-resolution',
        `This model does not render ${settings.resolution}. It supports ${capabilities.resolutions.join(', ')}.`
      );
    if (settings.generateAudio && capabilities?.generateAudio === false)
      hard(
        'unsupported-audio',
        'This model cannot generate audio. Turn audio off for this scene or pick another model.'
      );
  }
  if (
    capabilities?.aspectRatios?.length &&
    !sameValue(capabilities.aspectRatios, settings.aspectRatio)
  )
    hard(
      'unsupported-aspect-ratio',
      `This model does not render ${settings.aspectRatio}. It supports ${capabilities.aspectRatios.join(', ')}.`
    );

  const castIds = new Set(scene.cast.map(({ characterId }) => characterId));
  for (const { speaker } of scene.dialogue) {
    if (speaker.type === 'slot') {
      const slot = story.speakerSlots.find(({ id }) => id === speaker.slotId);
      error('unfilled-slot', `Assign a character to ${slot?.label ?? 'every speaker slot'}.`);
    } else if (!castIds.has(speaker.characterId)) {
      const name =
        world.characters.find(({ id }) => id === speaker.characterId)?.name ?? 'A speaker';
      error('speaker-not-in-cast', `${name} speaks but is not in the scene cast.`);
    }
  }
  if (scene.dialogue.some(({ line }) => !line.trim()))
    error('empty-line', 'Fill in or remove empty dialogue lines.');
  if (isVideo && scene.dialogue.length && settings.durationSec > 0) {
    const needed = estimateDialogueSeconds(scene.dialogue, universe.readinessConfig);
    if (needed > settings.durationSec)
      error(
        'dialogue-too-long',
        `The dialogue needs about ${needed.toFixed(1)} seconds but the clip is ${settings.durationSec}. Shorten it or lengthen the clip.`
      );
  }

  // A start frame decides how draft and final renders begin, so chaining applies only to previews.
  // Frame support is judged once the model's details load; until then the missing price blocks.
  const startFrame = isVideo && scene.startFrameAssetId !== undefined;
  if (startFrame) {
    if (!usableImage(world.assets.find(({ id }) => id === scene.startFrameAssetId)))
      error(
        'start-frame-missing',
        'The start frame is no longer available, so this scene would start from its references instead. Choose a new one.'
      );
    if (capabilities && !capabilities.frameImages?.includes('first_frame'))
      hard(
        'unsupported-first-frame',
        'This model cannot start from a start frame. Pick a model that supports first frames, or clear the start frame.'
      );
    if (scene.chainFromPrevious)
      warning(
        'start-frame-replaces-chain',
        "This scene starts on its start frame, not on the previous scene's last frame."
      );
  } else if (scene.chainFromPrevious) {
    const index = ctx.scenes.findIndex(({ id }) => id === scene.id);
    const previous = previousApprovedTake(ctx);
    if (index <= 0) error('chain-first-scene', 'The first scene has nothing to continue from.');
    else if (!previous)
      error('chain-not-approved', 'Approve a take of the previous scene to continue from it.');
    else if (!previous.lastFrameAssetId)
      (startsFromExactFrame(scene, tier) ? error : warning)(
        'chain-no-frame',
        "The previous take's last frame is not available, so this scene starts from its references instead."
      );
    if (startsFromExactFrame(scene, tier) && previous?.lastFrameAssetId) {
      if (capabilities && !capabilities.frameImages?.includes('first_frame'))
        hard(
          'unsupported-first-frame',
          'This model cannot start from an exact frame. Use the frame as a reference instead, or pick a model that supports first frames.'
        );
      warning(
        'exact-frame-only',
        'Starting from the exact frame sends no character or location reference images; the model sees only the frame.'
      );
    }
  }

  if (tier === 'final' && universe.requireDraftBeforeFinal) {
    const approved = ctx.takes.find(({ id }) => id === scene.approvedTakeId);
    const hasApprovedDraft = Boolean(
      approved && !approved.deletedAt && (approved.tier === 'draft' || approved.tier === 'final')
    );
    if (!hasApprovedDraft)
      hard(
        'draft-required',
        'Approve a draft of this scene first. You can turn this rule off in Settings.'
      );
  }

  if (dropped.length) {
    const names = dropped.map(
      ({ assetId }) => world.assets.find(({ id }) => id === assetId)?.name ?? 'an image'
    );
    warning(
      'references-dropped',
      `This model takes ${references.length} reference images, so ${names.join(', ')} ${dropped.length === 1 ? 'is' : 'are'} left out.`
    );
  }
  if (prompt.length > MAX_VIDEO_PROMPT_CHARS)
    hard(
      'prompt-too-long',
      `The prompt is ${prompt.length} characters; the limit is ${MAX_VIDEO_PROMPT_CHARS}.`
    );

  // The key comes first: models are listed only once it is added.
  if (!hasApiKey) hard('no-key', 'Add your OpenRouter key to render.');
  if (!settings.model)
    hard(
      'no-model',
      tier === 'preview'
        ? 'Choose an image model for this universe.'
        : `Choose a ${tier} model for this universe.`
    );
  else if (estimate.usd === undefined)
    hard('no-price', `${estimate.reason} Pick a model with a published price.`);
  if (
    story.budget !== undefined &&
    estimate.usd !== undefined &&
    spent + estimate.usd > story.budget
  )
    hard(
      'over-budget',
      `This render would bring the story to $${(spent + estimate.usd).toFixed(2)}, over its $${story.budget.toFixed(2)} budget. Raise the budget to continue.`
    );
  return issues;
};

/** 'ready' renders now, 'override' needs an explicit "Render anyway", 'blocked' cannot render. */
export const readinessGate = (
  issues: readonly MovieReadinessIssue[],
  policy: MovieUniverse['ai']['readiness']
): 'ready' | 'override' | 'blocked' => {
  if (issues.some(({ level }) => level === 'hard')) return 'blocked';
  if (issues.some(({ level }) => level === 'error'))
    return policy === 'warn' ? 'override' : 'blocked';
  return 'ready';
};

export interface MovieRenderPlan {
  tier: MovieTakeTier;
  settings: MovieRenderSettings;
  prompt: string;
  references: MovieTakeReference[];
  dropped: MovieTakeReference[];
  estimate: MovieCostEstimate;
  /** Spend on the story so far, including renders still running. */
  spent: number;
  issues: MovieReadinessIssue[];
}

/**
 * Everything a render would send and cost, computed once so the confirm sheet shows exactly
 * what goes out. Video estimates come from the model's price list; previews from the image
 * model's endpoint prices.
 */
export const planSceneRender = (
  ctx: MovieSceneContext,
  {
    tier,
    capabilities,
    imagePricing,
    imageReferenceLimit,
    hasApiKey,
  }: {
    tier: MovieTakeTier;
    capabilities?: VideoModelCapabilities;
    imagePricing?: ReadonlyArray<ReadonlyArray<MovieImagePrice>>;
    imageReferenceLimit?: number;
    hasApiKey: boolean;
  }
): MovieRenderPlan => {
  const settings = resolveRenderSettings(ctx.universe, ctx.scene, tier);
  const limit =
    tier === 'preview'
      ? referenceLimitFor(imageReferenceLimit)
      : referenceLimitFor(
          capabilities?.maxReferences ?? documentedVideoReferenceLimit(settings.model)
        );
  const { sent, dropped } = selectSceneReferences(ctx, limit, tier);
  const prompt = assembleScenePrompt({ ...ctx, references: sent, settings, tier });
  const estimate: MovieCostEstimate =
    tier === 'preview'
      ? imagePricing
        ? estimateImageCost(imagePricing, { referenceCount: sent.length })
        : { reason: 'Loading the image price.' }
      : estimateVideoCost(capabilities?.pricingSkus, {
          durationSec: settings.durationSec,
          resolution: settings.resolution,
          generateAudio: settings.generateAudio,
          referenceCount: sent.length,
        });
  const spent = summarizeStorySpend(ctx.takes, ctx.scenes, ctx.story.aiCalls).spent;
  return {
    tier,
    settings,
    prompt,
    references: sent,
    dropped,
    estimate,
    spent,
    issues: getSceneReadiness(ctx, {
      tier,
      settings,
      capabilities: tier === 'preview' ? undefined : capabilities,
      references: sent,
      dropped,
      prompt,
      estimate,
      spent,
      hasApiKey,
    }),
  };
};

/**
 * The seed for a new take. A locked seed is reused for every take of the scene, so a retake only
 * changes what the user edited; the first locked take stores its seed on the scene.
 */
export const resolveTakeSeed = (
  scene: Pick<MovieScene, 'seed'>,
  mode: MovieSeedMode,
  random: () => number
): { seed: number; sceneSeed?: number } => {
  const fresh = () => Math.floor(random() * 2_147_483_647);
  if (mode === 'locked') {
    if (scene.seed !== undefined) return { seed: scene.seed, sceneSeed: scene.seed };
    const seed = fresh();
    return { seed, sceneSeed: seed };
  }
  return { seed: fresh(), sceneSeed: scene.seed };
};

/**
 * Binds template speaker slots to characters: dialogue lines use the character, scenes where the
 * slot speaks gain them in their cast, the story cast gains them once, and filled slots go away.
 */
export const fillSpeakerSlots = (
  story: MovieStory,
  scenes: readonly MovieScene[],
  bindings: Readonly<Record<string, MovieCastMember>>
): { story: MovieStory; scenes: MovieScene[] } => {
  const addMember = (cast: readonly MovieCastMember[], member: MovieCastMember) =>
    cast.some(({ characterId }) => characterId === member.characterId)
      ? [...cast]
      : [...cast, member];
  let storyCast = [...story.cast];
  for (const slot of story.speakerSlots) {
    const member = bindings[slot.id];
    if (member) storyCast = addMember(storyCast, member);
  }
  return {
    story: {
      ...story,
      cast: storyCast,
      speakerSlots: story.speakerSlots.filter(({ id }) => !bindings[id]),
    },
    scenes: scenes.map((scene) => {
      if (scene.storyId !== story.id) return scene;
      let cast = [...scene.cast];
      const dialogue = scene.dialogue.map((line) => {
        if (line.speaker.type !== 'slot') return line;
        const member = bindings[line.speaker.slotId];
        if (!member) return line;
        cast = addMember(cast, member);
        return {
          ...line,
          speaker: { type: 'character' as const, characterId: member.characterId },
        };
      });
      return { ...scene, cast, dialogue };
    }),
  };
};
