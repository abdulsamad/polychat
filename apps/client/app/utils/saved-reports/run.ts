import { CLEARED_NOTE, describeResult, type PythonResult } from '@/utils/python/results';
import { getChartTable } from '@/utils/python/chart-format';
import type { ReportStep } from './schema';
import { getWatchCode, parseWatched, READ_WATCH, type Watched } from './watch';

export interface StepResult extends PythonResult {
  /** It stopped with the same error as the first time, so the steps went on as they did then. */
  stoppedAsBefore?: boolean;
  /** It stopped the first time and didn't now, so what later steps count may differ. */
  wentFurther?: boolean;
}

export type ReportOutcome =
  | { status: 'done'; results: StepResult[] }
  /** `results` are of the steps before `failedAt`, never a whole result. */
  | {
      status: 'failed';
      results: StepResult[];
      failedAt: number;
      error: string;
      explanation: string;
    };

/** Python counts what it runs, and some of that was the app's own. */
const nameSteps = (text: string, before: number) =>
  text.replace(/\brun-(\d+)\.py\b/g, (_, at) => `step ${Math.max(1, Number(at) - before)}`);

/** On which of its lines a step stopped. The error's words are left alone: a cell can be in them. */
export const readStop = (error: string): NonNullable<ReportStep['stopped']> => {
  const line = Array.from(error.matchAll(/File "run-\d+\.py", line (\d+)/g)).at(-1)?.[1];
  return line ? { line: Number(line) } : {};
};

/** What an error means, for someone who doesn't write code. */
export const explainError = (error: string) => {
  const last = error.trimEnd().split('\n').at(-1) ?? '';
  const [, kind = '', text = ''] = /^([\w.]+)(?::\s*(.*))?$/.exec(last) ?? [];
  const named = /^(['"])(.*)\1$/.exec(text)?.[2];
  if (error.trimEnd().endsWith(CLEARED_NOTE)) {
    return error.trimEnd().slice(0, -CLEARED_NOTE.length).trim().split('\n').at(-1)!;
  }
  // Written for whoever wrote the code, so only what is wrong is kept of it.
  const chart = /^show_chart: ([^]*?)(?:\. [A-Z][^]*)?$/.exec(text)?.[1];
  if (chart)
    return `A chart couldn't be drawn, because ${chart}.${/infinite/.test(chart) ? ' That often comes from dividing by zero.' : ''}`;
  if (kind === 'KeyError' || /not in index|not found in axis|Usecols do not match/.test(text)) {
    return named
      ? `The code looked for "${named}" and didn't find it. A column may be missing or have another name.`
      : "The code looked for a column that isn't there. It may be missing or have another name.";
  }
  if (kind === 'FileNotFoundError') return "The code opens a file that isn't here.";
  if (/^Worksheet named/.test(text)) return "The code looked for a sheet that isn't in this file.";
  if (kind === 'ModuleNotFoundError') return 'The code needs a library that is not available here.';
  if (
    /could not convert|unconverted data|doesn't match format|Unable to parse|Unknown datetime|invalid literal/.test(
      text
    )
  )
    return "A value in the file isn't written the way the code expects, such as text where a number or a date should be.";
  if (
    kind === 'TypeError' &&
    /\bstr\b|'?object'?|sequence|unsupported operand|not supported between|concatenate|dtype/.test(
      text
    )
  )
    return 'The code tried to calculate with text. A column that should hold numbers or dates may have words in it.';
  if (kind === 'IndexError' || kind === 'AttributeError')
    return "The code expected something this file doesn't have, such as more rows or columns.";
  if (kind === 'ZeroDivisionError')
    return 'The code divided by zero, so a total or count it needs is empty.';
  if (kind === 'MemoryError') return 'The file needs more memory than this browser gives.';
  return "Something in this file isn't what the code was written for.";
};

export type RunCode = (code: string, at: number) => Promise<PythonResult>;

/**
 * Runs the steps in order and ends at the first one that stops where it didn't before: what comes
 * after would count on something that was never made. `before` is how much this Python already ran.
 */
export const runSteps = async (
  steps: readonly ReportStep[],
  run: RunCode,
  before = 0
): Promise<ReportOutcome> => {
  const results: StepResult[] = [];
  for (const [at, { code, stopped }] of steps.entries()) {
    const raw = await run(code, at);
    const result = {
      ...raw,
      ...(raw.output && { output: nameSteps(raw.output, before) }),
      ...(raw.error && { error: nameSteps(raw.error, before) }),
    };
    const { error } = raw;
    if (!error) {
      results.push({ ...result, ...(stopped && { wentFurther: true }) });
      continue;
    }
    const isAsBefore =
      stopped && !error.trimEnd().endsWith(CLEARED_NOTE) && readStop(error).line === stopped.line;
    if (!isAsBefore) {
      return {
        status: 'failed',
        results,
        failedAt: at,
        error: result.error!,
        explanation: explainError(error),
      };
    }
    results.push({ ...result, stoppedAsBefore: true });
  }
  return { status: 'done', results };
};

/** The same, and what the code did with its files on the way, when that could be watched. */
export const runWatched = async (
  steps: readonly ReportStep[],
  run: RunCode,
  before = 0
): Promise<{ outcome: ReportOutcome; watched?: Watched }> => {
  // Its result is nothing to go by: the report runs without it when it doesn't work.
  await run(getWatchCode(steps.map(({ code }) => code)), 0);
  const outcome = await runSteps(steps, run, before + 1);
  if (outcome.status === 'failed') return { outcome };
  const { output } = await run(READ_WATCH, steps.length - 1);
  return { outcome, watched: parseWatched(output) };
};

/** Text to paste into a sheet or a message: what was printed, and the numbers behind each chart. */
export const copyableResults = ({ results }: Pick<ReportOutcome, 'results'>) =>
  results
    .flatMap(({ output, charts = [] }) => [
      output?.trim() ? output.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd() : '',
      ...charts.map((chart) => {
        const { rawHead, rows } = getChartTable(chart);
        const lines = [rawHead, ...rows].map((row) =>
          row.map((value) => String(value ?? '').replace(/\s+/g, ' ')).join('\t')
        );
        return [chart.title, ...lines].filter(Boolean).join('\n');
      }),
    ])
    .filter(Boolean)
    .join('\n\n');

/** A question about results grows with each step, and a message has a limit. */
const MAX_ASKED_CHARS = 16_000;

export const askAboutResults = (
  { name, files }: { name: string; files: readonly string[] },
  outcome: ReportOutcome,
  steps: readonly ReportStep[]
) => {
  const from = `"${name}" on ${files.join(', ')}`;
  if (outcome.status === 'failed') {
    const { failedAt, error } = outcome;
    return [
      `I ran my saved report ${from}, and step ${failedAt + 1} of ${steps.length} of its code stopped with an error. What is wrong, and how can I fix it?`,
      `Error:\n${error.slice(-3000)}`,
      `Step ${failedAt + 1}:\n\`\`\`python\n${steps[failedAt].code.slice(0, MAX_ASKED_CHARS)}\n\`\`\``,
    ].join('\n\n');
  }
  const room = Math.floor(MAX_ASKED_CHARS / outcome.results.length);
  const parts = outcome.results.map((result) => {
    const text = describeResult(result);
    return text.length > room ? `${text.slice(0, room)}\n[cut here]` : text;
  });
  return [`I ran my saved report ${from}. Here are the new results:`, ...parts].join('\n\n');
};
