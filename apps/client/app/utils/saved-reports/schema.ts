import { z } from 'zod';

import { idSchema, oneOf, parseWith, timeSchema } from '@/utils/backup/section';
import type { ColumnType, DataFileKind } from '@/utils/data-check/types';
import { safeName } from '@/utils/python/chat-files';
import { MAX_CODE_CHARS } from '@/utils/python/results';
import {
  MAX_EXPECTED_TABLES,
  MAX_KEPT_WORDS,
  MAX_REPORT_CODE_CHARS,
  MAX_REPORT_FILES,
  MAX_REPORT_NAME,
  MAX_REPORT_STEPS,
  MAX_SAVED_REPORTS,
  MAX_SHEET_NAMES,
} from './limits';

/*
 * A saved report: Python from a reply, kept to run again on another file without a model. It holds
 * the code and what the first file looked like to it, and never a file, a row, a result, or a word
 * from a cell that the code doesn't have itself.
 *
 * From storage or a backup it is outside input: the code only ever runs in the Python sandbox, and
 * everything else is shown as text. The types come from here, so no field is kept unchecked.
 */

const label = z.string().max(300);
const count = z.number().int().min(0).max(1_000_000_000);
const pair = z.tuple([count, count]);
const day = z.number().min(-8.64e15).max(8.64e15);
const isSet = z.literal(true).optional();

const step = z.object({
  code: z.string().min(1).max(MAX_CODE_CHARS),
  /** It ended in an error, on this line, and is kept as later steps use what it did before. */
  stopped: z.object({ line: count.optional() }).optional(),
  /** Numbers written in the code that an earlier result had, so they belong to the old file. */
  oldNumbers: z.array(z.string().max(40)).max(MAX_KEPT_WORDS).optional(),
});

/** What cleaning a number needs, so code made for one may not read another. */
const writing = z.enum([
  'plain',
  /** Only a point can be its decimal mark, or only a comma. Whole numbers and 1.234 say neither. */
  'decimal-point',
  'decimal-comma',
  'grouped',
  'symbol',
  'symbol-grouped',
  'brackets',
  'text',
]);

const numbers = z.object({
  count,
  /** Both unset for a few numbers, when they could be the cells themselves. */
  sum: z.number().optional(),
  largest: z.number().optional(),
  zero: count,
  negative: count,
  writings: z.array(writing).max(8),
});

const dates = z.object({
  count,
  from: day,
  to: day,
  /** How many different days it has. */
  days: count,
  /** Known once a date can only be read one way, such as 31/10/2025. */
  order: z.enum(['day-first', 'month-first']).optional(),
});

/** What a new file's column is held against. */
const column = z.object({
  name: label,
  type: oneOf<ColumnType>({
    number: true,
    date: true,
    time: true,
    'yes-no': true,
    category: true,
    text: true,
    binary: true,
    code: true,
    list: true,
    empty: true,
  }),
  blank: count,
  /** The code used it when it ran, or names it. */
  isUsed: isSet,
  /** The code looks rows up by it, and each value was there once. */
  isKey: isSet,
  numbers: numbers.optional(),
  dates: dates.optional(),
  /** Filled cells of a number or date column that hold something else. */
  odd: count.optional(),
  /** How many different values a column of a few kinds has. */
  kinds: count.optional(),
  /** Words written in the code that it has as a whole cell, and in how many rows. */
  words: z
    .array(z.object({ text: z.string().max(80), rows: count }))
    .max(MAX_KEPT_WORDS)
    .optional(),
});

const table = z.object({
  /** Of a sheet, or of a list inside a JSON file. */
  name: label,
  /** Its place among the sheets. */
  at: count,
  /** Without totals and notes. */
  rows: count,
  /** Only its first rows were read. */
  isPart: isSet,
  /** Rows that add up others. */
  totals: count.optional(),
  /** Rows that repeat an earlier one. */
  repeats: count.optional(),
  /** Rows the code never read. */
  skipped: count.optional(),
  columns: z.array(column).max(500),
});

const file = z.object({
  /** What the code opens it by. The new file is given this name. */
  name: z
    .string()
    .min(1)
    .max(110)
    .refine((name) => safeName(name) === name.slice(-100)),
  type: oneOf<DataFileKind>({ csv: true, json: true, xlsx: true, parquet: true }),
  /** Of the first file, to notice when that one is chosen again. */
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /** Not saved as UTF-8, which the code has to say. */
  isOldText: isSet,
  /** The names of all its sheets, when there are several. */
  sheets: z.array(label).max(MAX_SHEET_NAMES).optional(),
  /** Those the code opened. Empty when the first file couldn't be read. */
  tables: z.array(table).max(MAX_EXPECTED_TABLES),
});

/** Rows that found no match or were dropped, or cells that turned blank, in one place in the code. */
export const lossSchema = z.object({
  kind: z.string().regex(/^(?:number|date|map|dropna|merge-[a-z_]{1,12})$/),
  /** The columns it was about, as far as they are headings. */
  names: z.array(label).max(5),
  /** Of the left and the right table, or of the only column there is. */
  rows: pair,
  lost: pair,
  /** Rows a merge gave back more than once. */
  more: count,
});

/** What the code did with the first files. */
const did = z.object({
  /** Columns it took because they held numbers. */
  picked: z.array(label).max(300).optional(),
  notes: z.array(lossSchema).max(100),
});

const schema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(MAX_REPORT_NAME),
  createdAt: timeSchema,
  steps: z
    .array(step)
    .min(1)
    .max(MAX_REPORT_STEPS)
    .refine((steps) => countCode(steps) <= MAX_REPORT_CODE_CHARS),
  files: z
    .array(file)
    .min(1)
    .max(MAX_REPORT_FILES)
    .refine((files) => new Set(files.map(({ name }) => name)).size === files.length),
  did,
  /** It uses random numbers or the time, so no two runs give the same. */
  changesEachTime: isSet,
  /** The chat it came from, unless that was incognito. */
  chatId: idSchema.optional().catch(undefined),
  lastRun: z
    .object({ time: timeSchema, files: z.array(label).max(MAX_REPORT_FILES) })
    .optional()
    .catch(undefined),
});

export type SavedReport = z.infer<typeof schema>;
export type ReportStep = z.infer<typeof step>;
export type ExpectedFile = z.infer<typeof file>;
export type ExpectedTable = z.infer<typeof table>;
export type ExpectedColumn = z.infer<typeof column>;
export type NumberWriting = z.infer<typeof writing>;
export type DateFacts = z.infer<typeof dates>;
export type WhatItDid = z.infer<typeof did>;

export const countCode = (steps: readonly { code: string }[]) =>
  steps.reduce((sum, { code }) => sum + code.length, 0);

export const parseSavedReport = parseWith<SavedReport>(schema);

/** What storage holds, without anything that can't be used. */
export const parseSavedList = (value: unknown): SavedReport[] => {
  const ids = new Set<string>();
  return (Array.isArray(value) ? value : [])
    .flatMap((item) => parseSavedReport(item) ?? [])
    .filter(({ id }) => !ids.has(id) && Boolean(ids.add(id)))
    .slice(0, MAX_SAVED_REPORTS);
};
