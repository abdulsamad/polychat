import { getCandidates, type FinishedRun } from './choose';
import { findOldNumbers } from './fixed';
import type { ReportToSave } from './prepare';
import { getStrings, readFileFacts, toExpectedFile } from './read-file';
import { keepWhatItDid } from './review';
import { readStop, runWatched, type RunCode, type StepResult } from './run';
import { countCode } from './schema';
import type { FileFacts } from './tables';
import {
  MAX_KEPT_WORDS,
  MAX_REPORT_CODE_CHARS,
  MAX_REPORT_FILES,
  MAX_REPORT_STEPS,
} from './limits';
import type { ReportStep, SavedReport } from './schema';
import { getPickCode, parsePicked } from './watch';
import { foldName } from './words';

/*
 * A report is only saved once it has run by itself, in a new Python, on the files of the chat, and
 * printed what the reply did. That settles what no reading of the code can: whether its steps stand
 * alone, and which files, sheets and columns they really use.
 */

export type ProvenReport = Pick<SavedReport, 'steps' | 'files' | 'did' | 'changesEachTime'>;

/** Why a report can't be saved, in words for a person. */
export class CannotSaveError extends Error {
  /** What Python said, if that is why. */
  details?: string;
  constructor(message: string, details?: string) {
    super(message);
    this.details = details;
  }
}

const CHANGES_EACH_TIME =
  /\brandom\b|\.sample\(|\bshuffle\(|\buuid|\bsecrets\b|\.(?:now|today|utcnow|time|perf_counter|monotonic)\(/;

/** Its words in one order, since a set prints in another each time. */
const toWords = (text = '') =>
  text
    .replace(/\b(?:run-\d+\.py|step \d+)\b|\b0x[0-9a-f]+\b/g, '')
    .split(/[\s,[\](){}]+/)
    .sort()
    .join(' ')
    .trim();
const describeCharts = ({ charts = [] }: Pick<StepResult, 'charts'>) =>
  JSON.stringify(charts.map(({ kind, series, rows }) => [kind, series, rows]));

/** Whether a step gave what the reply shows. Blocks run on the way to another show nothing. */
export const isSameResult = (before: FinishedRun, now: StepResult) =>
  (!before.output && !before.charts) ||
  (toWords(before.output) === toWords(now.output) &&
    describeCharts(before) === describeCharts(now));

const findUsed = (
  codes: readonly string[],
  facts: readonly FileFacts[],
  used: readonly string[]
) => {
  const names = [...new Set([...used, ...getStrings(codes)])];
  const exact = new Set(names);
  // Code that tidies its headings first uses "total" for "Total ".
  const folded = new Set(names.map(foldName).filter(Boolean));
  const isUsed = (name: string) => exact.has(name) || folded.has(foldName(name));
  const isAny = facts.some(({ tables }) =>
    tables.some(({ columns }) => columns.some(({ name }) => isUsed(name)))
  );
  // Code that takes its columns by place names none, so any of them may be used.
  return (name: string) => !isAny || isUsed(name);
};

/** What the first results showed before each step, for numbers that were copied into its code. */
const findCopiedNumbers = (runs: readonly FinishedRun[], code: string) => {
  const at = runs.findIndex((run) => run.code === code);
  const shown = runs
    .slice(0, at)
    .map(({ output = '', error = '', charts = [] }) =>
      [output, error, JSON.stringify(charts)].join('\n')
    )
    .join('\n');
  return findOldNumbers(code, shown).slice(0, MAX_KEPT_WORDS);
};

/** Runs what is to be saved once. Throws a `CannotSaveError` when it isn't fit to be. */
export const proveReport = async (
  { runs, files }: ReportToSave,
  run: RunCode,
  signal?: AbortSignal
): Promise<ProvenReport> => {
  const candidates = getCandidates(runs);
  let kept = candidates;
  let before = 0;
  if (candidates.some(({ status }) => status !== 'done')) {
    const { output } = await run(
      getPickCode(candidates.map(({ code, status }) => ({ code, hasFailed: status !== 'done' }))),
      0
    );
    before = 1;
    const places = parsePicked(output);
    if (places) kept = candidates.filter((_, at) => places.includes(at));
  }
  if (kept.length > MAX_REPORT_STEPS)
    throw new CannotSaveError(
      `This took ${kept.length} steps, and up to ${MAX_REPORT_STEPS} can be saved.`
    );
  if (countCode(kept) > MAX_REPORT_CODE_CHARS) throw new CannotSaveError('Its code is too long.');

  const steps = kept.map(({ code, status, error = '' }): ReportStep => {
    const oldNumbers = findCopiedNumbers(runs, code);
    return {
      code,
      ...(status !== 'done' && { stopped: readStop(error) }),
      ...(oldNumbers.length && { oldNumbers }),
    };
  });
  const codes = steps.map(({ code }) => code);
  const { outcome, watched } = await runWatched(steps, run, before);
  if (outcome.status === 'failed')
    throw new CannotSaveError(
      'Run again by itself on the same file, its code stopped with an error.',
      outcome.error
    );
  const isSame = outcome.results.every((result, at) => isSameResult(kept[at], result));
  if (!isSame && !codes.some((code) => CHANGES_EACH_TIME.test(code)))
    throw new CannotSaveError(
      "Run again on the same file, it gave other results than the reply shows, so its numbers can't be trusted on a new one."
    );

  if (!watched) throw new CannotSaveError("Which files its code opens couldn't be checked.");
  const used = files.filter(({ name }) => watched.opened.includes(name));
  if (!used.length) throw new CannotSaveError('Its code opens none of your files.');
  if (used.length > MAX_REPORT_FILES)
    throw new CannotSaveError(
      `This uses ${used.length} files, and up to ${MAX_REPORT_FILES} can be saved.`
    );
  const getSources = (name: string) => watched.sources.filter(({ file }) => file === name);
  const facts: FileFacts[] = [];
  for (const file of used)
    facts.push(
      await readFileFacts(file, codes, {
        opened: getSources(file.name).map(({ sheet }) => sheet),
        signal,
      })
    );
  const isUsed = findUsed(codes, facts, watched.used);
  const tables = facts.flatMap((item) => item.tables);
  // A table with each value once, and another with some of them more often.
  const isLookedUp = (name: string) =>
    watched.notes.some(({ kind, names }) => kind.startsWith('merge') && names.includes(name)) &&
    tables.some(({ columns }) => columns.some((item) => item.name === name && !item.isUnique));
  return {
    steps,
    files: facts.map((item, at) =>
      toExpectedFile(used[at].name, item, isUsed, getSources(used[at].name), isLookedUp)
    ),
    did: keepWhatItDid(watched, codes, tables),
    ...(!isSame && { changesEachTime: true }),
  };
};
