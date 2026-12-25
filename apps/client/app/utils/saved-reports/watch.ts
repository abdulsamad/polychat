import { z } from 'zod';

import { findPythonLibraries } from '@/utils/python/libraries';
import { lossSchema } from './schema';
import pickSource from './pick-steps.py?raw';
import sheetsSource from './watch-sheets.py?raw';
import watchSource from './watch.py?raw';

/*
 * What a report's code really did with its files, told by Python instead of guessed from the code.
 * It goes in as a run of its own before the first step, and is read after the last.
 */

const names = z.array(z.string().max(300)).max(300);
const count = z.number().int().min(0);

const watchedSchema = z.object({
  opened: names,
  used: names,
  /** Columns the code took because they hold numbers. */
  picked: names.nullable(),
  notes: z.array(lossSchema).max(100),
  sources: z
    .array(
      z.object({
        file: z.string().max(300),
        sheet: z.string().max(300),
        /** How many rows pandas read. */
        rows: count.optional(),
        /** The last row openpyxl was asked for, or 0 for all. */
        last: count.optional(),
      })
    )
    .max(200),
});

export type Watched = z.infer<typeof watchedSchema>;

/** Runs app code in names of its own, so the report's code finds nothing of it. */
const wrap = (body: readonly string[]) =>
  ['def _app():', ...body.map((line) => `    ${line}`), '_app()', 'del _app'].join('\n');

/** JSON is a Python string too. */
const quote = (text: string) => JSON.stringify(text);

export const getWatchCode = (codes: readonly string[]) => {
  const opensBooks = codes.some((code) => findPythonLibraries(code).includes('openpyxl'));
  return wrap([
    'import os, pandas',
    // As if it were part of pandas, or a warning would name this in place of the report's line.
    'path = os.path.join(os.path.dirname(pandas.__file__), "report_watch.py")',
    'names = {"__name__": "report_watch"}',
    ...[watchSource, ...(opensBooks ? [sheetsSource] : [])].map(
      (source) => `exec(compile(${quote(source)}, path, "exec"), names)`
    ),
  ]);
};

export const READ_WATCH = 'print(__import__("sys").modules["_report_watch"].read())';

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The code could have printed this itself, so it is checked like anything from Python. */
export const parseWatched = (output = ''): Watched | undefined =>
  watchedSchema.safeParse(parseJson(output)).data;

export const getPickCode = (runs: readonly { code: string; hasFailed: boolean }[]) =>
  wrap([
    'import json',
    `runs = json.loads(${quote(JSON.stringify(runs.map(({ code, hasFailed }) => [code, hasFailed])))})`,
    `exec(${quote(pickSource)}, {"show_chart": show_chart, "RUNS": runs})`,
  ]);

/** The places of the runs to keep. Undefined when it couldn't be worked out. */
export const parsePicked = (output = '') =>
  z.array(z.number().int().min(0)).min(1).safeParse(parseJson(output)).data;
