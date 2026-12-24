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
  chartNames,
  createBinFormat,
  createChartFormat,
  createLabelFormat,
  createPlaceFormat,
  createUnitFormat,
  formatRange,
  formatShare,
  formatShareBriefly,
  formatValue,
  getTimes,
  isNumber,
  nameAxis,
  sum,
} from '@/utils/python/chart-format';
import { canWrap, fitNames, wrapText } from '@/utils/python/chart-labels';
import {
  doTouch,
  getForecast,
  getLegend,
  getNotes,
  getShownEdges,
  getTicks,
  getValueTicks,
  isTargetInside,
  placeTargetLabels,
  plotColor,
  plotInk,
  type Box,
} from '@/utils/python/chart-marks';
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
import { Pointable, useWidth, type Mark, type TipEntry } from './PythonChartPointer';
import PythonHeatmap from './PythonHeatmap';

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

type Row = PythonChartData['rows'][number];

const Point = ({ cx, cy, fill }: { cx?: number; cy?: number; fill?: string }) =>
  cx == null || cy == null ? null : <circle cx={cx} cy={cy} r={4} fill={fill} />;

/** One group's counts over another's: a tint with its top drawn, so all of them show. */
const Step = ({ x = 0, y = 0, width = 0, height = 0, fill = '' }) =>
  height > 0 ? (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={fill} fillOpacity={0.18} />
      <line x1={x} x2={x + width} y1={y} y2={y} stroke={fill} strokeWidth={2.5} />
    </g>
  ) : null;

/** A part of a stacked bar. A gap sets it off from the next, unless that would hide a small one. */
const Part = ({
  isLying,
  text,
  avoid,
  ink,
  fill,
  ...bar
}: {
  isLying: boolean;
  text?: string;
  avoid: Box[];
  ink: string;
  fill?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) => {
  const [width, height] = [Math.abs(bar.width ?? 0), Math.abs(bar.height ?? 0)];
  const x = Math.min(bar.x ?? 0, (bar.x ?? 0) + (bar.width ?? 0));
  const y = Math.min(bar.y ?? 0, (bar.y ?? 0) + (bar.height ?? 0));
  const [length, thickness] = isLying ? [width, height] : [height, width];
  const drawn = length >= 4 ? length - 1.5 : Math.max(1, length);
  const inset = (length - drawn) / 2;
  const [middleX, middleY] = [x + width / 2, y + height / 2];
  const size = text ? measureText(text) : 0;
  const box = { x: middleX - size / 2, y: middleY - 7, width: size, height: 13 };
  const isTextIn =
    (isLying ? size + 8 <= drawn && thickness >= 14 : size + 4 <= thickness && drawn >= 16) &&
    !avoid.some((other) => doTouch(box, other));
  return (
    <g>
      <rect
        {...(isLying
          ? { x: x + inset, y, width: drawn, height }
          : { x, y: y + inset, width, height: drawn })}
        fill={fill}
      />
      {text && isTextIn && (
        <text
          x={middleX}
          y={middleY}
          textAnchor="middle"
          dominantBaseline="central"
          style={{ fill: ink }}>
          {text}
        </text>
      )}
    </g>
  );
};

const Boxes = ({
  rows,
  outliers = [],
  isLying,
  step,
  start,
  toPlace,
}: Pick<PythonChartData, 'rows' | 'outliers'> & {
  isLying: boolean;
  step: number;
  start: number;
  toPlace: (value: number) => number;
}) => {
  const half = Math.min(step * 0.6, 44) / 2;
  const line = (from: number, to: number, fromValue: number, toValue: number, width: number) => {
    const [a, b] = [toPlace(fromValue), toPlace(toValue)];
    const ends = isLying ? { x1: a, x2: b, y1: from, y2: to } : { x1: from, x2: to, y1: a, y2: b };
    return <line {...ends} strokeWidth={width} />;
  };
  return (
    <g stroke={plotColor(0)} aria-hidden="true">
      {rows.map(([, , , ...numbers], row) => {
        const [low, first, median, third, high] = numbers.map(Number);
        const middle = start + (row + 0.5) * step;
        const box = Math.abs(toPlace(third) - toPlace(first));
        const edge = Math.min(toPlace(third), toPlace(first));
        return (
          <g key={row}>
            {line(middle, middle, low, first, 1.5)}
            {line(middle, middle, third, high, 1.5)}
            {line(middle - half / 2, middle + half / 2, low, low, 1.5)}
            {line(middle - half / 2, middle + half / 2, high, high, 1.5)}
            <rect
              {...(isLying
                ? { x: edge, width: box, y: middle - half, height: half * 2 }
                : { y: edge, height: box, x: middle - half, width: half * 2 })}
              rx={3}
              fill={plotColor(0)}
              fillOpacity={0.22}
              strokeWidth={1.5}
            />
            {line(middle - half, middle + half, median, median, 3)}
          </g>
        );
      })}
      {outliers.map(([row, value], key) => {
        const middle = start + (row + 0.5) * step;
        return (
          <circle
            key={key}
            cx={isLying ? toPlace(value) : middle}
            cy={isLying ? middle : toPlace(value)}
            r={2.5}
            fill={plotColor(0)}
            fillOpacity={0.35}
            strokeOpacity={0.7}
          />
        );
      })}
    </g>
  );
};

/** The numbers under a histogram: at its bins' edges, or in the middle of those around one number. */
const getEdgeLabels = (rows: Row[], bins?: ReturnType<typeof createBinFormat>) => {
  if (!bins) return { edges: [], texts: [] };
  const edges = bins.isWhole
    ? rows.map(([from]) => Number(from) + 0.5)
    : [Number(rows[0][0]), ...rows.map(([, to]) => Number(to))];
  return { edges, texts: edges.map(bins.edge) };
};

const Drawing = ({ chart, width }: { chart: PythonChartData; width: number }) => {
  const { kind, title, x, series, rows, band, outliers } = chart;
  const targets = (chart.targets ?? []).filter(({ value }) => isTargetInside(chart, value));
  const isHistogram = kind === 'histogram';
  const isBox = kind === 'box';
  const isScatter = kind === 'scatter';
  const isLine = kind === 'line' || kind === 'area';
  const isShare = kind === 'stacked100';
  const isStacked = kind === 'stacked' || isShare;
  const isBars = kind === 'bar' || kind === 'barh' || isStacked;
  const isBanded = isBars || isBox || isHistogram;

  // Series get keys of the app's own: their names come from the data and would end up in CSS.
  const keys = series.map((_, at) => `s${at}`);
  const config: ChartConfig = Object.fromEntries(
    series.map((name, at) => [keys[at], { label: name, color: plotColor(at) }])
  );
  const color = (key: string) => `var(--color-${key})`;

  const units = createChartFormat(chart);
  const axisUnits = createUnitFormat(isShare ? '%' : isHistogram ? undefined : chart.unit);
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

  const barTotals =
    isBars &&
    !isShare &&
    (series.length === 1 ||
      (isStacked && rows.every((row) => row.slice(1).every((value) => Number(value) >= 0))))
      ? rows.map(([, ...values]) => (values.includes(null) ? null : sum(values)))
      : undefined;
  const totals = barTotals?.filter(isNumber) ?? [];
  const writeTotal = units.labels(totals);

  // Names are all shown: in two lines under their bars, or else beside them, with the bars lying.
  const hasNames =
    !isHistogram &&
    !isScaleAcross &&
    !labelFormat.isDates &&
    labels.some((label) => !isNumber(label) || Math.abs(label) >= MIN_ID);
  const names = labels.map(labelFormat.short);
  const standingTicks = getValueTicks(chart);
  const standingSide = getWidest(standingTicks.map(axisUnits.ticks(standingTicks))) + 16;
  const standingStep =
    (width - standingSide - EDGE) / (isBanded ? rows.length : Math.max(1, rows.length - 1));
  const nameRoom = Math.min(standingStep - 8, isBanded ? Infinity : 2 * standingSide);
  const canStand = !hasNames || canWrap(names, (text) => measureText(text) <= nameRoom, 2);
  const isOneBarEach = isStacked || isBox || series.length === 1;
  const tightestRow = isOneBarEach ? 16 : series.length * 6 + 6;
  const isLying =
    kind === 'barh' ||
    ((isBars || isBox) && !canStand && rows.length * tightestRow <= MAX_LYING_HEIGHT);

  // The first one reaches as far to the left of its mark as the axis beside it.
  const thinnedRoom = Math.min(MAX_THINNED_NAME, 2 * standingSide);
  const every =
    canStand || isLying || nameRoom >= MIN_CUT_NAME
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
    const usualRow = isStacked || isBox ? 28 : series.length * 14 + 12;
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

  const measure = series.length === 1 && series[0] !== 'value' ? series[0] : undefined;
  const valueTitle = axisUnits.title(
    nameAxis(chart, chart.yTitle || (isShare ? undefined : measure))
  );
  const labelTitle = nameAxis(
    chart,
    chart.xTitle || (isHistogram || (isNumberAcross && x !== 'index') ? x : undefined)
  );
  const labelTitleShown = isHistogram ? createUnitFormat(chart.unit).title(labelTitle) : labelTitle;
  const [leftTitle, bottomTitle] = isLying
    ? [labelTitleShown, valueTitle]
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

  const areTotalsShown =
    totals.length > 0 && rows.length <= (isLying ? MAX_LABELED_LYING_BARS : MAX_LABELED_BARS);
  const areTargetsAcross = isLying || isHistogram;
  const margin = {
    top:
      8 +
      (leftTitle ? TITLE_ROOM : 0) +
      (areTotalsShown && !isLying ? 10 : 0) +
      (areTargetsAcross ? targets.length * TARGET_ROOM : 0),
    right:
      isLying && areTotalsShown
        ? Math.max(EDGE, getWidest(totals.map(writeTotal)) + 10)
        : hasNames && (!isBanded || every > 1)
          ? Math.max(EDGE, widestName / 2)
          : Math.max(EDGE, measureText(lastLabel) / 2),
    bottom: bottomTitle ? TITLE_ROOM : 0,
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
  const ticks = isLying
    ? fitTicks((most) => getValueTicks(chart, most), axisUnits.ticks)
    : standingTicks;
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
  const toY = (value: number) => plot.y + plot.height * (1 - getPosition(value));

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
    return plot.x + plot.width * (from === to ? 0.5 : (place / 2 - from / 2) / (to / 2 - from / 2));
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
          const value = numbers[column];
          return [key, isShare && value !== null ? (Number(value) / (total || 1)) * 100 : value];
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
    (key: string, column: number, showsAll: boolean) =>
    ({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
      cy != null && index !== undefined && (showsAll || isAlone(data[index].at, column)) ? (
        <circle key={index} cx={cx} cy={cy} r={3} fill={color(key)} />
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
        const text = writeTotal(total);
        const size = measureText(text);
        // Beside a negative bar's end there is only the axis, so its label is across the zero line.
        const end = Math.max(0, total);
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
    tickFormatter: axisUnits.ticks(ticks),
  };
  const axes = isLying ? (
    <>
      <CartesianGrid horizontal={false} />
      <XAxis {...valueAxis} height={axisHeight} />
      <YAxis {...labelAxis} type="category" width={side} tick={nameTick} interval={0} />
    </>
  ) : (
    <>
      <CartesianGrid vertical={false} />
      <XAxis
        {...labelAxis}
        tick={hasNames ? nameTick : !isHistogram}
        type={isScaleAcross ? 'number' : 'category'}
        domain={isScaleAcross ? acrossExtent : undefined}
        ticks={times ?? acrossTicks}
        interval={times ? 'preserveStartEnd' : acrossTicks ? 0 : labelEvery - 1}
        height={axisHeight}
        tickMargin={8}
        minTickGap={8}
      />
      <YAxis {...valueAxis} width={side} />
    </>
  );

  const items = isScatter
    ? rows
        .flatMap(([, ...values], at) =>
          values.flatMap((value, column) =>
            isNumber(value) && labels[at] !== null
              ? [{ at, column, x: centers[at], y: toY(value) }]
              : []
          )
        )
        .sort((a, b) => a.x - b.x || a.column - b.column || b.y - a.y)
    : data.map(({ at }) => ({ at, column: 0, x: centers[at], y: 0 }));
  const find = (pointX: number, pointY: number) => {
    const isInside = isLying
      ? pointY >= plot.y && pointY <= plot.y + plot.height
      : pointX >= plot.x - 8 && pointY >= 0;
    if (!isInside) return undefined;
    const place = isLying ? pointY : pointX;
    let nearest: number | undefined;
    let least = isScatter ? POINT_REACH : Infinity;
    items.forEach((item, at) => {
      const away = isScatter
        ? Math.hypot(item.x - pointX, item.y - pointY)
        : Math.abs(item.x - place);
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
      return {
        title: '',
        entries: [
          { label: chart.xTitle || x, value: labelFormat.full(row[0]) },
          { label: series[column], value: units.value(numbers[column]), color: plotColor(column) },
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
      const written = isHistogram ? formatValue(value) : units.value(value);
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
    const { at, column, x, y } = items[item];
    const entries = getEntries(at, column);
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

  const shared = {
    accessibilityLayer: false,
    role: 'application',
    tabIndex: 0,
    'aria-label': `${title || 'Chart'}, ${chartNames[kind].toLowerCase()}. Use the arrow keys to read its values.`,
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
        <AxisTitles left={leftTitle} bottom={bottomTitle} {...{ plot, width, height }} />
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
          {isBanded ? (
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
                  fill={isBox ? 'transparent' : color(key)}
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
                  dot={createDot(key, column, rows.length <= MAX_DOTS)}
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
                  dot={createDot(key, column, false)}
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
                  shape={<Point />}
                  isAnimationActive={false}
                />
              ))}
              {over}
            </ScatterChart>
          )}
        </ChartContainer>
      </Pointable>
      <Legend entries={getLegend(chart)} />
      <Notes notes={getNotes(chart, { ticks, hidesNames: every > 1 })} />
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
        ) : !width ? null : chart.kind === 'heatmap' ? (
          <PythonHeatmap chart={chart} width={width} />
        ) : (
          <Drawing chart={chart} width={width} />
        )}
      </div>
    </div>
  );
};

// Its layout measures every name, which the text streaming in after it needn't repeat.
export default memo(PythonChart);
