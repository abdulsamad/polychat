import { z } from 'zod';
import { modelProviders, profiles, type ImageAttachment, type modelProviderType } from 'utils';

import { enqueuePersistence } from '@/store';
import {
  addCompareRuns,
  addCompareSuites,
  addCompareVotes,
  collectFileIds,
  getCompareRuns,
  getCompareSuites,
  getCompareVotes,
  MAX_COMPARE_MEDIA_RUNS,
  MAX_COMPARE_RUNS,
  MAX_COMPARE_SUITES,
  MAX_COMPARE_VOTES,
  MAX_SUITE_PROMPTS,
  readChatFile,
  type AddedRecords,
  type CompareRubric,
  type CompareSlotSettings,
  type CompareSuiteTag,
  type CompareTurn,
  type CompareWinner,
  type ICompareRun,
  type ICompareRunColumn,
  type ICompareSuite,
  type ICompareVote,
  type ICompareVoteResult,
  type ReplacedAnswer,
} from '@/utils/storage';
import { MAX_COMPARE_MODELS } from '@/utils/compare-slots';
import { pythonRunSchema } from '@/utils/python/results';
import { isFileId, storeRunPictures } from '@/utils/stored-files';
import { imageSchema, optional, videoSchema } from '@/utils/thread-import';

import { createFileRestorer } from './restore-files';
import {
  defineSection,
  exact,
  idSchema,
  isSameContent,
  isStoredMedia,
  oneOf,
  parseWith,
  plural,
  text,
  timeSchema,
  type BackupSection,
  type RestoreOutcome,
  type StoredMedia,
} from './section';

type Usage = NonNullable<ICompareRunColumn['usage']>;

const amount = optional(z.number().nonnegative());
const flag = optional(z.literal(true));
const provider: z.ZodType<modelProviderType> = z.enum(modelProviders);
const outputType = optional(
  oneOf<NonNullable<ICompareRun['outputType']>>({ image: true, video: true })
);
const usage = optional(
  exact<Usage>({
    inputTokens: amount,
    outputTokens: amount,
    totalTokens: amount,
    reasoningTokens: amount,
    cachedInputTokens: amount,
  })
);
const score = optional(z.number().min(1).max(5));
const rubric = optional(
  exact<CompareRubric>({ correctness: score, clarity: score, conciseness: score })
);

const replacedSchema: z.ZodType<ReplacedAnswer> = exact<ReplacedAnswer>({ usage, costUsd: amount });

const voteResultSchema = exact<ICompareVoteResult>({
  columnId: optional(z.string()),
  model: text<ICompareVoteResult['model']>(),
  provider,
  ttftMs: z.number().nullable(),
  totalMs: z.number().nullable(),
  usage,
  costUsd: amount,
  finishReason: optional(z.string()),
  ranPython: flag,
  rubric,
  failed: z.boolean(),
  stopped: flag,
  pythonDidNotLoad: flag,
});

const columnSchema = exact<ICompareRunColumn>({
  id: idSchema,
  model: text<ICompareRunColumn['model']>(),
  modelLabel: z.string(),
  provider,
  isFree: optional(z.boolean()),
  status: oneOf<ICompareRunColumn['status']>({ done: true, failed: true, stopped: true }),
  content: z.string(),
  image: optional(imageSchema),
  video: optional(videoSchema),
  hasPython: flag,
  ranPython: flag,
  pythonRuns: optional(z.array(pythonRunSchema).max(20)),
  arePicturesLeftOut: flag,
  fileAttachments: optional(
    z.array(
      exact<ImageAttachment>({
        id: z.string(),
        name: z.string(),
        mediaType: text<ImageAttachment['mediaType']>(),
        size: z.number(),
        // History keeps only the names of files Python made.
        dataUrl: z.string().transform(() => ''),
        fileId: z.unknown().transform(() => undefined),
        width: z.unknown().transform(() => undefined),
        height: z.unknown().transform(() => undefined),
        description: z.unknown().transform(() => undefined),
        madeFrom: z.unknown().transform(() => undefined),
        editOf: z.unknown().transform(() => undefined),
      })
    )
  ),
  error: optional(z.string()),
  ttftMs: amount,
  totalMs: amount,
  reasoningStartMs: amount,
  usage,
  finishReason: optional(z.string()),
  servedModelId: optional(z.string()),
  costUsd: amount,
  replaced: optional(z.array(replacedSchema)),
  votedAs: optional(voteResultSchema),
  rubric,
  settings: optional(
    exact<CompareSlotSettings>({
      temperature: optional(z.number()),
      maxTokens: optional(z.number().nullable()),
      profile: optional(
        z.enum(profiles.map(({ code }) => code) as [(typeof profiles)[number]['code']])
      ),
      pythonTool: optional(z.literal(false)),
      size: optional(z.string()),
      quality: optional(z.enum(['standard', 'hd'])),
      style: optional(z.enum(['vivid', 'natural'])),
      duration: optional(z.number()),
      resolution: optional(z.string()),
      aspectRatio: optional(z.string()),
      generateAudio: optional(z.boolean()),
    })
  ),
  sample: optional(z.number()),
  slotId: optional(z.string()),
  history: optional(z.array(exact<CompareTurn>({ prompt: z.string(), answer: z.string() }))),
});

const runSchema = exact<ICompareRun>({
  id: idSchema,
  timestamp: timeSchema,
  prompt: z.string(),
  columns: z.array(columnSchema).min(1).max(MAX_COMPARE_MODELS),
  winner: text<CompareWinner>().nullable(),
  winnerColumnId: optional(z.string()),
  blind: optional(z.boolean()),
  parentRunId: optional(z.string()),
  earlierSlotIds: optional(z.array(z.string())),
  attachments: optional(
    z.array(
      exact<NonNullable<ICompareRun['attachments']>[number]>({
        name: z.string(),
        mediaType: z.string(),
        size: z.number(),
      })
    )
  ),
  suite: optional(
    exact<CompareSuiteTag>({
      suiteId: idSchema,
      suiteName: z.string(),
      suiteRunId: idSchema,
      index: z.number().int().nonnegative(),
      total: z.number().int().positive(),
    })
  ),
  outputType,
  isMediaPruned: optional(z.boolean()),
  isExample: optional(z.undefined()),
});

const voteSchema = exact<ICompareVote>({
  id: idSchema,
  timestamp: timeSchema,
  prompt: z.string(),
  results: z.array(voteResultSchema).max(MAX_COMPARE_MODELS),
  winner: text<CompareWinner>(),
  winnerColumnId: optional(z.string()),
  blind: optional(z.boolean()),
  outputType,
});

const suiteSchema = exact<ICompareSuite>({
  id: idSchema,
  name: z.string(),
  prompts: z.array(z.string()).min(1).max(MAX_SUITE_PROMPTS),
  createdAt: timeSchema,
});

interface CompareRecords<Item extends { id: string }> extends Pick<
  BackupSection<Item>,
  'label' | 'describe' | 'parse'
> {
  read: () => Promise<Item[]>;
  add: (items: Item[]) => Promise<AddedRecords<Item>>;
  limit: number;
}

const toOutcome = <Item extends { id: string }>(
  items: readonly Item[],
  { added, kept, here, noRoom }: AddedRecords<Item>,
  { parse, describe, limit }: Pick<CompareRecords<Item>, 'parse' | 'describe' | 'limit'>
): RestoreOutcome => {
  const given = new Map(items.map((item) => [item.id, item]));
  return {
    added,
    kept,
    different: here.filter((record) => !isSameContent(parse(record, 1), given.get(record.id)))
      .length,
    failed: noRoom,
    ...(noRoom && { note: `Compare keeps up to ${describe(limit)}, so the oldest stayed out.` }),
  };
};

/**
 * Compare keeps lists with a limit. A record here under the same id stays as it is, since a vote
 * or a rename made here is the person's latest, and nothing here is pushed out to make room.
 */
const defineCompareSection = <Item extends { id: string }>({
  read,
  add,
  limit,
  ...section
}: CompareRecords<Item>) =>
  defineSection<Item>({
    ...section,
    version: 1,
    read: async function* () {
      yield* await enqueuePersistence(read);
    },
    createRestorer: ({ write }) => ({
      add: async (items) => toOutcome(items, await write(() => add(items)), { ...section, limit }),
    }),
  });

interface RunItem {
  run: ICompareRun;
  /** Pictures that this browser didn't have when it was backed up. */
  missingFiles?: number;
}

const parseRun = parseWith(runSchema);
const missingFilesSchema = z.object({ missingFiles: z.number().int().positive() });
const runs = { parse: parseRun, describe: plural('run'), limit: MAX_COMPARE_RUNS };

/** Its pictures come before a run, so it is only ever added with them stored. */
export const compareRunsSection = defineSection<StoredMedia | RunItem>({
  label: 'Compare history',
  // 2: pictures come apart from their runs. Those of version 1 have them inside, as
  // `storeRunPictures` takes them.
  version: 2,
  describe: runs.describe,
  read: async function* () {
    const written = new Set<string>();
    for (const run of await enqueuePersistence(getCompareRuns)) {
      let missingFiles = 0;
      for (const fileId of collectFileIds(run)) {
        if (written.has(fileId)) continue;
        const blob = await readChatFile(fileId);
        if (blob) {
          written.add(fileId);
          yield { key: fileId, blob };
        } else missingFiles += 1;
      }
      yield missingFiles ? { ...run, missingFiles } : run;
    }
  },
  isCounted: (item) => !isStoredMedia(item),
  parse: (value) => {
    if (isStoredMedia(value)) return isFileId(value.key) ? value : null;
    const run = parseRun(value);
    return run && { run, missingFiles: missingFilesSchema.safeParse(value).data?.missingFiles };
  },
  getLost: (item) =>
    !isStoredMedia(item) && item.missingFiles
      ? [{ count: item.missingFiles, what: 'picture' }]
      : [],
  createRestorer: (context) => {
    const files = createFileRestorer(context);
    return {
      add: async (items) => {
        const damaged = await files.add(items.filter(isStoredMedia));
        const given = items.flatMap((item) => (isStoredMedia(item) ? [] : [item.run]));
        const fitting = given.filter(files.hasAllOf);
        const { withoutMedia, outcome } = await context.write(async () => {
          const { stored, fileIds } = await storeRunPictures(fitting);
          const result = await addCompareRuns(stored, fileIds);
          return { ...result, outcome: toOutcome(stored, result, runs) };
        });
        const unsaved = given.length - fitting.length;
        return {
          ...outcome,
          failed: (outcome.failed ?? 0) + unsaved,
          lost: [
            ...damaged,
            ...(withoutMedia
              ? [
                  {
                    count: withoutMedia,
                    what: 'run',
                    why: `came in without pictures or videos: Compare keeps those of ${MAX_COMPARE_MEDIA_RUNS} runs.`,
                  },
                ]
              : []),
          ],
          ...(unsaved && { note: files.getNote() }),
        };
      },
      finish: files.finish,
    };
  },
});

export const compareVotesSection = defineCompareSection<ICompareVote>({
  label: 'Compare votes',
  describe: plural('vote'),
  parse: parseWith(voteSchema),
  read: getCompareVotes,
  add: addCompareVotes,
  limit: MAX_COMPARE_VOTES,
});

export const compareSuitesSection = defineCompareSection<ICompareSuite>({
  label: 'Prompt suites',
  describe: plural('suite'),
  parse: parseWith(suiteSchema),
  read: getCompareSuites,
  add: addCompareSuites,
  limit: MAX_COMPARE_SUITES,
});
