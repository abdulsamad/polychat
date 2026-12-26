import { z } from 'zod';
import {
  collectMovieBlobKeys,
  languages,
  type MovieAiAssistMode,
  type MovieAiCall,
  type MovieAiDecision,
  type MovieAiFeature,
  type MovieAiLevel,
  type MovieAiSettings,
  type MovieAiSettingsOverride,
  type MovieArc,
  type MovieArcBeat,
  type MovieAsset,
  type MovieAssetKind,
  type MovieAssetOrigin,
  type MovieCanonFact,
  type MovieCanonStatus,
  type MovieCastMember,
  type MovieCharacter,
  type MovieClarifyPolicy,
  type MovieCreativity,
  type MovieDialogueLine,
  type MovieInsertLayout,
  type MovieLocation,
  type MovieLook,
  type MovieReadinessConfig,
  type MovieReadinessPolicy,
  type MovieReferenceRole,
  type MovieRenderDefaults,
  type MovieScene,
  type MovieSeedMode,
  type MovieSpeaker,
  type MovieSpeakerSlot,
  type MovieSpendPolicy,
  type MovieStory,
  type MovieStoryKind,
  type MovieTake,
  type MovieTakeChecks,
  type MovieTakeReference,
  type MovieTakeSettings,
  type MovieTakeStatus,
  type MovieTakeTier,
  type MovieUniverse,
  type MovieWorld,
} from 'utils';

import { enqueuePersistence } from '@/store';
import {
  getMovieBlob,
  getMovieBlobKeys,
  getMovieStories,
  getMovieTakes,
  getMovieUniverses,
  getMovieWorld,
  holdMovieSweeps,
  saveMovieBlob,
  saveMovieStories,
  saveMovieTakes,
  saveMovieUniverse,
  saveMovieWorld,
  sweepMovieStorage,
} from '@/utils/storage';
import { optional } from '@/utils/thread-import';

import {
  defineSection,
  deriveId,
  describeFailure,
  exact,
  idSchema,
  isSameContent,
  isStoredMedia,
  oneOf,
  plural,
  timeSchema,
  withMediaType,
  withoutUndefined,
  type Loss,
  type StoredMedia,
} from './section';

interface UniverseItem {
  universe: MovieUniverse;
  world: MovieWorld;
  stories: MovieStory[];
  scenes: MovieScene[];
  /** By story, as stored: a deleted scene's takes stay in their story's spend. */
  takes: Array<{ storyId: string; takes: MovieTake[] }>;
  /** How many of its media files this browser didn't have when it was backed up. */
  missing?: number;
}

/** A universe comes after its media, so it is only ever added with them stored. */
type MovieItem = StoredMedia | UniverseItem;

const string = z.string();
const number = z.number();
const boolean = z.boolean();
const ids = z.array(idSchema);
const optionalId = optional(idSchema);
const money = optional(number);
const mediaType = optional(string.regex(/^(image\/(?!svg)|video\/|audio\/)/));

const assistMode = oneOf<MovieAiAssistMode>({ manual: true, auto: true });
const creativity = oneOf<MovieCreativity>({ precise: true, balanced: true, creative: true });
const features: Record<MovieAiFeature, true> = {
  scriptDraft: true,
  sceneSplit: true,
  canonSuggest: true,
  consistencyCheck: true,
};
const feature = oneOf<MovieAiFeature>(features);
const aiShape = {
  aiLevel: oneOf<MovieAiLevel>({ manual: true, assisted: true, autopilot: true }),
  clarify: oneOf<MovieClarifyPolicy>({ ask: true, 'blocking-only': true, fill: true }),
  readiness: oneOf<MovieReadinessPolicy>({ block: true, warn: true }),
  spend: oneOf<MovieSpendPolicy>({
    'confirm-all': true,
    'auto-assists-under-limit': true,
    'auto-all-under-limit': true,
  }),
  seedMode: oneOf<MovieSeedMode>({ locked: true, new: true }),
  autoConfirmLimit: number.nonnegative(),
  textModel: optional(string.nullable()),
  visionModel: optional(string.nullable()),
};

const aiSettings = exact<MovieAiSettings>({
  ...aiShape,
  aiAssist: exact<MovieAiSettings['aiAssist']>({
    scriptDraft: assistMode,
    sceneSplit: assistMode,
    canonSuggest: assistMode,
    consistencyCheck: assistMode,
  }),
  creativity: exact<MovieAiSettings['creativity']>({
    scriptDraft: creativity,
    sceneSplit: creativity,
    canonSuggest: creativity,
    consistencyCheck: creativity,
  }),
});

const aiOverride = exact<MovieAiSettingsOverride>({
  aiLevel: optional(aiShape.aiLevel),
  clarify: optional(aiShape.clarify),
  readiness: optional(aiShape.readiness),
  spend: optional(aiShape.spend),
  seedMode: optional(aiShape.seedMode),
  autoConfirmLimit: optional(aiShape.autoConfirmLimit),
  textModel: aiShape.textModel,
  visionModel: aiShape.visionModel,
  aiAssist: optional(
    z.partialRecord(z.enum(Object.keys(features) as [MovieAiFeature]), assistMode)
  ),
  creativity: optional(
    z.partialRecord(z.enum(Object.keys(features) as [MovieAiFeature]), creativity)
  ),
});

const renderDefaults = {
  draftModel: string.nullable(),
  finalModel: string.nullable(),
  imageModel: string.nullable(),
  aspectRatio: string,
  resolution: string,
  generateAudio: boolean,
};

const universe = exact<MovieUniverse>({
  id: idSchema,
  name: string,
  description: string,
  styleBlock: string,
  negativesLine: string,
  language: z.enum(languages.map(({ code }) => code) as [MovieUniverse['language']]),
  defaults: exact<MovieRenderDefaults>(renderDefaults),
  ai: aiSettings,
  requireDraftBeforeFinal: boolean,
  readinessConfig: exact<MovieReadinessConfig>({
    minActionWords: number,
    wordsPerSecond: number.positive(),
    speakerChangePauseSec: number,
  }),
  isTemplate: boolean,
  sourceUniverseId: optionalId,
  createdAt: timeSchema,
  updatedAt: timeSchema,
});

const world = exact<MovieWorld>({
  characters: z.array(
    exact<MovieCharacter>({
      id: idSchema,
      universeId: idSchema,
      name: string,
      aliases: z.array(string),
      bible: string,
      voice: string,
      traits: string,
      relationships: string,
      looks: z.array(
        exact<MovieLook>({
          id: idSchema,
          name: string,
          description: string,
          referenceAssetIds: ids,
        })
      ),
    })
  ),
  locations: z.array(
    exact<MovieLocation>({
      id: idSchema,
      universeId: idSchema,
      name: string,
      description: string,
      referenceAssetIds: ids,
    })
  ),
  assets: z.array(
    exact<MovieAsset>({
      id: idSchema,
      universeId: idSchema,
      lineageId: idSchema,
      version: number,
      kind: oneOf<MovieAssetKind>({ image: true, video: true, audio: true }),
      origin: oneOf<MovieAssetOrigin>({ upload: true, generated: true, frame: true, export: true }),
      name: string,
      description: string,
      tags: z.array(string),
      blobKey: optionalId,
      mediaType,
      size: optional(number),
      width: optional(number),
      height: optional(number),
      durationSec: optional(number),
      generation: optional(
        exact<NonNullable<MovieAsset['generation']>>({
          model: string,
          prompt: string,
          estimatedCost: money,
          cost: money,
        })
      ),
      createdAt: timeSchema,
    })
  ),
  canon: z.array(
    exact<MovieCanonFact>({
      id: idSchema,
      universeId: idSchema,
      text: string,
      sourceStoryId: optionalId,
      status: oneOf<MovieCanonStatus>({ active: true, retired: true }),
      createdAt: timeSchema,
    })
  ),
  arcs: z.array(
    exact<MovieArc>({
      id: idSchema,
      universeId: idSchema,
      title: string,
      description: string,
      beats: z.array(exact<MovieArcBeat>({ id: idSchema, text: string, done: boolean })),
      status: oneOf<MovieArc['status']>({ open: true, resolved: true }),
    })
  ),
});

const cast = z.array(exact<MovieCastMember>({ characterId: idSchema, lookId: idSchema }));
const aiDecisions = z.array(
  exact<MovieAiDecision>({
    id: idSchema,
    source: z.union([feature, z.literal('gap-fill')]),
    field: string,
    value: string,
    createdAt: timeSchema,
  })
);

const story = exact<MovieStory>({
  id: idSchema,
  universeId: idSchema,
  title: string,
  logline: string,
  kind: oneOf<MovieStoryKind>({ sequel: true, standalone: true, side: true, prequel: true }),
  cast,
  locationIds: ids,
  assetIds: ids,
  arcIds: ids,
  canonMode: oneOf<MovieStory['canonMode']>({ current: true, ignore: true }),
  sceneIds: ids,
  speakerSlots: z.array(exact<MovieSpeakerSlot>({ id: idSchema, label: string })),
  budget: money,
  finalExportAssetId: optionalId,
  aiOverride: optional(aiOverride),
  script: optional(string),
  aiDecisions: optional(aiDecisions),
  aiCalls: optional(
    z.array(
      exact<MovieAiCall>({
        id: idSchema,
        feature,
        step: oneOf<MovieAiCall['step']>({ clarify: true, generate: true }),
        model: string,
        estimatedCost: money,
        actualCost: money,
        status: oneOf<MovieAiCall['status']>({
          done: true,
          invalid: true,
          cancelled: true,
          failed: true,
        }),
        takeId: optionalId,
        createdAt: timeSchema,
      })
    )
  ),
  createdAt: timeSchema,
  updatedAt: timeSchema,
});

type SpeakerOf<Type extends MovieSpeaker['type']> = Extract<MovieSpeaker, { type: Type }>;
const speakers = {
  character: exact<SpeakerOf<'character'>>({
    type: z.literal('character'),
    characterId: idSchema,
  }),
  slot: exact<SpeakerOf<'slot'>>({ type: z.literal('slot'), slotId: idSchema }),
} satisfies { [Type in MovieSpeaker['type']]: z.ZodType<SpeakerOf<Type>> };
const speaker: z.ZodType<MovieSpeaker> = z.union([speakers.character, speakers.slot]);

const scene = exact<MovieScene>({
  id: idSchema,
  storyId: idSchema,
  type: oneOf<MovieScene['type']>({ generated: true, insert: true }),
  title: string,
  action: string,
  camera: string,
  dialogue: z.array(
    exact<MovieDialogueLine>({ id: idSchema, speaker, line: string, delivery: string })
  ),
  audioNotes: string,
  durationSec: number,
  cast,
  locationId: optionalId,
  assetIds: ids,
  chainFromPrevious: boolean,
  chainStart: optional(
    oneOf<NonNullable<MovieScene['chainStart']>>({ reference: true, exact: true })
  ),
  startFrameAssetId: optionalId,
  promptOverride: optional(string),
  approvedTakeId: optionalId,
  seed: optional(number),
  renderOverride: optional(z.object(renderDefaults).partial()),
  insert: optional(
    exact<NonNullable<MovieScene['insert']>>({
      assetId: optionalId,
      layout: oneOf<MovieInsertLayout>({ 'phone-screen': true, 'full-frame': true }),
      soundAssetId: optionalId,
    })
  ),
  aiDecisions,
});

const references = z.array(
  exact<MovieTakeReference>({
    assetId: idSchema,
    version: number,
    role: oneOf<MovieReferenceRole>({
      character: true,
      location: true,
      'scene-asset': true,
      'previous-frame': true,
      'first-frame': true,
    }),
    characterId: optionalId,
  })
);

type Audio = NonNullable<MovieTakeChecks['audio']>;
type Consistency = NonNullable<MovieTakeChecks['consistency']>;
const checks = exact<MovieTakeChecks>({
  technical: optional(
    exact<NonNullable<MovieTakeChecks['technical']>>({
      durationSec: number,
      width: number,
      height: number,
      hasAudio: boolean,
      durationMatches: boolean,
      resolutionMatches: boolean.nullable(),
      aspectRatioMatches: boolean.nullable(),
    })
  ),
  audio: optional(
    exact<Audio>({
      // Silence is minus infinity, which JSON writes as null.
      peakDb: number.nullable().transform((value) => value ?? -Infinity),
      rmsDb: number.nullable().transform((value) => value ?? -Infinity),
      silentGaps: z.array(exact<Audio['silentGaps'][number]>({ startSec: number, endSec: number })),
    })
  ),
  consistency: optional(
    exact<Consistency>({
      model: string,
      cost: money,
      checkedAt: timeSchema,
      otherIssues: z.array(string),
      characters: z.array(
        exact<Consistency['characters'][number]>({
          characterId: idSchema,
          present: boolean,
          matchesReference: boolean,
          notes: string,
        })
      ),
    })
  ),
});

const take = exact<MovieTake>({
  id: idSchema,
  sceneId: idSchema,
  tier: oneOf<MovieTakeTier>({ preview: true, draft: true, final: true }),
  model: string,
  settings: exact<MovieTakeSettings>({
    durationSec: number,
    resolution: string,
    aspectRatio: string,
    generateAudio: boolean,
    seed: optional(number),
  }),
  assembledPrompt: string,
  references,
  droppedReferences: references,
  jobId: optional(string),
  sentAt: optional(timeSchema),
  status: oneOf<MovieTakeStatus>({
    submitting: true,
    generating: true,
    ready: true,
    failed: true,
    cancelled: true,
  }),
  error: optional(string),
  estimatedCost: money,
  actualCost: money,
  mediaBlobKey: optionalId,
  thumbnail: optional(string.regex(/^data:image\/(?!svg)/i)),
  firstFrameAssetId: optionalId,
  lastFrameAssetId: optionalId,
  contactSheetBlobKey: optionalId,
  checks: optional(checks),
  aiDecisions,
  createdAt: timeSchema,
  completedAt: optional(timeSchema),
  deletedAt: optional(timeSchema),
});

const universeSchema = exact<UniverseItem>({
  universe,
  world,
  stories: z.array(story),
  scenes: z.array(scene),
  takes: z.array(exact<UniverseItem['takes'][number]>({ storyId: idSchema, takes: z.array(take) })),
  missing: optional(z.number().int().positive()),
}).refine(({ stories, takes }) => {
  const storyIds = new Set(stories.map(({ id }) => id));
  return takes.every(({ storyId }) => storyIds.has(storyId));
});
const isUniverse = (item: MovieItem): item is UniverseItem => 'universe' in item;

const readUniverse = async (saved: MovieUniverse): Promise<UniverseItem> => {
  const [savedWorld, { stories, scenes }] = await Promise.all([
    getMovieWorld(saved.id),
    getMovieStories(saved.id),
  ]);
  const takes = await Promise.all(
    stories.map(async ({ id }) => ({ storyId: id, takes: await getMovieTakes(id) }))
  );
  return { universe: saved, world: savedWorld, stories, scenes, takes };
};

const mediaOf = (item: UniverseItem) =>
  collectMovieBlobKeys(
    [item.world],
    item.takes.flatMap(({ takes }) => takes)
  );

const readUniverses = async function* () {
  for (const saved of await enqueuePersistence(getMovieUniverses)) {
    const item = await enqueuePersistence(() => readUniverse(saved));
    yield { item, blobKeys: mediaOf(item) };
  }
};

/** Calls `change` with every text in the item, and builds it again from what that returns. */
const mapTexts = <T>(item: T, change: (text: string, key: string) => string, key = ''): T => {
  if (typeof item === 'string') return change(item, key) as T;
  if (Array.isArray(item)) return item.map((entry) => mapTexts(entry, change, key)) as T;
  if (typeof item !== 'object' || item === null) return item;
  return Object.fromEntries(
    Object.entries(item).map(([name, value]) => [name, mapTexts(value, change, name)])
  ) as T;
};

/**
 * A copy under ids of its own, always the same ones for the same content. Unlike a duplicate it has
 * the spend and the videos still being made, since the original may be on a device that is gone.
 * Checking such a video again is free, and nothing sends one: `resumeMovieTakes` only ever polls a
 * job, and a take without one is marked failed.
 */
const copyUniverse = async ({ missing: _missing, ...item }: UniverseItem) => {
  const { id, name } = item.universe;
  const seed = await deriveId(id, JSON.stringify(item));
  const ids = new Map([[id, seed]]);
  mapTexts(item, (text, key) => {
    if ((key === 'id' || key === 'lineageId') && !ids.has(text)) {
      ids.set(text, `${seed}-${ids.size}`);
    }
    return text;
  });
  // By the name of the field, so one added later is followed too. Media keeps its key: copies share it.
  const copy: UniverseItem = mapTexts(item, (text, key) =>
    /^id$|Ids?$/.test(key) ? (ids.get(text) ?? text) : text
  );
  copy.universe.name = `${name} (restored)`;
  return copy;
};

/** Whether the universe here has every story, scene and take of the file's, with their media. */
const hasAllOf = (here: UniverseItem, item: UniverseItem, blobKeys: ReadonlySet<string>) => {
  const storyIds = new Set(here.stories.map(({ id }) => id));
  const sceneIds = new Set(here.scenes.map(({ id }) => id));
  const takesHere = new Map(
    here.takes.flatMap(({ takes }) => takes.map((entry) => [entry.id, entry] as const))
  );
  return (
    item.stories.every(({ id }) => storyIds.has(id)) &&
    item.scenes.every(({ id }) => sceneIds.has(id)) &&
    item.takes.every(({ takes }) =>
      takes.every(({ id, deletedAt, mediaBlobKey, jobId }) => {
        if (deletedAt) return true;
        const mine = takesHere.get(id);
        if (!mine || mine.deletedAt) return false;
        const hasMedia = Boolean(mine.mediaBlobKey && blobKeys.has(mine.mediaBlobKey));
        // Media that isn't stored by now wasn't in the file either.
        if (mediaBlobKey && blobKeys.has(mediaBlobKey)) return hasMedia;
        return !jobId || hasMedia || Boolean(mine.jobId);
      })
    )
  );
};

/**
 * Paying without being asked is allowed here, by the person, never by a file: a changed one could
 * spend on their key. With a limit of 0 every call asks.
 */
const withoutSpendLimit = (item: UniverseItem): UniverseItem => ({
  ...item,
  universe: { ...item.universe, ai: { ...item.universe.ai, autoConfirmLimit: 0 } },
  stories: item.stories.map((entry) => {
    if (!entry.aiOverride) return entry;
    const { autoConfirmLimit: _limit, ...override } = entry.aiOverride;
    return { ...entry, aiOverride: override };
  }),
});

/** Only the time changes when a universe is opened and saved, and the limit isn't restored. */
const comparable = (item: UniverseItem) => {
  const { missing: _missing, universe: saved, ...rest } = withoutSpendLimit(item);
  return { ...rest, universe: { ...saved, updatedAt: 0 } };
};

/**
 * A universe here is never changed, except that media it had lost is put back. One that has every
 * story, scene and take of the file's stays as it is; otherwise the file's comes in beside it as
 * "<name> (restored)".
 */
export const moviesSection = defineSection<MovieItem>({
  label: 'Movie Maker projects',
  version: 1,
  describe: plural('universe'),
  marksCopies: true,
  read: async function* () {
    for await (const { item, blobKeys } of readUniverses()) {
      let missing = 0;
      for (const key of blobKeys) {
        const blob = await getMovieBlob(key);
        if (blob) yield { key, blob };
        else missing += 1;
      }
      yield missing ? { ...item, missing } : item;
    }
  },
  media: {
    measure: async () => {
      let count = 0;
      let bytes = 0;
      for await (const { blobKeys } of readUniverses()) {
        count += 1;
        for (const key of blobKeys) bytes += (await getMovieBlob(key))?.size ?? 0;
      }
      return { count, bytes };
    },
  },
  isCounted: isUniverse,
  parse: (value) => {
    if (isStoredMedia(value)) {
      return idSchema.safeParse(value.key).success
        ? withMediaType(value, ['image', 'video', 'audio'], 'application/octet-stream')
        : null;
    }
    const item = universeSchema.safeParse(value);
    return item.success ? withoutSpendLimit(withoutUndefined(item.data)) : null;
  },
  getLost: (item) =>
    isUniverse(item) && item.missing ? [{ count: item.missing, what: 'media file' }] : [],
  createRestorer: ({ write }) => {
    /** Held from the first media file on, or a sweep would take it for unused. */
    let releaseSweeps: (() => Promise<void>) | undefined;
    const added = new Set<string>();
    const unsaved = new Set<string>();

    const addMedia = async ({ key, blob }: StoredMedia) => {
      if (await getMovieBlob(key)) return;
      await saveMovieBlob(key, blob);
      if ((await getMovieBlob(key))?.size !== blob.size) throw new Error('Media not stored');
      added.add(key);
    };

    const addUniverse = async (item: UniverseItem) => {
      const [saved, blobKeys] = await Promise.all([getMovieUniverses(), getMovieBlobKeys()]);
      const existing = saved.find(({ id }) => id === item.universe.id);
      const here = existing && (await readUniverse(existing));
      if (here && hasAllOf(here, item, blobKeys)) {
        if ([...mediaOf(here)].some((key) => added.has(key))) return 'added';
        return isSameContent(comparable(here), comparable(item)) ? 'kept' : 'different';
      }
      const storyIds = new Set(
        (await Promise.all(saved.map(({ id }) => getMovieStories(id)))).flatMap(({ stories }) =>
          stories.map(({ id }) => id)
        )
      );
      // Takes are stored by story, so a story that is here under another universe is taken too.
      const isCopy = Boolean(here) || item.stories.some(({ id }) => storyIds.has(id));
      const { missing: _missing, ...next } = isCopy ? await copyUniverse(item) : item;
      const { id } = next.universe;
      const copy = isCopy && saved.find((entry) => entry.id === id);
      if (copy) {
        return isSameContent(comparable(await readUniverse(copy)), comparable(next))
          ? 'kept'
          : 'different';
      }
      await saveMovieWorld(id, next.world);
      await saveMovieStories(id, { stories: next.stories, scenes: next.scenes });
      for (const { storyId, takes } of next.takes) await saveMovieTakes(storyId, takes);
      // Last: until it is listed, nothing half written shows.
      await saveMovieUniverse(next.universe);
      return isCopy ? 'copied' : 'added';
    };

    return {
      add: async (items) => {
        releaseSweeps ??= await holdMovieSweeps();
        const outcome = { added: 0, copied: 0, kept: 0, different: 0, failed: 0, note: '' };
        const lost: Loss[] = [];
        const fail = (error: unknown) => {
          console.error('Failed to restore a Movie Maker project', error);
          outcome.note = describeFailure(error);
        };
        for (const item of items) {
          if (!isUniverse(item)) {
            try {
              await write(() => addMedia(item));
            } catch (error) {
              fail(error);
              unsaved.add(item.key);
            }
            continue;
          }
          const media = mediaOf(item);
          if ([...media].some((key) => unsaved.has(key))) {
            outcome.failed += 1;
            continue;
          }
          try {
            const result = await write(() => addUniverse(item));
            outcome[result === 'kept' || result === 'different' ? 'kept' : 'added'] += 1;
            if (result === 'copied' || result === 'different') outcome[result] += 1;
            if (result === 'kept' || result === 'different') continue;
            const stored = await getMovieBlobKeys();
            const count = [...media].filter((key) => !stored.has(key)).length;
            if (count) {
              lost.push({ count, what: 'media file', why: "couldn't be found in the backup." });
            }
          } catch (error) {
            fail(error);
            outcome.failed += 1;
          }
        }
        return { ...outcome, lost };
      },
      // Media of a universe that didn't make it in goes again.
      finish: async () => {
        await releaseSweeps?.();
        await write(sweepMovieStorage);
      },
    };
  },
});
