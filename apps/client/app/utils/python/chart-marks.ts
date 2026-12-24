import type { PythonChart } from 'utils';

import {
  createChartFormat,
  createNameFormats,
  createUnitFormat,
  getStepType,
  isNumber,
  nameWithUnit,
  stepNames,
  sum,
  type StepType,
} from './chart-format';
import { getFlowNodes, getRunningTotals, getSlices, getTileGroups, isLess } from './chart-parts';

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
  mark: 'block' | 'range' | 'hollow' | LineMark;
}

/** How a combo's lines differ beside their color, in their order. */
export const lineMarks = ['line', 'dashed', 'dotted'] as const;
type LineMark = (typeof lineMarks)[number];

/** A line in the key, 16 wide, on the page and in its image. */
export const getKeyLine = (mark: LegendEntry['mark']) =>
  mark === 'line'
    ? { from: 0, width: 2, dash: 'none', cap: 'butt' as const }
    : mark === 'dashed'
      ? { from: 0, width: 2, dash: '4 2', cap: 'butt' as const }
      : mark === 'dotted'
        ? { from: 2, width: 3, dash: '0.1 5.9', cap: 'round' as const }
        : undefined;

const PLOT_COLORS = 6;

/** Colors tell groups apart only while there is one for each. Past that all tiles share one. */
export const getGroupColor = (at: number, groups: number) => (groups > PLOT_COLORS ? 0 : at);

/** A fall is also hollow, so its color alone doesn't tell it from a rise. */
export const stepColors: Record<StepType, string> = {
  total: plotColor(0),
  rise: plotColor(2),
  fall: plotColor(1),
  same: plotColor(2),
};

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
  const { kind, series, rows, band, unit, lines, text } = chart;
  if (kind === 'waterfall') {
    const types = new Set(rows.map((_, at) => getStepType(chart, at)));
    return (['total', 'rise', 'fall'] as const)
      .filter((type) => types.has(type))
      .map((type) => ({
        label: stepNames[type],
        color: stepColors[type],
        mark: type === 'fall' ? 'hollow' : 'block',
      }));
  }
  if (kind === 'treemap') {
    const groups = getTileGroups(rows, text !== undefined);
    const names = createNameFormats(chart).texts;
    if (text === undefined || groups.length > PLOT_COLORS) return [];
    return groups.map(({ name }, at) => ({
      label: names.full(name),
      color: plotColor(at),
      mark: 'block',
    }));
  }
  if (kind === 'heatmap' || (series.length < 2 && !band)) return [];
  const forecast = getForecast(chart);
  const mark = kind === 'line' || kind === 'area' ? 'line' : 'block';
  const entries: LegendEntry[] = series.map((label, at) => ({
    // With two scales, the unit says which one a series goes by.
    label:
      lines?.unit === undefined ? label : nameWithUnit(label, at < lines.from ? unit : lines.unit),
    color: plotColor(at),
    mark:
      at === forecast ? 'dashed' : lines && at >= lines.from ? lineMarks[at - lines.from] : mark,
  }));
  if (band) {
    const label = `Range: ${band.low} to ${band.high}`;
    entries.splice(band.of + 1, 0, { label, color: plotColor(band.of), mark: 'range' });
  }
  return entries;
};

/** Two scales of a combo, or nothing when its lines share the scale of its bars. */
const getOwnScaleStart = ({ lines }: PythonChart) =>
  lines?.unit === undefined ? undefined : lines.from + 1;

const getMeasured = (chart: PythonChart) => {
  const { kind, rows, totals, size, series } = chart;
  switch (kind) {
    case 'waterfall':
      return getRunningTotals(rows, totals);
    case 'combo':
      return rows.flatMap((row) => row.slice(1, getOwnScaleStart(chart))).filter(isNumber);
    case 'scatter':
      return rows
        .flatMap((row) => row.slice(1, size === undefined ? undefined : series.length + 1))
        .filter(isNumber);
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
  let best: { cost: number; over: number; step: number; first: number; last: number } | undefined;
  for (let power = largest; power >= largest - 2; power -= 1) {
    for (const digit of [5, 2.5, 2, 1]) {
      const step = digit * 10 ** power;
      if (isWhole && !Number.isInteger(step)) continue;
      const first = Math.floor(min / step + 1e-9);
      const last = Math.ceil(max / step - 1e-9);
      const count = last - first;
      const cost = 1 - span / step / count + 0.03 * Math.abs(count - 4.5);
      // With room for fewer steps than there can be, the fewest of them.
      const over = Math.max(0, count - most + 1);
      const isBetter = !best || over < best.over || (over === best.over && cost < best.cost - 1e-9);
      if (isBetter && Number.isFinite(count) && count > 0) best = { cost, over, step, first, last };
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

const niceStep = (least: number, isWhole: boolean) => {
  const power = 10 ** Math.floor(Math.log10(least));
  const steps = [1, 2, 2.5, 5, 10].map((digit) => Number((digit * power).toPrecision(2)));
  return steps.find((step) => step >= least * (1 - 1e-9) && (!isWhole || step % 1 === 0)) ?? 1;
};

/**
 * Ticks for two scales side by side, as many above and below 0 on both. So 0 is at the same height,
 * bars and lines start from it alike, and one set of grid lines serves both.
 */
export const getSharedTicks = (scales: number[][], most = 7) => {
  const extents = scales.map((values) => {
    const [min, max] = values.reduce(
      ([a, b], value) => [Math.min(a, value), Math.max(b, value)],
      [0, 0]
    );
    return { min, max: min || max ? max : 1, isWhole: values.every(Number.isInteger) };
  });
  let best: { cost: number; ticks: number[][] } | undefined;
  for (let count = 2; count <= Math.max(2, most); count += 1) {
    for (let down = 0; down <= count; down += 1) {
      const up = count - down;
      if (extents.some(({ min, max }) => (min && !down) || (max && !up))) continue;
      const steps = extents.map(({ min, max, isWhole }) =>
        niceStep(Math.max(down ? -min / down : 0, up ? max / up : 0), isWhole)
      );
      const cost = extents.reduce(
        (total, { min, max }, at) => total + 1 - (max - min) / steps[at] / count,
        0.06 * Math.abs(count - 4.5)
      );
      if (best && cost >= best.cost - 1e-9) continue;
      const places = Array.from({ length: count + 1 }, (_, at) => at - down);
      best = {
        cost,
        ticks: steps.map((step) => places.map((at) => Number((at * step).toPrecision(12)))),
      };
    }
  }
  return best!.ticks;
};

/** The ticks of a combo whose lines have a scale of their own, for its bars and for its lines. */
export const getComboTicks = (chart: PythonChart, most?: number) => {
  const start = getOwnScaleStart(chart);
  if (start === undefined) return undefined;
  const lines = chart.rows.flatMap((row) => row.slice(start)).filter(isNumber);
  const [bars, own] = getSharedTicks([getMeasured(chart), lines], most);
  return { bars, lines: own };
};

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

/** What has a row but no mark, by name, so nothing goes missing without a word. */
const getUndrawnNote = (chart: PythonChart) => {
  const { kind, rows, series, size } = chart;
  if (size !== undefined) {
    const missing = rows.filter(
      (row) =>
        row[0] === null ||
        row[series.length + 1] === null ||
        !row.slice(1, series.length + 1).some(isNumber)
    ).length;
    return (
      missing > 0 &&
      `Not drawn: ${missing} ${missing === 1 ? 'row' : 'rows'} with a missing value. Show data lists them all.`
    );
  }
  if (kind !== 'pie' && kind !== 'treemap' && kind !== 'sankey') return false;
  const { labels, texts } = createNameFormats(chart);
  const undrawn = rows
    .filter(([, value]) => !value)
    .map(([label, value, text]) => {
      const name = labels.full(label);
      const full = kind === 'sankey' ? `${name} to ${texts.full(text)}` : name;
      return `${full} (${value === null ? 'no value' : 0})`;
    });
  const more = undrawn.length > 3 ? ` and ${undrawn.length - 3} more` : '';
  return undrawn.length > 0 && `Not drawn: ${undrawn.slice(0, 3).join(', ')}${more}.`;
};

/** What a chart doesn't say by itself, for under it and in its image. */
export const getNotes = (
  chart: PythonChart,
  {
    ticks = getValueTicks(chart),
    hidesNames = false,
    hidesText = false,
    enlargesDots = false,
  }: { ticks?: number[]; hidesNames?: boolean; hidesText?: boolean; enlargesDots?: boolean } = {}
) => {
  const { kind, series, rows, outliers, lines, targets = [] } = chart;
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
    lines?.unit !== undefined &&
      `The bars and the line${
        series.length - lines.from > 1 ? 's' : ''
      } have scales of their own, so where they cross means nothing.`,
    kind === 'pie' &&
      getSlices(rows).some(({ isJoined }) => isJoined) &&
      'Other joins the smallest ones. Show data lists them all.',
    enlargesDots &&
      'The smallest dots are drawn a little larger than they should be, so you can see them.',
    kind === 'sankey' &&
      [...getFlowNodes(rows).values()].some(({ into, out }) => out > 0 && isLess(out, into)) &&
      'Where less leaves a bar than comes in, the rest ends there.',
    getUndrawnNote(chart),
    ...targets
      .filter(({ value }) => !isTargetInside(chart, value))
      .map(({ label, value }) => `${label}: ${writeTarget(value)} is beyond this chart.`),
    hidesNames && 'Not every name fits here. Show data lists them all.',
    hidesText && "Some names and numbers don't fit here. Show data lists them all.",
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

/** Whether a name would be read as this dot's, as the one right beside it at the same height. */
const isBeside = (name: Box, { x, y, radius }: { x: number; y: number; radius: number }) => {
  const away = Math.max(0, Math.abs(name.y + name.height / 2 - y) - 6);
  if (away >= radius) return false;
  const half = Math.sqrt(radius ** 2 - away ** 2);
  return Math.max(name.x - x - half, x - half - name.x - name.width) < 12;
};

/**
 * Where the names of dots go: in them or beside them, and nowhere when that would hide something or
 * name another dot.
 */
export const placeDotNames = (
  dots: { x: number; y: number; radius: number; width: number }[],
  plot: Box
) => {
  const height = LABEL_HEIGHT;
  const boxes = dots.map(({ x, y, radius }) => ({
    x: x - radius,
    y: y - radius,
    width: radius * 2,
    height: radius * 2,
  }));
  const placed: Box[] = [];
  const order = dots.map((_, at) => at).sort((a, b) => dots[b].radius - dots[a].radius);
  return order.flatMap((at) => {
    const { x, y, radius, width } = dots[at];
    const [middleX, middleY] = [x - width / 2, y - height / 2];
    const places = [
      ...(width + 6 <= radius * 2 ? [[middleX, middleY]] : []),
      [x + radius + 4, middleY],
      [x - radius - 4 - width, middleY],
      [middleX, y - radius - 2 - height],
      [middleX, y + radius + 2],
    ].map(([left, top]) => ({ x: left, y: top, width, height }));
    const box = places.find(
      (place) =>
        place.x >= plot.x &&
        place.y >= plot.y &&
        place.x + width <= plot.x + plot.width &&
        place.y + height <= plot.y + plot.height &&
        !placed.some((other) => doTouch(place, other)) &&
        !boxes.some((other, dot) => dot !== at && doTouch(place, other)) &&
        !dots.some((other, dot) => dot !== at && isBeside(place, other))
    );
    if (!box) return [];
    placed.push(box);
    return [{ at, box }];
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
