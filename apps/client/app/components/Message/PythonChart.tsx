import { memo, type Ref } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
} from 'recharts';
import type { PythonChart as PythonChartData } from 'utils';

import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import {
  boxNames,
  createBinFormat,
  createChartFormat,
  createLabelFormat,
  createNameFormats,
  createPlaceFormat,
  createUnitFormat,
  formatRange,
  formatShare,
  formatShareBriefly,
  formatValue,
  getChartName,
  getStepType,
  getTimes,
  isNumber,
  nameAxis,
  nameWithUnit,
  SO_FAR,
  stepNames,
  sum,
} from '@/utils/python/chart-format';
import { areTimeNames, canWrap, fitNames, wrapText } from '@/utils/python/chart-labels';
import {
  doTouch,
  getComboTicks,
  getForecast,
  getLegend,
  getNotes,
  getShownEdges,
  getTicks,
  getValueTicks,
  isTargetInside,
  lineMarks,
  placeDotNames,
  placeTargetLabels,
  plotColor,
  plotInk,
  stepColors,
  type Box,
} from '@/utils/python/chart-marks';
import { getRunningTotals } from '@/utils/python/chart-parts';
import { Boxes, Part, Point, SizedDots, SizeKey, Step, Steps } from './PythonChartMarks';
import {
  AxisTitles,
  fitText,
  getWidest,
  halo,
  Legend,
  measureText,
  Name,
  NAME_LINE,
  Notes,
  OnTop,
  TARGET_ROOM,
  TargetLines,
  TITLE_ROOM,
  type TargetLine,
} from './PythonChartParts';
import {
  Pointable,
  useDrawingProps,
  useWidth,
  type Mark,
  type TipEntry,
} from './PythonChartPointer';
import PythonHeatmap from './PythonHeatmap';
import PythonPartsChart from './PythonPartsChart';

const MAX_DOTS = 40;
const MAX_LYING_HEIGHT = 1_280;
/** Of the chart's width, for the names beside its bars. */
const MAX_NAMES_SHARE = 0.4;
const MAX_THINNED_NAME = 110;
/** With less room, a cut name says less than leaving out every other one. */
const MIN_CUT_NAME = 60;
/** Whole numbers this long name something, while shorter ones, such as years, count along. */
const MIN_ID = 100_000;
const MAX_FILLED_AREAS = 2;
const MAX_SHARE_BAR = 52;
const MAX_LABELED_BARS = 12;
const MAX_LABELED_LYING_BARS = 25;
const PLOT_HEIGHT = 226;
const AXIS_HEIGHT = 30;
const EDGE = 20;
/** How far from a point it still answers, which a finger needs. */
const POINT_REACH = 24;
/** Of the dots that show a number as their area, with fewer than 15 of them. */
const MAX_RADIUS = 26;
const MIN_RADIUS = 2.5;

type Row = PythonChartData['rows'][number];

/** The numbers under a histogram: at its bins' edges, or in the middle of those around one number. */
const getEdgeLabels = (rows: Row[], bins?: ReturnType<typeof createBinFormat>) => {
  if (!bins) return { edges: [], texts: [] };
  const edges = bins.isWhole
    ? rows.map(([from]) => Number(from) + 0.5)
    : [Number(rows[0][0]), ...rows.map(([, to]) => Number(to))];
  return { edges, texts: edges.map(bins.edge) };
};

const lineDashes = { line: undefined, dashed: '7 4', dotted: '0.1 5' };

const Drawing = ({ chart, width }: { chart: PythonChartData; width: number }) => {
  const { kind, title, x, series, rows, band, outliers, lines } = chart;
  const targets = (chart.targets ?? []).filter(({ value }) => isTargetInside(chart, value));
  const isHistogram = kind === 'histogram';
  const isBox = kind === 'box';
  const isScatter = kind === 'scatter';
  const isLine = kind === 'line' || kind === 'area';
  const isShare = kind === 'stacked100';
  const isWaterfall = kind === 'waterfall';
  const isSized = chart.size !== undefined;
  /** Where a combo's lines start among the series. */
  const lineStart = lines?.from ?? series.length;
  const isStacked = kind === 'stacked' || isShare;
  const isBars = kind === 'bar' || kind === 'barh' || isStacked;
  const isBanded = isBars || isBox || isHistogram || isWaterfall || kind === 'combo';

  // Series get keys of the app's own: their names come from the data and would end up in CSS.
  const keys = series.map((_, at) => `s${at}`);
  const config: ChartConfig = Object.fromEntries(
    series.map((name, at) => [keys[at], { label: name, color: plotColor(at) }])
  );
  const color = (key: string) => `var(--color-${key})`;

  const units = createChartFormat(chart);
  const axisUnits = createUnitFormat(isShare ? '%' : isHistogram ? undefined : chart.unit);
  /** Two scales share their 0, so one can reach below it without having such numbers. */
  const leaveOutBelow = (write: (value: number) => string, from: number, to?: number) => {
    const hasNegative = rows.some((row) => row.slice(from, to).some((value) => Number(value) < 0));
    return (value: number) => (value < 0 && !hasNegative ? '' : write(value));
  };
  const labels = rows.map(([label]) => label);
  const labelFormat = createLabelFormat(labels, isScatter);
  const bins = isHistogram ? createBinFormat(rows, chart.unit) : undefined;
  const times = isLine ? getTimes(labels) : undefined;
  const isNumberAcross =
    isScatter ||
    (isLine &&
      labels.some((label) => label !== null) &&
      labels.every((label) => label === null || typeof label === 'number'));
  const isScaleAcross = isNumberAcross || times !== undefined;
  const labelAt = new Map(times?.map((time, at) => [time, labels[at]]));

  const soFar = isWaterfall ? getRunningTotals(rows, chart.totals) : [];
  const barTotals = isWaterfall
    ? rows.map(([, value]) => Number(value))
    : isBars &&
        !isShare &&
        (series.length === 1 ||
          (isStacked && rows.every((row) => row.slice(1).every((value) => Number(value) >= 0))))
      ? rows.map(([, ...values]) => (values.includes(null) ? null : sum(values)))
      : undefined;
  const totals = barTotals?.filter(isNumber) ?? [];
  const writeAmount = units.labels(totals);
  const writeTotal = (total: number, row: number) =>
    `${isWaterfall && total > 0 && !chart.totals?.includes(row) ? '+' : ''}${writeAmount(total)}`;

  // Names are all shown: in two lines under their bars, or else beside them, with the bars lying.
  const hasNames =
    !isHistogram &&
    !isScaleAcross &&
    !labelFormat.isDates &&
    labels.some((label) => !isNumber(label) || Math.abs(label) >= MIN_ID);
  const names = labels.map(labelFormat.short);
  // A combo's lines can have a scale of their own, on the other side.
  const standingScales = getComboTicks(chart);
  const standingTicks = standingScales?.bars ?? getValueTicks(chart);
  const standingSide = getWidest(standingTicks.map(axisUnits.ticks(standingTicks))) + 16;
  const writeLineTicks = (own: number[]) =>
    own.map(leaveOutBelow(units.ownUnits!.ticks(own), lineStart + 1));
  const lineSide = standingScales ? getWidest(writeLineTicks(standingScales.lines)) + 10 : 0;
  const standingStep =
    (width - standingSide - Math.max(EDGE, lineSide)) /
    (isBanded ? rows.length : Math.max(1, rows.length - 1));
  const nameRoom = Math.min(standingStep - 8, isBanded ? Infinity : 2 * standingSide);
  const canStand =
    (!hasNames || canWrap(names, (text) => measureText(text) <= nameRoom, 2)) &&
    // Its labels say which way each change goes.
    (!isWaterfall || getWidest(totals.map(writeTotal)) + 4 <= standingStep);
  const isOneBarEach = isStacked || isBox || lineStart === 1;
  const tightestRow = isOneBarEach ? 16 : lineStart * 6 + 6;
  /** Time runs to the right, so its names are thinned as dates are. */
  const isTime = kind === 'combo' && hasNames && areTimeNames(names);
  const isLying =
    kind === 'barh' ||
    (isBanded &&
      !isHistogram &&
      !canStand &&
      !isTime &&
      rows.length * tightestRow <= MAX_LYING_HEIGHT);

  // The first one reaches as far to the left of its mark as the axis beside it.
  const thinnedRoom = Math.min(MAX_THINNED_NAME, 2 * standingSide + (isTime ? standingStep : 0));
  const every =
    canStand || isLying || (nameRoom >= MIN_CUT_NAME && !isTime)
      ? 1
      : Math.ceil((Math.min(getWidest(names), thinnedRoom) + 10) / standingStep);
  const fitStanding = () => {
    if (!hasNames) return undefined;
    if (canStand) {
      return new Map(
        names.map((name) => [name, wrapText(name, (t) => measureText(t) <= nameRoom)])
      );
    }
    if (every === 1) return fitNames(names, nameRoom, measureText, 2);
    const shown = names.filter((_, at) => at % every === 0);
    return fitNames(shown, thinnedRoom, measureText, 1);
  };
  const fitLying = () => {
    const room = Math.max(40, width * MAX_NAMES_SHARE - 14);
    const inTwo = fitNames(names, room, measureText, 2);
    const usualRow = isStacked || isBox ? 28 : lineStart * 14 + 12;
    const wantedRow = [...inTwo.values()].some((lines) => lines.length > 1)
      ? Math.max(32, usualRow)
      : usualRow;
    const row = Math.max(tightestRow, Math.min(wantedRow, MAX_LYING_HEIGHT / rows.length));
    return { row, names: row < 28 ? fitNames(names, room, measureText, 1) : inTwo };
  };
  const lying = isLying ? fitLying() : undefined;
  const shownNames = lying?.names ?? fitStanding();
  const nameLines = [...(shownNames?.values() ?? [])];
  const widestName = getWidest(nameLines.flat());

  const isNamed = series[0] !== 'value' && !(isWaterfall && series[0] === 'Amount');
  const measure = series.length === 1 && isNamed ? series[0] : undefined;
  const barTitle = nameWithUnit(chart.yTitle || (lineStart === 1 ? series[0] : ''), chart.unit);
  const lineTitle = nameWithUnit(
    lineStart === series.length - 1 ? series[lineStart] : '',
    lines?.unit
  );
  const valueTitle = standingScales
    ? ['Bars', barTitle].filter(Boolean).join(': ')
    : axisUnits.title(nameAxis(chart, chart.yTitle || (isShare ? undefined : measure)));
  const rightTitle = [lineStart === series.length - 1 ? 'Line' : 'Lines', lineTitle]
    .filter(Boolean)
    .join(': ');
  const isRightBelow = measureText(valueTitle) + measureText(rightTitle) + 16 > width;
  const labelTitle = nameAxis(
    chart,
    chart.xTitle || (isHistogram || (isNumberAcross && x !== 'index') ? x : undefined)
  );
  const labelTitleShown = isHistogram ? createUnitFormat(chart.unit).title(labelTitle) : labelTitle;
  const [leftTitle, bottomTitle] = isLying
    ? // The lines' title and numbers stand above.
      [standingScales ? undefined : labelTitleShown, valueTitle]
    : [valueTitle, labelTitleShown];

  const places = labels.filter(isNumber);
  const placeExtent: [number, number] = [
    places.reduce((a, b) => Math.min(a, b), Infinity),
    places.reduce((a, b) => Math.max(a, b), -Infinity),
  ];
  const edgeLabels = getEdgeLabels(rows, bins);
  // Half of the first and last stick out beside the plot.
  const [firstLabel = '', lastLabel = firstLabel] = isHistogram
    ? [edgeLabels.texts[0], edgeLabels.texts[edgeLabels.texts.length - 1]]
    : isBanded || hasNames
      ? []
      : isNumberAcross
        ? placeExtent.map(createPlaceFormat(placeExtent))
        : [names[0], names[names.length - 1]];

  const sizes = isSized ? rows.map((row) => row[series.length + 1]) : [];
  const largest = Math.max(...sizes.filter(isNumber), 0);
  const maxRadius = MAX_RADIUS * Math.min(1, Math.sqrt(15 / rows.length));
  /** By area, which is what the eye compares. */
  const getRadius = (size: number) => maxRadius * Math.sqrt(largest ? size / largest : 0);
  const keyHeight = isSized ? maxRadius * 2 + 12 : 0;
  /** Keeps whole dots inside the plot. */
  const pad = isSized ? maxRadius : 0;
  const areTotalsShown =
    totals.length > 0 &&
    (isWaterfall || rows.length <= (isLying ? MAX_LABELED_LYING_BARS : MAX_LABELED_BARS));
  const areTargetsAcross = isLying || isHistogram;
  const margin = {
    top:
      8 +
      (leftTitle ? TITLE_ROOM : 0) +
      (standingScales && (isLying || isRightBelow) ? TITLE_ROOM : 0) +
      (standingScales && isLying ? 15 : 0) +
      (areTotalsShown && !isLying ? 10 : 0) +
      (areTargetsAcross ? targets.length * TARGET_ROOM : 0),
    right:
      isLying && areTotalsShown
        ? Math.max(EDGE, getWidest(totals.map(writeTotal)) + 10)
        : hasNames && (!isBanded || every > 1)
          ? Math.max(EDGE, lineSide, widestName / 2)
          : Math.max(EDGE, lineSide, measureText(lastLabel) / 2),
    bottom: (bottomTitle ? TITLE_ROOM : 0) + keyHeight,
    left: 0,
  };

  const side = isLying
    ? widestName + 14
    : Math.max(standingSide, Math.ceil(measureText(firstLabel) / 2));
  const plotWidth = Math.max(1, width - side - margin.right);
  /** As many as fit beside each other. */
  const fitTicks = (
    create: (most: number) => number[],
    write: (ticks: number[]) => (value: number) => string
  ) => {
    for (let most = 9; most > 2; most -= 1) {
      const ticks = create(most);
      if ((getWidest(ticks.map(write(ticks))) + 10) * (ticks.length - 1) <= plotWidth) return ticks;
    }
    return create(2);
  };
  const fitScales = () => {
    for (let most = 7; most > 2; most -= 1) {
      const scales = getComboTicks(chart, most)!;
      const texts = [scales.bars.map(axisUnits.ticks(scales.bars)), writeLineTicks(scales.lines)];
      const widest = getWidest(texts.flat()) + 10;
      if (widest * (scales.bars.length - 1) <= plotWidth) return scales;
    }
    return getComboTicks(chart, 2);
  };
  const comboTicks = standingScales && isLying ? fitScales() : standingScales;
  const lineLabels = comboTicks ? writeLineTicks(comboTicks.lines) : [];
  const ticks =
    comboTicks?.bars ??
    (isLying ? fitTicks((most) => getValueTicks(chart, most), axisUnits.ticks) : standingTicks);
  const axisHeight =
    isLying || !hasNames
      ? AXIS_HEIGHT
      : Math.max(...nameLines.map((lines) => lines.length)) * NAME_LINE + 16;
  const plot: Box = {
    x: side,
    y: margin.top,
    width: plotWidth,
    height: lying
      ? Math.max(70, rows.length * lying.row)
      : PLOT_HEIGHT - margin.top + (areTargetsAcross ? targets.length * TARGET_ROOM : 0),
  };
  const height = plot.y + plot.height + axisHeight + margin.bottom;

  const domain = [ticks[0], ticks[ticks.length - 1]];
  // Halved, since two numbers near a float's limits are further apart than one can hold.
  const getPosition = (value: number) =>
    (value / 2 - domain[0] / 2) / (domain[1] / 2 - domain[0] / 2);
  const toX = (value: number) => plot.x + plot.width * getPosition(value);
  const toY = (value: number) => plot.y + pad + (plot.height - pad * 2) * (1 - getPosition(value));
  /** Both scales of a combo have as many steps from 0, so its lines are drawn on the bars' one. */
  const onBarScale = (value: number, column: number) =>
    comboTicks && column >= lineStart
      ? (value / (comboTicks.lines[1] - comboTicks.lines[0])) *
        (comboTicks.bars[1] - comboTicks.bars[0])
      : value;

  const isWhole = places.every(Number.isInteger);
  // Points stay clear of the edges; a line runs from its first number to its last.
  const isShown = (tick: number) => isScatter || (tick >= placeExtent[0] && tick <= placeExtent[1]);
  const acrossTicks =
    isNumberAcross && places.length
      ? fitTicks((most) => getTicks(placeExtent, { isWhole, most }), createPlaceFormat).filter(
          isShown
        )
      : undefined;
  const formatPlace = createPlaceFormat(acrossTicks ?? []);

  /** Where the rows are along the axis of labels. */
  const step = (isLying ? plot.height : plot.width) / rows.length;
  const start = isLying ? plot.y : plot.x;
  const acrossExtent = times
    ? [times[0], times[times.length - 1]]
    : isScatter && acrossTicks
      ? [acrossTicks[0], acrossTicks[acrossTicks.length - 1]]
      : placeExtent;
  const getCenter = (row: number) => {
    if (isBanded) return start + (row + 0.5) * step;
    if (!isScaleAcross) {
      return plot.x + plot.width * (rows.length > 1 ? row / (rows.length - 1) : 0.5);
    }
    const [from, to] = acrossExtent;
    const place = times?.[row] ?? Number(labels[row]);
    const position = from === to ? 0.5 : (place / 2 - from / 2) / (to / 2 - from / 2);
    return plot.x + pad + (plot.width - pad * 2) * position;
  };
  const centers = rows.map((_, row) => getCenter(row));

  const toData = ([label, ...values]: Row, at: number) => {
    const numbers = isHistogram ? values.slice(1) : values;
    const total = sum(values);
    return {
      at,
      label: isHistogram ? at : (times?.[at] ?? label ?? ''),
      ...Object.fromEntries(
        keys.map((key, column) => {
          if (isBox) return [key, rows[at][8]];
          if (isWaterfall) return [key, soFar[at]];
          const value = numbers[column];
          if (!isNumber(value)) return [key, value];
          return [key, isShare ? (value / (total || 1)) * 100 : onBarScale(value, column)];
        })
      ),
      ...(band && {
        range: values.at(-2) === null || values.at(-1) === null ? null : values.slice(-2),
      }),
    };
  };
  const data = rows.map(toData).filter(({ at }) => !isNumberAcross || labels[at] !== null);
  const isAlone = (at: number, column: number) =>
    rows[at - 1]?.[column + 1] == null && rows[at + 1]?.[column + 1] == null;
  const createDot =
    (column: number, showsAll: boolean) =>
    ({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
      cy != null && index !== undefined && (showsAll || isAlone(data[index].at, column)) ? (
        <circle key={index} cx={cx} cy={cy} r={3} fill={color(keys[column])} />
      ) : (
        <g key={index} />
      );

  const getAcrossTargets = (): TargetLine[] =>
    targets
      .map(({ label, value }) => {
        const row = rows.findIndex(([, to]) => value <= Number(to));
        const [from, to] = rows[Math.max(0, row)].map(Number);
        const at = isHistogram ? plot.x + step * (row + (value - from) / (to - from)) : toX(value);
        return { at, text: `${label}: ${units.target(value)}` };
      })
      .sort((a, b) => b.at - a.at)
      .map(({ at, text }, order) => {
        const isBefore = width - at < at && measureText(text) + 8 > width - at;
        const shown = fitText(text, (isBefore ? at : width - at) - 6);
        const size = measureText(shown);
        const y = plot.y - 17 - order * TARGET_ROOM;
        const label = { x: isBefore ? at - 6 - size : at + 6, y, width: size, height: 13 };
        return { at, text: shown, label };
      });
  const getLevelTargets = (): TargetLine[] => {
    const lines = targets.map(({ label, value }) => ({
      y: toY(value),
      text: fitText(`${label}: ${units.target(value)}`, plot.width - 4),
    }));
    const boxes = placeTargetLabels(
      lines.map(({ y, text }) => ({ y, width: measureText(text) })),
      plot
    );
    return lines.map(({ y, text }, at) => ({ at: y, text, label: boxes[at] }));
  };
  const targetLines = areTargetsAcross ? getAcrossTargets() : getLevelTargets();
  const targetBoxes = targetLines.flatMap(({ at, label }): Box[] => [
    label,
    areTargetsAcross
      ? { x: at - 4, y: plot.y, width: 8, height: plot.height }
      : { x: plot.x, y: at - 2, width: plot.width, height: 4 },
  ]);

  const totalLabels = !areTotalsShown
    ? []
    : (barTotals ?? []).flatMap((total, row) => {
        if (total === null) return [];
        const text = writeTotal(total, row);
        const size = measureText(text);
        // Beside a negative bar's end there is only the axis, so its label is across the zero line.
        const end = isWaterfall
          ? Math.max(soFar[row], chart.totals?.includes(row) ? 0 : (soFar[row - 1] ?? 0))
          : Math.max(0, total);
        const box = isLying
          ? { x: toX(end) + 6, y: centers[row] - 7, width: size, height: 13 }
          : { x: centers[row] - size / 2, y: toY(end) - 17, width: size, height: 13 };
        return [{ text, box, row }];
      });
  const areTotalsTooWide = !isLying && totalLabels.some(({ box }) => box.width + 4 > step);

  const gap = isBanded ? step : plot.width / Math.max(1, rows.length - 1);
  const labelEvery = hasNames ? every : Math.max(1, Math.ceil((getWidest(names) + 10) / gap));
  const labelAxis = {
    dataKey: 'label',
    tickLine: false,
    axisLine: false,
    tickFormatter: (label: unknown) =>
      isNumberAcross
        ? formatPlace(Number(label))
        : labelFormat.short(times ? labelAt.get(Number(label)) : label),
  };
  const nameTick = ({
    x,
    y,
    payload,
  }: {
    x?: unknown;
    y?: unknown;
    payload?: { value: unknown };
  }) => {
    const name = labelFormat.short(payload?.value);
    return (
      <Name
        x={Number(x)}
        y={Number(y)}
        lines={shownNames?.get(name) ?? [name]}
        isBeside={isLying}
      />
    );
  };
  const valueAxis = {
    ticks,
    domain,
    interval: 0,
    type: 'number' as const,
    tickLine: false,
    axisLine: false,
    tickFormatter: comboTicks
      ? leaveOutBelow(axisUnits.ticks(ticks), 1, lineStart + 1)
      : axisUnits.ticks(ticks),
  };
  const axes = isLying ? (
    <>
      <CartesianGrid horizontal={false} />
      <XAxis {...valueAxis} height={axisHeight} />
      <YAxis {...labelAxis} type="category" width={side} tick={nameTick} interval={0} />
    </>
  ) : (
    <>
      <CartesianGrid vertical={false} syncWithTicks={isSized} />
      <XAxis
        {...labelAxis}
        tick={hasNames ? nameTick : !isHistogram}
        type={isScaleAcross ? 'number' : 'category'}
        domain={isScaleAcross ? acrossExtent : undefined}
        ticks={times ?? acrossTicks}
        interval={times ? 'preserveStartEnd' : acrossTicks ? 0 : labelEvery - 1}
        height={axisHeight}
        padding={{ left: pad, right: pad }}
        tickMargin={8}
        minTickGap={8}
      />
      <YAxis {...valueAxis} width={side} padding={{ top: pad, bottom: pad }} />
    </>
  );

  const items = isScatter
    ? rows
        .flatMap(([, ...values], at) =>
          values.slice(0, series.length).flatMap((value, column) => {
            if (!isNumber(value) || labels[at] === null || sizes[at] === null) return [];
            const radius = isSized ? Math.max(MIN_RADIUS, getRadius(Number(sizes[at]))) : 0;
            return [{ at, column, x: centers[at], y: toY(value), radius }];
          })
        )
        .sort((a, b) => a.x - b.x || a.column - b.column || b.y - a.y)
    : data.map(({ at }) => ({ at, column: 0, x: centers[at], y: 0, radius: 0 }));
  const find = (pointX: number, pointY: number) => {
    const isInside = isLying
      ? pointY >= plot.y && pointY <= plot.y + plot.height
      : pointX >= plot.x - 8 && pointY >= 0;
    if (!isInside) return undefined;
    const place = isLying ? pointY : pointX;
    let nearest: number | undefined;
    let least = isScatter ? POINT_REACH : Infinity;
    items.forEach((item, at) => {
      const distance = isScatter
        ? Math.hypot(item.x - pointX, item.y - pointY)
        : Math.abs(item.x - place);
      // Of the dots around the place, the smallest: a larger one has room elsewhere.
      const away = distance < item.radius ? -1 / item.radius : distance - item.radius;
      if (away < least) [nearest, least] = [at, away];
    });
    return nearest;
  };

  const forecast = getForecast(chart);
  const forecastStart =
    forecast === undefined ? -1 : rows.findIndex((row) => row[forecast + 1] !== null);
  /** Before a forecast starts and after what is known ends, nothing is missing. */
  const isExpected = (at: number, column: number) =>
    forecast === undefined || (column === forecast ? at >= forecastStart : at <= forecastStart);

  const getEntries = (at: number, column: number): Pick<Mark, 'title' | 'entries'> => {
    const row = rows[at];
    const numbers = row.slice(isHistogram ? 2 : 1);
    if (isScatter) {
      const { size, text } = chart;
      return {
        title: text === undefined ? '' : createNameFormats(chart).texts.full(row[row.length - 1]),
        entries: [
          { label: chart.xTitle || x, value: labelFormat.full(row[0]) },
          { label: series[column], value: units.value(numbers[column]), color: plotColor(column) },
          ...(size === undefined ? [] : [{ label: size, value: units.size(sizes[at]) }]),
        ],
      };
    }
    if (isWaterfall) {
      const type = getStepType(chart, at);
      const value = type === 'total' ? units.value(row[1]) : units.change(row[1]);
      return {
        title: labelFormat.full(row[0]),
        entries: [
          { label: stepNames[type], value, color: stepColors[type] },
          ...(type === 'total' ? [] : [{ label: SO_FAR, value: units.value(soFar[at]) }]),
        ],
      };
    }
    if (isBox) {
      const [count, lowest, low, first, median, third, high, highest] = numbers;
      return {
        title: labelFormat.full(row[0]),
        entries: [
          { label: boxNames.highest, value: units.value(highest) },
          ...(highest !== high ? [{ label: boxNames.high, value: units.value(high) }] : []),
          { label: boxNames.third, value: units.value(third) },
          { label: boxNames.median, value: units.value(median) },
          { label: boxNames.first, value: units.value(first) },
          ...(lowest !== low ? [{ label: boxNames.low, value: units.value(low) }] : []),
          { label: boxNames.lowest, value: units.value(lowest) },
          { label: boxNames.count, value: formatValue(count) },
        ],
      };
    }
    const values = numbers.slice(0, series.length);
    const total = sum(values);
    const entries: TipEntry[] = series.flatMap((label, column) => {
      const value = values[column];
      if (value === null) {
        return isExpected(at, column)
          ? [{ label, value: 'No value', color: plotColor(column) }]
          : [];
      }
      const written = isHistogram ? formatValue(value) : units.of(column)(value);
      const share = isShare ? ` (${formatShare(Number(value), total)})` : '';
      return [{ label, value: `${written}${share}`, color: plotColor(column) }];
    });
    if (band && values[band.of] !== null) {
      const [low, high] = numbers.slice(-2);
      entries.push({
        label: 'Range',
        value:
          low === null || high === null
            ? 'No value'
            : formatRange(units.value(low), units.value(high)),
      });
    }
    if (isStacked && series.length > 1 && !values.includes(null)) {
      entries.push({ label: 'Total', value: units.value(total) });
    }
    return { title: bins ? bins.bin(row) : labelFormat.full(row[0]), entries };
  };
  const getMark = (item: number): Mark => {
    const { at, column, x, y, radius } = items[item];
    const entries = getEntries(at, column);
    if (isSized) {
      const across = radius * 2;
      const arc = `a${radius} ${radius} 0 1 0`;
      return {
        ...entries,
        about: { x: x - radius, y: y - radius, width: across, height: across },
        outline: `M${x - radius} ${y}${arc} ${across} 0${arc} ${-across} 0Z`,
      };
    }
    if (isScatter) {
      return {
        ...entries,
        about: { x: x - 5, y: y - 5, width: 10, height: 10 },
        dots: [{ x, y, color: plotColor(column) }],
      };
    }
    if (isLine) {
      return {
        ...entries,
        about: { x, y: plot.y, width: 0, height: plot.height },
        dots: series.flatMap((_, column) => {
          const value = rows[at][column + 1];
          return isNumber(value) ? [{ x, y: toY(value), color: plotColor(column) }] : [];
        }),
      };
    }
    return {
      ...entries,
      about: isLying
        ? { x: plot.x, y: x - step / 2, width: plot.width, height: step }
        : { x: x - step / 2, y: plot.y, width: step, height: plot.height },
    };
  };

  const sizeTick = getTicks([0, largest]).filter((tick) => tick > 0 && tick <= largest);
  const sizeExamples = [sizeTick[0], sizeTick[sizeTick.length - 1]]
    .filter((size, at, all) => size !== undefined && all.indexOf(size) === at)
    .map((size) => ({ text: units.size(size), radius: getRadius(size) }));
  const dotNames = isSized && chart.text !== undefined ? createNameFormats(chart).texts : undefined;
  const namedDots =
    dotNames && items.length <= MAX_DOTS
      ? items.map((item) => {
          const row = rows[item.at];
          const name = dotNames.full(row[row.length - 1]);
          return { ...item, name, width: measureText(name) };
        })
      : [];
  const placedNames = placeDotNames(namedDots, plot);
  const hidesNames =
    (every > 1 && !isTime) || (dotNames !== undefined && placedNames.length < items.length);
  const enlargesDots = sizes.some(
    (size) => isNumber(size) && size > 0 && getRadius(size) < MIN_RADIUS
  );

  const drawingProps = useDrawingProps(`${title || 'Chart'}, ${getChartName(chart).toLowerCase()}`);
  const shared = {
    accessibilityLayer: false,
    ...drawingProps,
    data,
    margin,
  };
  const still = { isAnimationActive: false, activeDot: false };
  const over = (
    <>
      {domain[0] < 0 && domain[1] > 0 && (
        <ReferenceLine
          {...(isLying ? { x: 0 } : { y: 0 })}
          stroke="hsl(var(--muted-foreground))"
          strokeOpacity={0.6}
        />
      )}
      <OnTop>
        <AxisTitles
          left={leftTitle}
          right={comboTicks && { text: rightTitle, isBelow: !isLying && isRightBelow }}
          bottom={bottomTitle}
          {...{ plot, width }}
          height={height - keyHeight}
        />
        {comboTicks && (
          <g className="fill-muted-foreground" aria-hidden="true">
            {lineLabels.map((label, at) =>
              isLying ? (
                <text key={at} x={toX(ticks[at])} y={plot.y - 6} textAnchor="middle">
                  {label}
                </text>
              ) : (
                <text key={at} x={plot.x + plot.width + 8} y={toY(ticks[at]) + 4}>
                  {label}
                </text>
              )
            )}
          </g>
        )}
        {isWaterfall && (
          <Steps {...{ chart, isLying, step, start }} toPlace={isLying ? toX : toY} />
        )}
        {isSized && (
          <>
            <SizedDots dots={items.map((item) => ({ ...item, isEmpty: !sizes[item.at] }))} />
            <g className="fill-foreground" aria-hidden="true">
              {placedNames.map(({ at, box }) => (
                <text key={at} x={box.x} y={box.y + 11}>
                  {namedDots[at].name}
                </text>
              ))}
            </g>
            <SizeKey
              title={`Size: ${chart.size}`}
              examples={sizeExamples}
              y={height - keyHeight / 2}
              width={width}
            />
          </>
        )}
        <g className="fill-muted-foreground" textAnchor="middle" aria-hidden="true">
          {getShownEdges(
            edgeLabels.edges,
            Math.max(1, Math.ceil((getWidest(edgeLabels.texts) + 12) / step))
          ).map((at) => (
            <text
              key={at}
              x={plot.x + (at + (bins?.isWhole ? 0.5 : 0)) * step}
              y={plot.y + plot.height + 18}>
              {edgeLabels.texts[at]}
            </text>
          ))}
        </g>
        {isBox && (
          <Boxes {...{ rows, outliers, isLying, step, start }} toPlace={isLying ? toX : toY} />
        )}
        {!areTotalsTooWide && (
          <g className="fill-foreground" aria-hidden="true">
            {totalLabels
              .filter(({ box }) => !targetBoxes.some((target) => doTouch(box, target)))
              .map(({ text, box, row }) => (
                <text key={row} x={box.x} y={box.y + 11} {...halo}>
                  {text}
                </text>
              ))}
          </g>
        )}
        <TargetLines lines={targetLines} isAcross={areTargetsAcross} plot={plot} />
      </OnTop>
    </>
  );
  const shares = rows.flatMap(([, ...values]) =>
    values.map((value) => formatShare(Number(value), sum(values)))
  );
  const shareRoom = isLying ? Infinity : Math.min(MAX_SHARE_BAR, step * 0.8) - 4;
  const writeShare =
    getWidest(shares) <= shareRoom
      ? formatShare
      : getWidest(['88%']) <= shareRoom
        ? formatShareBriefly
        : () => '';
  const drawPart = (column: number) => (bar: object & { payload?: { at: number } }) => {
    const values = rows[bar.payload?.at ?? 0].slice(1);
    const value = values[column];
    return value ? (
      <Part
        {...bar}
        isLying={isLying}
        text={isShare ? writeShare(Number(value), sum(values)) : undefined}
        avoid={targetBoxes}
        ink={plotInk(column)}
      />
    ) : (
      <g />
    );
  };

  return (
    <>
      <Pointable
        count={items.length}
        size={{ width, height }}
        cursor={isScatter ? 'point' : isLine ? 'line' : 'band'}
        isBeside={!isLying && !isScatter}
        find={find}
        getMark={getMark}>
        <ChartContainer
          config={config}
          initialDimension={{ width, height }}
          // A tap puts focus on a group of marks; the chart itself keeps its focus ring.
          className="aspect-auto w-full [&_g]:outline-none! [&_svg[role=application]]:rounded-md [&_svg[role=application]:focus-visible]:ring-2 [&_svg[role=application]:focus-visible]:ring-ring"
          style={{ height }}>
          {kind === 'combo' ? (
            <ComposedChart {...shared} layout={isLying ? 'vertical' : 'horizontal'} barGap={2}>
              {axes}
              {keys.map((key, column) =>
                column < lineStart ? (
                  <Bar
                    key={key}
                    dataKey={key}
                    fill={color(key)}
                    radius={isLying ? [0, 4, 4, 0] : [4, 4, 0, 0]}
                    maxBarSize={36}
                    isAnimationActive={false}
                  />
                ) : (
                  <Line
                    key={key}
                    dataKey={key}
                    // Around the line itself, which crosses bars that can be as dark.
                    stroke="hsl(var(--card))"
                    strokeWidth={6.5}
                    dot={false}
                    {...still}
                  />
                )
              )}
              {keys.slice(lineStart).map((key, at) => (
                <Line
                  key={key}
                  dataKey={key}
                  stroke={color(key)}
                  strokeWidth={lineMarks[at] === 'dotted' ? 3 : 2.5}
                  strokeDasharray={lineDashes[lineMarks[at]]}
                  strokeLinecap={lineMarks[at] === 'dotted' ? 'round' : undefined}
                  dot={createDot(lineStart + at, rows.length <= MAX_DOTS)}
                  {...still}
                />
              ))}
              {over}
            </ComposedChart>
          ) : isBanded ? (
            <BarChart
              {...shared}
              layout={isLying ? 'vertical' : 'horizontal'}
              stackOffset={isStacked ? 'sign' : undefined}
              barGap={isHistogram ? '-100%' : 2}
              barCategoryGap={isHistogram ? (series.length > 1 ? 0 : 1) : undefined}>
              {axes}
              {keys.map((key, column) => (
                <Bar
                  key={key}
                  dataKey={key}
                  stackId={isStacked ? 'all' : undefined}
                  fill={isBox || isWaterfall ? 'transparent' : color(key)}
                  radius={
                    isStacked || isBox
                      ? 0
                      : isHistogram
                        ? [2, 2, 0, 0]
                        : isLying
                          ? [0, 4, 4, 0]
                          : [4, 4, 0, 0]
                  }
                  shape={
                    isStacked ? (
                      drawPart(column)
                    ) : isHistogram && series.length > 1 ? (
                      <Step />
                    ) : undefined
                  }
                  maxBarSize={isHistogram ? undefined : isShare ? MAX_SHARE_BAR : 36}
                  isAnimationActive={false}
                />
              ))}
              {over}
            </BarChart>
          ) : kind === 'line' ? (
            <ComposedChart {...shared}>
              {axes}
              {band && (
                <Area
                  dataKey="range"
                  stroke="none"
                  fill={color(keys[band.of])}
                  fillOpacity={0.2}
                  {...still}
                />
              )}
              {keys.map((key, column) => (
                <Line
                  key={key}
                  dataKey={key}
                  stroke={color(key)}
                  strokeWidth={2}
                  strokeDasharray={column === forecast ? '6 4' : undefined}
                  dot={createDot(column, rows.length <= MAX_DOTS)}
                  {...still}
                />
              ))}
              {over}
            </ComposedChart>
          ) : kind === 'area' ? (
            <AreaChart {...shared}>
              {axes}
              {keys.map((key, column) => (
                <Area
                  key={key}
                  dataKey={key}
                  stroke={color(key)}
                  strokeWidth={2}
                  fill={color(key)}
                  fillOpacity={series.length > MAX_FILLED_AREAS ? 0 : 0.15}
                  dot={createDot(column, false)}
                  {...still}
                />
              ))}
              {over}
            </AreaChart>
          ) : (
            <ScatterChart {...shared}>
              {axes}
              {keys.map((key, at) => (
                <Scatter
                  key={key}
                  name={series[at]}
                  dataKey={key}
                  fill={color(key)}
                  shape={isSized ? () => <g /> : <Point />}
                  isAnimationActive={false}
                />
              ))}
              {over}
            </ScatterChart>
          )}
        </ChartContainer>
      </Pointable>
      <Legend entries={getLegend(chart)} />
      <Notes notes={getNotes(chart, { ticks, hidesNames, enlargesDots })} />
    </>
  );
};

const PythonChart = ({
  chart,
  ref,
}: {
  chart: PythonChartData;
  /** Around the drawing and its notes, for saving them as an image. */
  ref?: Ref<HTMLDivElement>;
}) => {
  const { ref: widthRef, width } = useWidth();
  const hasValues = chart.rows.some(([, ...values]) => values.some(isNumber));
  return (
    <div ref={ref} className="min-w-0">
      <div ref={widthRef} className="flex min-w-0 flex-col gap-2">
        {!hasValues ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            There are no values to draw.
          </p>
        ) : !width ? (
          // As tall as its placeholder: a page that is shorter for a moment stops following the reply.
          <div className="h-64" />
        ) : chart.kind === 'heatmap' ? (
          <PythonHeatmap chart={chart} width={width} />
        ) : chart.kind === 'treemap' || chart.kind === 'sankey' || chart.kind === 'pie' ? (
          <PythonPartsChart chart={chart} width={width} />
        ) : (
          <Drawing chart={chart} width={width} />
        )}
      </div>
    </div>
  );
};

// Its layout measures every name, which the text streaming in after it needn't repeat.
export default memo(PythonChart);
