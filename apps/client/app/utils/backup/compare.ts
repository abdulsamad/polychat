import { z } from 'zod';
import { modelProviders, profiles, type ImageAttachment, type modelProviderType } from 'utils';

import { enqueuePersistence } from '@/store';
import {
  addCompareRuns,
  addCompareSuites,
  addCompareVotes,
  getCompareRuns,
  getCompareSuites,
  getCompareVotes,
  MAX_COMPARE_MEDIA_RUNS,
  MAX_COMPARE_RUNS,
  MAX_COMPARE_SUITES,
  MAX_COMPARE_VOTES,
  MAX_SUITE_PROMPTS,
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
} from '@/utils/lforage';
import { MAX_COMPARE_MODELS } from '@/utils/compare-slots';
import { pythonRunSchema } from '@/utils/python/results';
import { imageSchema, optional, videoSchema } from '@/utils/thread-import';

import {
  defineSection,
  exact,
  idSchema,
  isSameContent,
  oneOf,
  parseWith,
  plural,
  text,
  timeSchema,
  type BackupSection,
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
  rubric,
  settings: optional(
    exact<CompareSlotSettings>({
      temperature: optional(z.number()),
      maxTokens: optional(z.number()),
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
  results: z
    .array(
      exact<ICompareVoteResult>({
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
      })
    )
    .max(MAX_COMPARE_MODELS),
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
  add: (items: Item[]) => Promise<AddedRecords<Item> & { withoutMedia?: number }>;
  limit: number;
}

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
      add: async (items) => {
        const { added, kept, here, noRoom, withoutMedia } = await write(() => add(items));
        const given = new Map(items.map((item) => [item.id, item]));
        return {
          added,
          kept,
          different: here.filter(
            (record) => !isSameContent(section.parse(record, 1), given.get(record.id))
          ).length,
          failed: noRoom,
          ...(withoutMedia && {
            lost: [
              {
                count: withoutMedia,
                what: 'run',
                why: `came in without pictures or videos: Compare keeps those of ${MAX_COMPARE_MEDIA_RUNS} runs.`,
              },
            ],
          }),
          ...(noRoom && {
            note: `Compare keeps up to ${section.describe(limit)}, so the oldest stayed out.`,
          }),
        };
      },
    }),
  });

export const compareRunsSection = defineCompareSection<ICompareRun>({
  label: 'Compare history',
  describe: plural('run'),
  parse: parseWith(runSchema),
  read: getCompareRuns,
  add: addCompareRuns,
  limit: MAX_COMPARE_RUNS,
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
