import { z } from 'zod';
import { pythonChartKinds, type PythonChart, type PythonRun } from 'utils';

import { exact } from '@/utils/backup/section';
import { getFlowDepths, getRunningTotals } from './chart-parts';

/*
 * What Python hands back, and what an imported chat claims it did, checked before the app stores
 * or draws it. The limits match the ones in prelude.py.
 */

export const MAX_CODE_CHARS = 100_000;
export const MAX_OUTPUT_CHARS = 25_000;
export const MAX_ERROR_CHARS = 5_000;
const MAX_NOTE_CHARS = 1_000;
export const MAX_CHARTS = 6;
export const MAX_CHART_SERIES = 6;
export const MAX_CHART_POINTS = 1_000;
export const MAX_CREATED_BYTES = 10 * 1024 * 1024;
export const MAX_CREATED_FILES = 20;
const MAX_EARLIER_FAILURES = 20;
const MAX_HEATMAP_COLUMNS = 30;
const MAX_OUTLIERS = 300;
const MAX_TARGETS = 3;
const MAX_COMBO_SERIES = 3;
const MAX_SIZED_DOTS = 200;
const MAX_TILE_GROUPS = 12;
const MAX_FLOW_NAMES = 30;
const MAX_FLOW_COLUMNS = 5;
const BOX_COLUMNS = 9;
/** Kinds whose drawing grows with every row. A histogram can get a few bins over the 60 asked for. */
const MAX_ROWS: Partial<Record<PythonChart['kind'], number>> = {
  barh: 50,
  histogram: 64,
  box: 30,
  heatmap: 40,
  combo: 60,
  waterfall: 40,
  treemap: 100,
  sankey: 40,
  pie: 30,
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

const partKinds: readonly PythonChart['kind'][] = ['treemap', 'sankey', 'pie'];

/** What `combo`, `waterfall` and the parts of a whole need beyond a label and numbers. */
const fitsNewerKind = ({ kind, series, rows, lines, totals, text }: PythonChart) => {
  if (kind === 'combo') {
    const from = lines?.from ?? 0;
    const count = series.length - from;
    return from > 0 && from <= MAX_COMBO_SERIES && count > 0 && count <= MAX_COMBO_SERIES;
  }
  if (kind === 'waterfall') {
    const isTotal = (at: number) => totals?.includes(at);
    const largest = Math.max(...rows.map(([, value]) => Math.abs(Number(value))));
    const soFar = getRunningTotals(rows, totals);
    return (
      totals !== undefined &&
      rows.every(
        ([, value], at) =>
          isNumber(value) &&
          (!at || !isTotal(at) || Math.abs(Number(value) - soFar[at - 1]) <= largest * 1e-9)
      ) &&
      soFar.every((value) => Math.abs(value) <= 1e300)
    );
  }
  if (!rows.every(([, value]) => Number(value) >= 0) || !rows.some(([, value]) => value)) {
    return false;
  }
  const texts = new Set(rows.map(([, , text]) => text));
  if (kind === 'treemap') return texts.size <= MAX_TILE_GROUPS;
  if (kind === 'pie') return text === undefined;
  const depths = text === undefined ? undefined : getFlowDepths(rows);
  return (
    depths !== undefined &&
    depths.size <= MAX_FLOW_NAMES &&
    Math.max(...depths.values()) < MAX_FLOW_COLUMNS
  );
};

/** What each kind needs of its rows, so drawing one never meets a shape it doesn't expect. */
const fitsKind = (chart: PythonChart) => {
  const { kind, series, rows, band, targets, outliers, lines, totals, size, text } = chart;
  const isPart = partKinds.includes(kind);
  if (series.length > (kind === 'heatmap' ? MAX_HEATMAP_COLUMNS : MAX_CHART_SERIES)) return false;
  if (rows.length > (MAX_ROWS[kind] ?? MAX_CHART_POINTS)) return false;
  if (band && (kind !== 'line' || band.of >= series.length)) return false;
  if (targets?.length && (kind === 'heatmap' || isPart || lines?.unit !== undefined)) return false;
  if (lines && kind !== 'combo') return false;
  if (totals && (kind !== 'waterfall' || totals.some((at) => at >= rows.length))) return false;
  if (size !== undefined && (kind !== 'scatter' || rows.length > MAX_SIZED_DOTS)) return false;
  if (text !== undefined && size === undefined && kind !== 'treemap' && kind !== 'sankey') {
    return false;
  }
  if ((isPart || kind === 'waterfall') && series.length !== 1) return false;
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
  const hasText = text !== undefined;
  const hasFittingRows = rows.every(([label, ...cells]) => {
    const values = hasText ? cells.slice(0, -1) : cells;
    return (
      values.length === series.length + (band ? 2 : 0) + (size === undefined ? 0 : 1) &&
      values.every((value) => typeof value !== 'string') &&
      (!hasText || typeof cells.at(-1) === 'string') &&
      (kind !== 'scatter' || typeof label !== 'string') &&
      (kind !== 'stacked100' || values.every((value) => Number(value) >= 0)) &&
      (size === undefined || Number(values.at(-1)) >= 0)
    );
  });
  const isNewer = kind === 'combo' || kind === 'waterfall' || isPart;
  return hasFittingRows && (!isNewer || fitsNewerKind(chart));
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
  lines: exact<NonNullable<PythonChart['lines']>>({
    from: z.number().int().nonnegative(),
    unit: z.string().max(20).optional(),
  }).optional(),
  totals: list(z.number().int().nonnegative(), 40).optional(),
  size: z.string().max(100).optional(),
  text: z.string().max(100).optional(),
}).refine(fitsKind);

const MAX_TITLE_CHARS = 80;

/** One plain line, or nothing: a bad title must never cost a run. */
export const cleanRunTitle = (title: string | undefined) => {
  const line = Array.from(
    title
      ?.replace(/[\s\p{Cc}]+/gu, ' ')
      // Hidden characters, but not the joiners that Persian, Hindi and emoji are written with.
      .replace(/[^\P{Cf}\u200c\u200d]/gu, '')
      .trim() ?? ''
  );
  const cut = line.slice(0, MAX_TITLE_CHARS).join('').trimEnd();
  return (line.length > MAX_TITLE_CHARS ? `${cut}...` : cut) || undefined;
};

const position = z.number().int().nonnegative();

export const pythonRunSchema = exact<PythonRun>({
  id: z.string().max(200),
  code: z.string().max(MAX_CODE_CHARS),
  title: z
    .string()
    .max(MAX_TITLE_CHARS + 3)
    .transform(cleanRunTitle)
    .optional()
    .catch(undefined),
  startedAt: z.object({ content: position, reasoning: position }).optional().catch(undefined),
  status: z.enum(['running', 'done', 'failed', 'stopped', 'unavailable']),
  output: z.string().max(MAX_OUTPUT_CHARS).optional().catch(undefined),
  note: z.string().max(MAX_NOTE_CHARS).optional().catch(undefined),
  error: z.string().max(MAX_ERROR_CHARS).optional().catch(undefined),
  charts: list(pythonChartSchema, MAX_CHARTS).optional().catch(undefined),
  files: list(z.string().min(1).max(255), MAX_CREATED_FILES).optional().catch(undefined),
});

export const pythonOutputSchema = z.object({
  output: z.string().max(MAX_OUTPUT_CHARS),
  note: z.string().max(MAX_NOTE_CHARS).nullable(),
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
  z.object({ type: z.literal('needs-font'), id: z.string(), font: z.string() }),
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

/** Ends the error of a run whose Python was closed, so nothing it or earlier runs made is left. */
export const CLEARED_NOTE = 'Variables were cleared.';

/** Python itself works, so a model can go on without the library. */
export class PythonLibraryError extends Error {}

export interface PythonResult extends Pick<PythonRun, 'output' | 'note' | 'error' | 'charts'> {
  files?: { name: string; mediaType: string; base64: string }[];
  /** How many earlier blocks ran first: all of them, or none. */
  earlier?: number;
  /** Those that failed, by their place in the request. The rest still ran. */
  earlierFailures?: { at: number; error: string }[];
}

export const MAX_MODEL_OUTPUT_CHARS = 8_000;

const shorten = (text: string) =>
  text.length <= MAX_MODEL_OUTPUT_CHARS
    ? text
    : `${text.slice(0, 6_000)}\n[... ${text.length - MAX_MODEL_OUTPUT_CHARS} characters left out ...]\n${text.slice(-2_000)}`;

export const describeResult = ({ output, note, error, charts, files }: PythonResult) =>
  [
    // Not trimmed at the start, where a table's header has its first spaces.
    output?.trim() && `Output:\n${shorten(output.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd())}`,
    error && `Error:\n${error}`,
    note && `Shown to the user as a warning: ${note}`,
    charts?.length &&
      `Shown to the user: ${charts.map(({ kind, title }) => `${kind} chart${title ? ` "${title}"` : ''}`).join(', ')}.`,
    files?.length && `Given to the user to download: ${files.map(({ name }) => name).join(', ')}.`,
  ]
    .filter(Boolean)
    .join('\n\n') || 'The code ran and printed nothing. Use print() to see values.';
