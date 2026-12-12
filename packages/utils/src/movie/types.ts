import type { supportedLanguagesType } from '../types';

/** Bumped when a stored Movie Maker document changes shape, so it can be migrated on read. */
export const MOVIE_SCHEMA_VERSION = 1;

export type MovieAiLevel = 'manual' | 'assisted' | 'autopilot';

export const movieAiFeatures = [
  'scriptDraft',
  'sceneSplit',
  'canonSuggest',
  'consistencyCheck',
] as const;
export type MovieAiFeature = (typeof movieAiFeatures)[number];

export type MovieAiAssistMode = 'manual' | 'auto';
/** What an AI assist does with vague input. */
export type MovieClarifyPolicy = 'ask' | 'blocking-only' | 'fill';
/** Whether readiness errors block a render or only warn. Hard technical errors always block. */
export type MovieReadinessPolicy = 'block' | 'warn';
/** Which calls may skip the confirm click when their estimate is within autoConfirmLimit. */
export type MovieSpendPolicy = 'confirm-all' | 'auto-assists-under-limit' | 'auto-all-under-limit';
export type MovieCreativity = 'precise' | 'balanced' | 'creative';
export type MovieSeedMode = 'locked' | 'new';
/** A one-request bypass, set only by the "Decide for me" button or a slash command. */
export type MovieRequestOverride = 'auto' | 'ask' | 'manual';

export interface MovieAiSettings {
  /** The preset last applied. Fine-tuned settings that match no preset read as "Custom". */
  aiLevel: MovieAiLevel;
  aiAssist: Record<MovieAiFeature, MovieAiAssistMode>;
  clarify: MovieClarifyPolicy;
  readiness: MovieReadinessPolicy;
  spend: MovieSpendPolicy;
  creativity: Record<MovieAiFeature, MovieCreativity>;
  seedMode: MovieSeedMode;
  /** USD. A call auto-confirms only when the spend policy allows it and its estimate is at most this. */
  autoConfirmLimit: number;
  /** OpenRouter chat model for script drafts, scene splits and canon suggestions. */
  textModel?: string | null;
  /** OpenRouter chat model that reads images, for consistency checks. */
  visionModel?: string | null;
}

export type MovieAiSettingsOverride = Partial<Omit<MovieAiSettings, 'aiAssist' | 'creativity'>> & {
  aiAssist?: Partial<MovieAiSettings['aiAssist']>;
  creativity?: Partial<MovieAiSettings['creativity']>;
};

export interface MovieRenderDefaults {
  /** OpenRouter video model ids. They are discovered with the user's key, so they are plain strings. */
  draftModel: string | null;
  finalModel: string | null;
  /** OpenRouter image model for preview frames and generated reference images. */
  imageModel: string | null;
  aspectRatio: string;
  resolution: string;
  generateAudio: boolean;
}

export interface MovieReadinessConfig {
  minActionWords: number;
  /** Speaking rate used to check that dialogue fits the clip, in the universe language. */
  wordsPerSecond: number;
  speakerChangePauseSec: number;
}

export interface MovieUniverse {
  id: string;
  name: string;
  description: string;
  /** Global look and tone, sent with every scene. */
  styleBlock: string;
  /** Things every render must avoid. */
  negativesLine: string;
  /** Default dialogue language. */
  language: supportedLanguagesType;
  defaults: MovieRenderDefaults;
  ai: MovieAiSettings;
  /** Blocks a final render until the scene has an approved draft. */
  requireDraftBeforeFinal: boolean;
  readinessConfig: MovieReadinessConfig;
  isTemplate: boolean;
  /** The universe this one was copied from. Informational only; copies never read it. */
  sourceUniverseId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MovieLook {
  id: string;
  name: string;
  /** Outfit and appearance, added to the character bible in prompts. */
  description: string;
  /** Ordered asset version ids. The first is the primary identity image. */
  referenceAssetIds: string[];
}

export interface MovieCharacter {
  id: string;
  universeId: string;
  name: string;
  aliases: string[];
  /** Locked canonical description, sent verbatim. */
  bible: string;
  voice: string;
  traits: string;
  relationships: string;
  looks: MovieLook[];
}

export interface MovieLocation {
  id: string;
  universeId: string;
  name: string;
  description: string;
  referenceAssetIds: string[];
}

export type MovieAssetKind = 'image' | 'video' | 'audio';
export type MovieAssetOrigin = 'upload' | 'generated' | 'frame' | 'export';

/** One immutable version of an asset. Editing an asset writes a new record in the same lineage. */
export interface MovieAsset {
  id: string;
  universeId: string;
  /** Shared by every version of the same asset. */
  lineageId: string;
  version: number;
  kind: MovieAssetKind;
  origin: MovieAssetOrigin;
  name: string;
  description: string;
  tags: string[];
  /** Key of the stored media. Unset for description-only assets that have no media yet. */
  blobKey?: string;
  mediaType?: string;
  size?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  /** How an AI-generated asset was made and what it cost. */
  generation?: { model: string; prompt: string; estimatedCost?: number; cost?: number };
  createdAt: number;
}

export type MovieCanonStatus = 'active' | 'retired';

export interface MovieCanonFact {
  id: string;
  universeId: string;
  text: string;
  sourceStoryId?: string;
  status: MovieCanonStatus;
  createdAt: number;
}

export interface MovieArcBeat {
  id: string;
  text: string;
  done: boolean;
}

export interface MovieArc {
  id: string;
  universeId: string;
  title: string;
  description: string;
  beats: MovieArcBeat[];
  status: 'open' | 'resolved';
}

export interface MovieCastMember {
  characterId: string;
  lookId: string;
}

export type MovieSpeaker =
  { type: 'character'; characterId: string } | { type: 'slot'; slotId: string };

export interface MovieDialogueLine {
  id: string;
  speaker: MovieSpeaker;
  line: string;
  delivery: string;
}

/** A choice an AI assist made, shown on the scene or take so the user can see and undo it. */
export interface MovieAiDecision {
  id: string;
  source: MovieAiFeature | 'gap-fill';
  field: string;
  value: string;
  createdAt: number;
}

/** One AI assist call. Kept on the story so assists count toward its spend and budget. */
export interface MovieAiCall {
  id: string;
  feature: MovieAiFeature;
  /** 'clarify' phrases questions before the main call. */
  step: 'clarify' | 'generate';
  model: string;
  estimatedCost?: number;
  actualCost?: number;
  /**
   * 'invalid': the model answered without usable JSON, and was still billed. 'cancelled': stopped
   * after it was sent, so it may have been billed. 'failed': rejected or never sent, not billed.
   */
  status: 'done' | 'invalid' | 'cancelled' | 'failed';
  /** The take a consistency check looked at. */
  takeId?: string;
  createdAt: number;
}

export type MovieStoryKind = 'sequel' | 'standalone' | 'side' | 'prequel';

export interface MovieSpeakerSlot {
  id: string;
  label: string;
}

export interface MovieStory {
  id: string;
  universeId: string;
  title: string;
  logline: string;
  kind: MovieStoryKind;
  cast: MovieCastMember[];
  locationIds: string[];
  assetIds: string[];
  /** Arcs this story touches. An arc's stories are derived from this list. */
  arcIds: string[];
  /** 'current' shows all active canon to the user and to AI assists; 'ignore' hides it. */
  canonMode: 'current' | 'ignore';
  /** The only source of scene order. */
  sceneIds: string[];
  /** Speaker placeholders of a story built from a template, until characters fill them. */
  speakerSlots: MovieSpeakerSlot[];
  /** USD limit for everything spent on this story. */
  budget?: number;
  finalExportAssetId?: string;
  aiOverride?: MovieAiSettingsOverride;
  /** The story written out, by the user or from an accepted AI draft. Scenes can be split from it. */
  script?: string;
  /** Choices an AI draft made that the user did not specify, shown so they can be reviewed. */
  aiDecisions?: MovieAiDecision[];
  aiCalls?: MovieAiCall[];
  createdAt: number;
  updatedAt: number;
}

export type MovieInsertLayout = 'phone-screen' | 'full-frame';

export interface MovieScene {
  id: string;
  storyId: string;
  type: 'generated' | 'insert';
  title: string;
  /** The user's text, sent verbatim. */
  action: string;
  camera: string;
  dialogue: MovieDialogueLine[];
  audioNotes: string;
  durationSec: number;
  cast: MovieCastMember[];
  locationId?: string;
  assetIds: string[];
  chainFromPrevious: boolean;
  /**
   * How a chained scene uses the previous last frame. 'reference' (default) sends it as one more
   * reference image, so character references still apply. 'exact' starts the video on that frame
   * through `frame_images`; providers then ignore the other references, so none are sent.
   */
  chainStart?: 'reference' | 'exact';
  /**
   * An image draft and final renders start on exactly, usually an approved preview of this scene.
   * It locks the opening framing and takes the place of chaining. Providers ignore the other
   * references when a first frame is given, so none are sent.
   */
  startFrameAssetId?: string;
  /** A full manual prompt, sent exactly instead of the assembled one. */
  promptOverride?: string;
  approvedTakeId?: string;
  /** Reused by every take while the seed mode is 'locked'. */
  seed?: number;
  renderOverride?: Partial<MovieRenderDefaults>;
  /** Insert scenes turn an uploaded asset into a clip at export and are never sent to a model. */
  insert?: { assetId?: string; layout: MovieInsertLayout; soundAssetId?: string };
  aiDecisions: MovieAiDecision[];
}

export type MovieTakeTier = 'preview' | 'draft' | 'final';
export type MovieTakeStatus = 'submitting' | 'generating' | 'ready' | 'failed' | 'cancelled';
export type MovieReferenceRole =
  | 'character'
  | 'location'
  | 'scene-asset'
  | 'previous-frame'
  /** Sent as the video's exact first frame (`frame_images`), not as a reference. */
  | 'first-frame';

export interface MovieTakeReference {
  assetId: string;
  version: number;
  role: MovieReferenceRole;
  characterId?: string;
}

export interface MovieTakeSettings {
  durationSec: number;
  resolution: string;
  aspectRatio: string;
  generateAudio: boolean;
  seed?: number;
}

export interface MovieTakeChecks {
  technical?: {
    durationSec: number;
    width: number;
    height: number;
    hasAudio: boolean;
    durationMatches: boolean;
    /** null when the requested resolution label cannot be measured, such as "1K". */
    resolutionMatches: boolean | null;
    aspectRatioMatches: boolean | null;
  };
  audio?: {
    peakDb: number;
    rmsDb: number;
    silentGaps: Array<{ startSec: number; endSec: number }>;
  };
  consistency?: {
    model: string;
    cost?: number;
    checkedAt: number;
    otherIssues: string[];
    characters: Array<{
      characterId: string;
      present: boolean;
      matchesReference: boolean;
      notes: string;
    }>;
  };
}

export interface MovieTake {
  id: string;
  sceneId: string;
  /** A preview is a single still keyframe rendered before paying for a video. */
  tier: MovieTakeTier;
  model: string;
  settings: MovieTakeSettings;
  /** The exact prompt string that was sent. */
  assembledPrompt: string;
  /** In the order they were sent. */
  references: MovieTakeReference[];
  /** References left out because of the model's reference limit. */
  droppedReferences: MovieTakeReference[];
  jobId?: string;
  /** When the request left the device. A take stopped after this may still have been billed. */
  sentAt?: number;
  status: MovieTakeStatus;
  error?: string;
  estimatedCost?: number;
  actualCost?: number;
  /** Video for draft and final takes, image for previews. */
  mediaBlobKey?: string;
  /** Small JPEG data URL. */
  thumbnail?: string;
  firstFrameAssetId?: string;
  lastFrameAssetId?: string;
  contactSheetBlobKey?: string;
  checks?: MovieTakeChecks;
  aiDecisions: MovieAiDecision[];
  createdAt: number;
  completedAt?: number;
  /** Deleted takes lose their media but keep their cost for waste tracking. */
  deletedAt?: number;
}

/** Everything a universe owns apart from its stories. */
export interface MovieWorld {
  characters: MovieCharacter[];
  locations: MovieLocation[];
  assets: MovieAsset[];
  canon: MovieCanonFact[];
  arcs: MovieArc[];
}

/** A whole universe in memory, as copied, templated and seeded. */
export interface MovieUniverseBundle {
  universe: MovieUniverse;
  world: MovieWorld;
  stories: MovieStory[];
  scenes: MovieScene[];
  takes: MovieTake[];
}

export type MovieIdFactory = () => string;
