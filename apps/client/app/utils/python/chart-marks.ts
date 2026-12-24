import type { PythonChart } from 'utils';

import { createChartFormat, createUnitFormat, isNumber, sum } from './chart-format';

/*
 * What a Python chart draws: how far its axis goes, what its legend and notes say, where its labels
 * go and how a heatmap colors its numbers.
 */

export const plotColor = (at: number) => `var(--plot-${at + 1})`;
/** For text on that color. White reads best on the first and last in the light theme only. */
export const plotInk = (at: number) =>
  at === 0 || at === 5 ? 'var(--plot-ink-strong)' : 'var(--plot-ink)';

export interface LegendEntry {
  label: string;
  color: string;
  mark: 'block' | 'line' | 'dashed' | 'range';
}

/**
 * The line that carries on from another with a range around it, which only a forecast does: where it
 * has values the others have none, but for the one it starts from.
 */
export const getForecast = ({ rows, series, band }: PythonChart) => {
  if (!band || series.length < 2) return undefined;
  const isKnown = (row: PythonChart['rows'][number]) =>
    series.some((_, at) => at !== band.of && row[at + 1] !== null);
  const forecast = rows.filter((row) => row[band.of + 1] !== null);
  const start = rows.indexOf(forecast[0]);
  return forecast.length > 1 &&
    !forecast.slice(1).some(isKnown) &&
    rows.slice(0, start).some(isKnown)
    ? band.of
    : undefined;
};

export const getLegend = (chart: PythonChart): LegendEntry[] => {
  const { kind, series, band } = chart;
  if (kind === 'heatmap' || (series.length < 2 && !band)) return [];
  const forecast = getForecast(chart);
  const mark = kind === 'line' || kind === 'area' ? 'line' : 'block';
  const entries: LegendEntry[] = series.map((label, at) => ({
    label,
    color: plotColor(at),
    mark: at === forecast ? 'dashed' : mark,
  }));
  if (band) {
    const label = `Range: ${band.low} to ${band.high}`;
    entries.splice(band.of + 1, 0, { label, color: plotColor(band.of), mark: 'range' });
  }
  return entries;
};

const getMeasured = ({ kind, rows }: PythonChart) => {
  switch (kind) {
    case 'stacked':
      return rows.flatMap(([, ...values]) => [
        sum(values.filter((value) => Number(value) > 0)),
        sum(values.filter((value) => Number(value) < 0)),
      ]);
    case 'histogram':
      return rows.flatMap(([, , ...counts]) => counts).filter(isNumber);
    case 'box':
      return rows.flatMap((row) => [row[2], row[8]]).filter(isNumber);
    default:
      return rows.flatMap(([, ...values]) => values).filter(isNumber);
  }
};

/** What the axis of values must reach. Bars and areas start from 0, or their size would mislead. */
export const getValueExtent = (chart: PythonChart): [min: number, max: number] => {
  const { kind, targets = [] } = chart;
  if (kind === 'stacked100') return [0, 100];
  const measured = getMeasured(chart);
  // A histogram's targets are on its other axis.
  const values = kind === 'histogram' ? measured : [...measured, ...targets.map((at) => at.value)];
  if (!values.length) return [0, 1];
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  // Points are read against each other, so theirs is left out sooner.
  const share = kind === 'scatter' ? 0.6 : 0.25;
  const size = Math.max(Math.abs(min), Math.abs(max));
  const isFarFromZero = min * max > 0 && max - min < size * share;
  // One number repeated can differ in its last digits, from sums that should be the same.
  const isConstant = max - min <= size * 1e-12;
  const canStartAnywhere = kind === 'line' || kind === 'scatter' || kind === 'box';
  if (canStartAnywhere && isFarFromZero && !isConstant) return [min, max];
  return min === 0 && max === 0 ? [0, 1] : [Math.min(0, min), Math.max(0, max)];
};

/**
 * Round numbers that cover the extent, about five of them and at most `most`, chosen to leave
 * little of the axis empty.
 */
export const getTicks = (
  [min, max]: [min: number, max: number],
  { isWhole = false, most = 9 }: { isWhole?: boolean; most?: number } = {}
) => {
  const span = max - min;
  if (!(span > Math.max(Math.abs(min), Math.abs(max), 1e-290) * 1e-12)) return [min];
  const largest = Math.floor(Math.log10(span)) + 1;
  let best: { cost: number; step: number; first: number; last: number } | undefined;
  for (let power = largest; power >= largest - 2; power -= 1) {
    for (const digit of [5, 2.5, 2, 1]) {
      const step = digit * 10 ** power;
      if (isWhole && !Number.isInteger(step)) continue;
      const first = Math.floor(min / step + 1e-9);
      const last = Math.ceil(max / step - 1e-9);
      const count = last - first;
      const cost = 1 - span / step / count + 0.03 * Math.abs(count - 4.5);
      const isBetter = !best || (count < most && cost < best.cost - 1e-9);
      if (isBetter && Number.isFinite(count) && count > 0) best = { cost, step, first, last };
    }
  }
  if (!best) return [min];
  const { step, first, last } = best;
  const digits = Math.min(100, Math.max(0, 1 - Math.floor(Math.log10(step))));
  return Array.from({ length: last - first + 1 }, (_, at) =>
    step < 1 && digits < 100 ? Number(((first + at) * step).toFixed(digits)) : (first + at) * step
  );
};

/** The axis of values, in at most `most` steps. Whole numbers, such as counts, get whole ones. */
export const getValueTicks = (chart: PythonChart, most?: number) =>
  chart.kind === 'stacked100'
    ? most && most < 5
      ? [0, 50, 100]
      : [0, 25, 50, 75, 100]
    : getTicks(getValueExtent(chart), {
        isWhole: getMeasured(chart).every(Number.isInteger),
        most,
      });

/**
 * Which of a histogram's evenly spaced edges to name: round ones if enough of them are, and at
 * least `every` bins apart.
 */
export const getShownEdges = (edges: number[], every: number) => {
  const width = (edges[edges.length - 1] - edges[0]) / (edges.length - 1);
  const isMultiple = (value: number, of: number) => {
    const times = value / of;
    return Math.abs(times - Math.round(times)) < 1e-6;
  };
  const all = edges.map((_, at) => at);
  if (every > 1 && Number.isFinite(width) && width > 0) {
    for (let power = Math.floor(Math.log10(width)); power < 300; power += 1) {
      const steps = [1, 2, 2.5, 3, 4, 5, 6].map((digit) => digit * 10 ** power);
      if (steps[0] > width * edges.length) break;
      for (const step of steps) {
        if (step < width * (every - 1e-6) || !isMultiple(step, width)) continue;
        const shown = all.filter((at) => isMultiple(edges[at], step));
        if (shown.length >= Math.max(3, all.length / every / 2.5)) return shown;
      }
    }
  }
  return all.filter((at) => at % every === 0);
};

/**
 * Someone expects zero where numbers are amounts. Temperature and pH have no natural one, and an
 * axis that ends below zero can't be taken for one that starts there.
 */
const getScaleNote = ({ kind, unit = '', yTitle = '', series }: PythonChart, ticks: number[]) => {
  const isAmount =
    !/^(°|[Dd]egrees?\b|[CF]$)/.test(unit) &&
    !/\b(temp|temperatures?|ph)\b/i.test([yTitle, ...series].join(' ').replace(/_/g, ' '));
  if ((kind !== 'line' && kind !== 'scatter' && kind !== 'box') || !isAmount) return;
  if (ticks[0] <= 0) return;
  const units = createUnitFormat(unit);
  const write = units.ticks(ticks);
  return `The scale starts at ${write(ticks[0])}, not ${write(0)}.`;
};

/** A histogram's bins don't reach every target. The axis of any other chart does. */
export const isTargetInside = ({ kind, rows }: PythonChart, value: number) =>
  kind !== 'histogram' ||
  (value >= Number(rows[0][0]) && value <= Number(rows[rows.length - 1][1]));

/** What a chart doesn't say by itself, for under it and in its image. */
export const getNotes = (
  chart: PythonChart,
  {
    ticks = getValueTicks(chart),
    hidesNames = false,
  }: { ticks?: number[]; hidesNames?: boolean } = {}
) => {
  const { kind, rows, outliers, targets = [] } = chart;
  const hasGaps = rows.some((row) => row.includes(null, 1));
  const hasNegative = rows.some((row) => row.slice(1).some((value) => Number(value) < 0));
  const writeTarget = createChartFormat(chart).target;
  return [
    kind === 'box' &&
      `Each box holds the middle half of the values. The thick line is the median.${
        outliers?.length ? ' Dots are unusually high or low values.' : ''
      }`,
    kind === 'heatmap' &&
      hasNegative &&
      getHeatScale(chart).isCorrelation &&
      '1 means two things rise together, -1 means one falls as the other rises, and 0 means no clear link.',
    kind === 'stacked' && hasGaps && !hasNegative && 'Bars with a missing value have no total.',
    kind === 'stacked100' && hasGaps && 'Bars with a missing value show shares of the rest.',
    getScaleNote(chart, ticks),
    ...targets
      .filter(({ value }) => !isTargetInside(chart, value))
      .map(({ label, value }) => `${label}: ${writeTarget(value)} is beyond this chart.`),
    hidesNames && 'Not every name fits here. Show data lists them all.',
  ].filter((note) => typeof note === 'string');
};

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const doTouch = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const LABEL_HEIGHT = 13;

/** Where the names of level target lines go: over or under their line, clear of each other. */
export const placeTargetLabels = (lines: { y: number; width: number }[], plot: Box) => {
  const placed: Box[] = [];
  const isClear = (box: Box) =>
    box.y >= plot.y - LABEL_HEIGHT &&
    box.y + box.height <= plot.y + plot.height &&
    !placed.some((other) => doTouch(box, other)) &&
    !lines.some(({ y }) => y > box.y - 1 && y < box.y + box.height + 1);
  return lines.map(({ y, width }) => {
    const room = Math.max(0, plot.width - width - 4);
    const places = [1, 0, 0.5].flatMap((place) =>
      [y - LABEL_HEIGHT - 3, y + 4].map((top) => ({
        x: plot.x + 4 + room * place,
        y: top,
        width,
        height: LABEL_HEIGHT,
      }))
    );
    placed.push(places.find(isClear) ?? places[0]);
    return placed[placed.length - 1];
  });
};

/** Beside what it is about if there is room, or over or under it, and always within the bounds. */
export const placeTip = (
  about: Box,
  tip: Pick<Box, 'width' | 'height'>,
  bounds: Box,
  isBeside: boolean
) => {
  const gap = 8;
  const clamp = (value: number, least: number, most: number) =>
    Math.max(least, Math.min(most, value));
  const [right, bottom] = [bounds.x + bounds.width, bounds.y + bounds.height];
  const [after, before] = [about.x + about.width + gap, about.x - gap - tip.width];
  const [under, over] = [about.y + about.height + gap, about.y - gap - tip.height];
  const left = (x: number) => clamp(x, bounds.x, right - tip.width);
  const top = (y: number) => clamp(y, bounds.y, bottom - tip.height);
  if (isBeside) {
    const isAfter =
      after + tip.width <= right || (before < bounds.x && right - after >= about.x - bounds.x);
    const middle = about.y + about.height / 2 - tip.height / 2;
    return { left: left(isAfter ? after : before), top: top(Math.max(about.y, middle)) };
  }
  const isOver =
    over >= bounds.y || (under + tip.height > bottom && about.y - bounds.y >= bottom - under);
  return {
    left: left(about.x + about.width / 2 - tip.width / 2),
    top: top(isOver ? over : under),
  };
};

/** Two hues around 0 when the numbers have both signs, else one that deepens. */
export const getHeatScale = ({ series, rows }: Pick<PythonChart, 'series' | 'rows'>) => {
  const values = rows.flatMap(([, ...cells]) => cells).filter(isNumber);
  const lowest = values.reduce((a, b) => Math.min(a, b), Infinity);
  const highest = values.reduce((a, b) => Math.max(a, b), -Infinity);
  const diagonal = rows.map((row, at) => row[at + 1]);
  const isCorrelation =
    rows.length === series.length &&
    rows.every(([label], at) => `${label}`.slice(0, 100) === series[at]) &&
    rows.every((row, at) =>
      row
        .slice(1)
        .every((value, other) => Math.abs(Number(value) - Number(rows[other][at + 1])) < 1e-6)
    ) &&
    lowest >= -1.000001 &&
    highest <= 1.000001 &&
    diagonal.some(isNumber) &&
    diagonal.every((value) => value === null || Math.abs(Number(value) - 1) < 1e-6);
  const isDiverging = isCorrelation || (lowest < 0 && highest > 0);
  const reach = isCorrelation ? 1 : Math.max(Math.abs(lowest), Math.abs(highest));
  const [min, max] = !values.length ? [0, 1] : isDiverging ? [-reach, reach] : [lowest, highest];
  return {
    isCorrelation,
    isDiverging,
    min,
    max,
    hasGaps: values.length < rows.length * series.length,
    /** From 0 to 1, or from -1 when diverging. One number alone sits in the middle. */
    at: (value: number) => {
      if (isDiverging) return Math.max(-1, Math.min(1, value / reach));
      // Halved first, since a range can be wider than the largest number there is.
      return max === min ? 0.5 : (value / 2 - min / 2) / (max / 2 - min / 2);
    },
  };
};

/** A cell's color, and the ink that reads on it, which the theme decides. */
export const getHeatColor = (position: number) => {
  const strength = Math.round(Math.abs(position) * 100);
  const end = position < 0 ? '--heat-below' : '--heat-above';
  return {
    fill: `color-mix(in oklab, var(${end}) ${strength}%, var(--heat-zero))`,
    ink: `color-mix(in srgb, var(--heat-ink-strong) clamp(0%, (${strength} - var(--heat-ink-swap)) * 100%, 100%), var(--heat-ink))`,
  };
};
