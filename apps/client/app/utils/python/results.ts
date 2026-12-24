import { z } from 'zod';
import { pythonChartKinds, type PythonChart, type PythonRun } from 'utils';

import { exact } from '@/utils/backup/section';

/*
 * What Python hands back, and what an imported chat claims it did, checked before the app stores
 * or draws it. The limits match the ones in prelude.py.
 */

export const MAX_CODE_CHARS = 100_000;
export const MAX_OUTPUT_CHARS = 25_000;
export const MAX_ERROR_CHARS = 5_000;
export const MAX_CHARTS = 6;
export const MAX_CHART_SERIES = 6;
export const MAX_CHART_POINTS = 1_000;
export const MAX_CREATED_BYTES = 10 * 1024 * 1024;
export const MAX_CREATED_FILES = 20;
const MAX_EARLIER_FAILURES = 20;
const MAX_HEATMAP_COLUMNS = 30;
const MAX_OUTLIERS = 300;
const MAX_TARGETS = 3;
const BOX_COLUMNS = 9;
/** Kinds whose drawing grows with every row. A histogram can get a few bins over the 60 asked for. */
const MAX_ROWS: Partial<Record<PythonChart['kind'], number>> = {
  barh: 50,
  histogram: 64,
  box: 30,
  heatmap: 40,
};

/** A list whose length is checked before its items, so a huge one costs nothing to refuse. */
const list = <T extends z.ZodType>(item: T, max: number, min = 0) =>
  z
    .custom<unknown[]>(
      (value) => Array.isArray(value) && value.length <= max && value.length >= min,
      { abort: true }
    )
    .pipe(z.array(item));

/** Numbers at the edges of what a float holds can freeze the chart library's axes. */
const chartNumber = z
  .number()
  .min(-1e300)
  .max(1e300)
  .transform((value) => (Math.abs(value) < 1e-300 ? 0 : value));
const point = z.union([chartNumber, z.string().max(200), z.null()]);

const isNumber = (value: unknown) => typeof value === 'number';
const isRising = (values: unknown[]) =>
  values.every((value, at) => isNumber(value) && (!at || Number(values[at - 1]) <= Number(value)));

/** What each kind needs of its rows, so drawing one never meets a shape it doesn't expect. */
const fitsKind = ({ kind, series, rows, band, targets, outliers }: PythonChart) => {
  if (series.length > (kind === 'heatmap' ? MAX_HEATMAP_COLUMNS : MAX_CHART_SERIES)) return false;
  if (rows.length > (MAX_ROWS[kind] ?? MAX_CHART_POINTS)) return false;
  if (band && (kind !== 'line' || band.of >= series.length)) return false;
  if (targets?.length && kind === 'heatmap') return false;
  if (outliers?.some(([row]) => kind !== 'box' || row >= rows.length)) return false;
  if (kind === 'histogram') {
    return rows.every(
      ([from, to, ...counts], at) =>
        isNumber(from) &&
        isNumber(to) &&
        Number(from) < Number(to) &&
        (!at || rows[at - 1][1] === from) &&
        counts.length === series.length &&
        counts.every((count) => isNumber(count) && Number(count) >= 0)
    );
  }
  if (kind === 'box') {
    return (
      series.length === 1 &&
      rows.every((row) => row.length === BOX_COLUMNS && isNumber(row[1]) && isRising(row.slice(2)))
    );
  }
  return rows.every(
    ([label, ...values]) =>
      values.length === series.length + (band ? 2 : 0) &&
      values.every((value) => typeof value !== 'string') &&
      (kind !== 'scatter' || typeof label !== 'string') &&
      (kind !== 'stacked100' || values.every((value) => Number(value) >= 0))
  );
};

// `exact` fails the typecheck when a chart or a run gains a field that isn't read here, which an
// import or a backup would otherwise drop.
export const pythonChartSchema = exact<PythonChart>({
  kind: z.enum(pythonChartKinds),
  title: z.string().max(200),
  x: z.string().max(100),
  series: list(z.string().max(100), MAX_HEATMAP_COLUMNS, 1),
  rows: list(list(point, MAX_HEATMAP_COLUMNS + 1), MAX_CHART_POINTS, 1),
  xTitle: z.string().max(100).optional(),
  yTitle: z.string().max(100).optional(),
  unit: z.string().max(20).optional(),
  targets: list(
    exact<NonNullable<PythonChart['targets']>[number]>({
      label: z.string().max(60),
      value: chartNumber,
    }),
    MAX_TARGETS
  ).optional(),
  band: exact<NonNullable<PythonChart['band']>>({
    of: z.number().int().nonnegative(),
    low: z.string().max(100),
    high: z.string().max(100),
  }).optional(),
  outliers: list(z.tuple([z.number().int().nonnegative(), chartNumber]), MAX_OUTLIERS).optional(),
}).refine(fitsKind);

export const pythonRunSchema = exact<PythonRun>({
  id: z.string().max(200),
  code: z.string().max(MAX_CODE_CHARS),
  status: z.enum(['running', 'done', 'failed', 'stopped', 'unavailable']),
  output: z.string().max(MAX_OUTPUT_CHARS).optional().catch(undefined),
  error: z.string().max(MAX_ERROR_CHARS).optional().catch(undefined),
  charts: list(pythonChartSchema, MAX_CHARTS).optional().catch(undefined),
});

export const pythonOutputSchema = z.object({
  output: z.string().max(MAX_OUTPUT_CHARS),
  error: z.string().max(MAX_ERROR_CHARS).nullable(),
  charts: list(pythonChartSchema, MAX_CHARTS),
  earlier: z.number().int().nonnegative(),
  earlierFailures: list(
    z.object({ at: z.number().int().nonnegative(), error: z.string().max(MAX_ERROR_CHARS) }),
    MAX_EARLIER_FAILURES
  ),
});

export const sandboxMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('running'), id: z.string() }),
  z.object({ type: z.literal('needs-earlier'), id: z.string() }),
  z.object({ type: z.literal('failed'), step: z.string(), message: z.string() }),
  z.object({ type: z.literal('misbehaved') }),
  z.object({
    type: z.literal('result'),
    id: z.string(),
    json: z.string(),
    files: list(
      z.object({ name: z.string().min(1).max(255), bytes: z.instanceof(ArrayBuffer) }),
      MAX_CREATED_FILES
    ),
  }),
]);

/** Python itself works, so a model can go on without the library. */
export class PythonLibraryError extends Error {}

export interface PythonResult extends Pick<PythonRun, 'output' | 'error' | 'charts'> {
  files?: { name: string; mediaType: string; base64: string }[];
  /** How many earlier blocks ran first: all of them, or none. */
  earlier?: number;
  /** Those that failed, by their place in the request. The rest still ran. */
  earlierFailures?: { at: number; error: string }[];
}

const MAX_MODEL_OUTPUT_CHARS = 8_000;

const shorten = (text: string) =>
  text.length <= MAX_MODEL_OUTPUT_CHARS
    ? text
    : `${text.slice(0, 6_000)}\n[... ${text.length - MAX_MODEL_OUTPUT_CHARS} characters left out ...]\n${text.slice(-2_000)}`;

export const describeResult = ({ output, error, charts, files }: PythonResult) =>
  [
    // Not trimmed at the start, where a table's header has its first spaces.
    output?.trim() && `Output:\n${shorten(output.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd())}`,
    error && `Error:\n${error}`,
    charts?.length &&
      `Shown to the user: ${charts.map(({ kind, title }) => `${kind} chart${title ? ` "${title}"` : ''}`).join(', ')}.`,
    files?.length && `Given to the user to download: ${files.map(({ name }) => name).join(', ')}.`,
  ]
    .filter(Boolean)
    .join('\n\n') || 'The code ran and printed nothing. Use print() to see values.';
