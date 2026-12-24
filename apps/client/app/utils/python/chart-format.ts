import type { PythonChart } from 'utils';

import { getRunningTotals } from './chart-parts';

/*
 * How a chart's numbers and labels read, the same in its axes, its tooltip and its table.
 */

export const chartNames: Record<PythonChart['kind'], string> = {
  bar: 'Bar chart',
  barh: 'Bar chart',
  stacked: 'Stacked bar chart',
  stacked100: 'Stacked bar chart of shares',
  line: 'Line chart',
  area: 'Area chart',
  scatter: 'Scatter chart',
  histogram: 'Histogram',
  box: 'Box plot',
  heatmap: 'Heatmap',
  combo: 'Bar and line chart',
  waterfall: 'Waterfall chart',
  treemap: 'Treemap',
  sankey: 'Flow chart',
  pie: 'Pie chart',
};

export const getChartName = ({ kind, size }: Pick<PythonChart, 'kind' | 'size'>) =>
  size === undefined ? chartNames[kind] : 'Bubble chart';

/** Numbers too large or small for their digits to be written out are given as powers of ten. */
const numberFormat = (options: Intl.NumberFormatOptions, digits = 4) => {
  const usual = new Intl.NumberFormat(undefined, options);
  const scientific = new Intl.NumberFormat(undefined, {
    notation: 'scientific',
    maximumSignificantDigits: digits,
  });
  const format = (value: number) => {
    const size = Math.abs(value);
    return (size >= 1e15 || (size > 0 && size < 1e-6) ? scientific : usual).format(value);
  };
  return { format };
};

const compact = numberFormat({ notation: 'compact', maximumFractionDigits: 1 });
const share = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const wholeShare = new Intl.NumberFormat(undefined, { style: 'percent' });
const whole = numberFormat({ maximumFractionDigits: 0 });
const brief = numberFormat({ notation: 'compact', maximumSignificantDigits: 3 });

/** By then all the digits that `readsTrue` compares are written out. */
const MAX_MORE_DIGITS = 13;

type NumberFormat = (value: number) => string;
type Grouping = Intl.NumberFormatOptions['useGrouping'];

export const isNumber = (value: unknown): value is number => typeof value === 'number';

/**
 * Whether a format keeps what tells the numbers apart: those further apart than a hundredth of
 * their range read differently, and none reads as a whole number it only comes close to.
 */
const readsTrue = (values: number[], format: NumberFormat, wholes: number[] = []) => {
  // Without what sums leave in the last digits, such as 0.30000000000000004.
  const clean = values.map((value) =>
    Number.isInteger(value) ? value : Number(value.toPrecision(12))
  );
  const sorted = [...new Set(clean)].sort((a, b) => a - b);
  const texts = sorted.map(format);
  const wholeTexts = new Set([...sorted.filter(Number.isInteger), ...wholes].map(format));
  const least = (sorted[sorted.length - 1] / 100 - sorted[0] / 100) * (1 - 1e-9);
  let start = 0;
  return sorted.every((value, at) => {
    if (texts[at] !== texts[start]) start = at;
    if (at > start && value - sorted[start] >= least) return false;
    return Number.isInteger(value) || !wholeTexts.has(texts[at]);
  });
};

const pickFormat = (formats: NumberFormat[], values: number[], wholes?: number[]) =>
  formats.find((format) => readsTrue(values, format, wholes));

/** Fewer decimals the larger a number is, with some to spare for numbers close to each other. */
const createDigits = (more: number, isMoney: boolean, useGrouping?: Grouping): NumberFormat => {
  const withDecimals = (digits: number, least = 0) =>
    numberFormat(
      { minimumFractionDigits: least, maximumFractionDigits: digits + more, useGrouping },
      4 + more
    );
  const [large, usual, money] = [withDecimals(1), withDecimals(2), withDecimals(2, 2)];
  const small = numberFormat({ maximumSignificantDigits: 3 + more, useGrouping }, 4 + more);
  return (value) => {
    const size = Math.abs(value);
    if (Number.isInteger(value)) return usual.format(value);
    if (isMoney && size >= 0.01) return money.format(value);
    return (size < 1 ? small : size < 100 ? usual : large).format(value);
  };
};

const createValueFormat = (
  values: number[],
  isMoney = false,
  wholes?: number[],
  grouping?: Grouping
) => {
  for (let more = 0; ; more += 1) {
    const format = createDigits(more, isMoney, grouping);
    if (more === MAX_MORE_DIGITS || readsTrue(values, format, wholes)) return format;
  }
};

const formatAlone = createDigits(0, false);

export const formatValue = (value: unknown) =>
  isNumber(value) ? formatAlone(value) : `${value ?? '-'}`;

/** How many digits these numbers need to stand clearly apart, each close to where it belongs. */
const countDigits = (values: number[]) => {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const slack = sorted.reduce(
    (least, value, at) => (at ? Math.min(least, (value - sorted[at - 1]) / 100) : least),
    sorted.length > 1 ? Infinity : Math.abs(sorted[0] ?? 0) * 1e-12
  );
  for (let digits = 1; ; digits += 1) {
    const isClose = (value: number) => Math.abs(Number(value.toPrecision(digits)) - value) <= slack;
    if (digits === 17 || sorted.every(isClose)) return digits;
  }
};

/** In one style for all of them, shortened when one reaches `shortFrom` and none loses digits. */
const createPlaceFormatFrom = (shortFrom: number, useGrouping?: Grouping) => (places: number[]) => {
  const digits = countDigits(places);
  const isShort = digits <= 4 && places.some((place) => Math.abs(place) >= shortFrom);
  const [notation, most] = isShort
    ? (['compact', digits] as const)
    : [undefined, Math.max(6, digits)];
  return numberFormat(
    { notation, maximumSignificantDigits: most, useGrouping },
    Math.max(4, digits)
  ).format;
};

const createTickFormat = createPlaceFormatFrom(10_000);
/** For numbers in thousands, which would read as $10Kk. */
const createFullTickFormat = createPlaceFormatFrom(Infinity);
/** For numbers that say where something is, such as years. Ungrouped below 10,000. */
export const createPlaceFormat = createPlaceFormatFrom(1e6, 'min2');
const createEdgeFormat = createPlaceFormatFrom(Infinity, 'min2');

/** A part never reads as nothing, or as all of it, unless it is. */
const createShareFormat =
  (format: Intl.NumberFormat, least: number) => (value: number, total: number) => {
    const text = format.format(total ? value / total : 0);
    if (value && text === format.format(0)) return `<${format.format(least)}`;
    return value !== total && text === format.format(1) ? `>${format.format(1 - least)}` : text;
  };
export const formatShare = createShareFormat(share, 0.001);
/** For inside the parts of narrow bars. */
export const formatShareBriefly = createShareFormat(wholeShare, 0.01);

export const formatRange = (low: string, high: string) => `${low} to ${high}`;

/** Short enough to stand on a bar. */
const formatFullLabel = (value: number) => (Math.abs(value) >= 100 ? whole : brief).format(value);
const formatLabel = (value: number) =>
  Math.abs(value) >= 10_000 ? compact.format(value) : formatFullLabel(value);

/** So 99.96% never reads as all of it. */
const getWholes = (unit: string | undefined, values: number[]) =>
  unit?.startsWith('%') && values.some((value) => value > 99 && value < 100) ? [100] : [];

/** One style for all of a heatmap's cells, or nothing when none that fits a cell reads true. */
export const createCellFormat = (values: number[], isCorrelation: boolean, unit?: string) => {
  const size = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const fixed = (digits: number) =>
    numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format;
  const short = (digits: number) =>
    numberFormat({ notation: 'compact', maximumFractionDigits: digits }).format;
  const first =
    !isCorrelation && (values.every(Number.isInteger) || size >= 100)
      ? 0
      : isCorrelation || size < 10
        ? 2
        : 1;
  const formats = [
    ...(size >= 10_000 ? [short(1), short(2)] : []),
    ...[0, 1, 2].map((more) => fixed(first + more)),
    numberFormat({ maximumSignificantDigits: 3 }).format,
  ];
  return pickFormat(formats, values, getWholes(unit, values));
};

const spaceWords = (text: string) => ` ${text.replace(/[^\p{L}\p{N}\p{S}%‰]+/gu, ' ').trim()} `;

export const nameWithUnit = (name: string, unit = '') =>
  !unit || spaceWords(name).toLowerCase().includes(spaceWords(unit).toLowerCase())
    ? name
    : name
      ? `${name} (${unit})`
      : unit;

/**
 * Numbers with their unit. Only short ones fit on an axis, so others go into its title. Given all
 * of a chart's numbers, those that differ also read differently.
 */
export const createUnitFormat = (unit = '', values: number[] = []) => {
  // Amounts can be in thousands or millions, as in $k.
  const [, money, scale = ''] =
    /^([A-Z]{0,3}\p{Sc})\s?([kKbB]|[mM]{1,2}|[mbt]n)?$/u.exec(unit) ?? [];
  const isShort = money !== undefined || /^[%‰°]/.test(unit);
  const write = (text: string) =>
    money !== undefined
      ? `${text.replace(/^-?/, (sign) => `${sign}${money}`)}${scale}`
      : `${text}${isShort ? '' : ' '}${unit}`;
  const format = createValueFormat(values, money !== undefined && !scale, getWholes(unit, values));
  return {
    value: (value: unknown) =>
      !isNumber(value) ? formatValue(value) : unit ? write(format(value)) : format(value),
    ticks: (ticks: number[]) => {
      const format = (scale ? createFullTickFormat : createTickFormat)(ticks);
      return (value: number) => (isShort ? write(format(value)) : format(value));
    },
    /**
     * For the numbers given, which stand on bars of their own. $12,340k would rarely fit there, so
     * its unit is left to the axis.
     */
    labels: (shown: number[]) => {
      const short = pickFormat([scale ? formatFullLabel : formatLabel], shown) ?? format;
      return (value: number) => (isShort && !scale ? write(short(value)) : short(value));
    },
    title: (name = '') => (isShort ? name : nameWithUnit(name, unit)),
  };
};

const isWholeBin = ([from, to]: PythonChart['rows'][number]) =>
  Number(to) - Number(from) === 1 && Number.isInteger(Number(from) + 0.5);

/** How a histogram's bins read. Those around one whole number each read as that number. */
export const createBinFormat = (rows: PythonChart['rows'], unit?: string) => {
  const isWhole = rows.every(isWholeBin);
  const edges = rows.flatMap(([from, to]) => (isWhole ? [Number(from) + 0.5] : [from, to]));
  const format = unit
    ? createUnitFormat(unit, edges.map(Number)).value
    : createEdgeFormat(edges.map(Number));
  const write = (value: unknown) => format(Number(value));
  return {
    isWhole,
    edge: write,
    bin: ([from, to]: PythonChart['rows'][number]) =>
      isWhole ? write(Number(from) + 0.5) : formatRange(write(from), write(to)),
  };
};

const isoDate =
  /^(?:((?:19|20)\d\d-\d\d)|(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d)(?::(\d\d(?:\.\d+)?))?(?:(Z)|([+-]\d\d):?(\d\d))?)?)$/;

/** A day, or a whole month, with its time of day if it has one, and the moment it stands for. */
const parseDate = (label: unknown) => {
  const match = typeof label === 'string' ? isoDate.exec(label) : null;
  if (!match) return undefined;
  const [, month, date, time, seconds = '0', , hours = '+00', minutes = '00'] = match;
  const day = month ?? date;
  const start = Date.parse(time ? `${day}T${time}Z` : day);
  const offset = Number(hours) * 60 + Number(`${hours[0]}${minutes}`);
  return Number.isNaN(start)
    ? undefined
    : {
        day,
        time,
        seconds: Number(seconds) ? seconds : '',
        offset: match[5] || match[6] ? `${hours}:${minutes}` : '',
        moment: start + Number(seconds) * 1000 - offset * 60_000,
      };
};

/** Written as the data has it, so no time zone moves it. */
const dateFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' });
  return (day: string) => format.format(new Date(day));
};

const uniqueCount = (values: string[]) => new Set(values).size;

/** Years such as 2009-10 and 2010-11, which run over two, would otherwise read as months. */
const isYearPair = (label: unknown) => {
  const [, from, to] = /^(\d{4})-(\d\d)$/.exec(`${label}`) ?? [];
  return from !== undefined && (Number(from) + 1) % 100 === Number(to);
};

const parseDates = (labels: readonly unknown[]) => {
  if (labels.every(isYearPair)) return undefined;
  const dates = labels.flatMap((label) => parseDate(label) ?? []);
  return dates.length && dates.length === labels.length ? dates : undefined;
};

/** Whether each is a month of its own: the month itself, its first day or its last. */
const areMonths = (days: string[]) => {
  const isLast = (day: string) => {
    const next = new Date(day);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.getUTCDate() === 1;
  };
  return (
    (days.every((day) => day.length === 7) ||
      (days.length > 1 && (days.every((day) => day.endsWith('-01')) || days.every(isLast)))) &&
    uniqueCount(days.map((day) => day.slice(0, 7))) === uniqueCount(days)
  );
};

/**
 * Where dates belong on a time axis, when their gaps differ enough to matter. Even ones, months
 * included, are left to an axis with a step for each.
 */
export const getTimes = (labels: readonly unknown[]) => {
  const dates = parseDates(labels);
  if (!dates || dates.length < 3) return undefined;
  const times = dates.map(({ moment }) => moment);
  const gaps = times.slice(1).map((time, at) => time - times[at]);
  const smallest = Math.min(...gaps);
  return smallest > 0 && Math.max(...gaps) > smallest * 1.5 ? times : undefined;
};

const BLANK = '(blank)';

/** `full` tells everything, and `short` is for an axis: a date there leaves out what all share. */
export const createLabelFormat = (labels: readonly unknown[], isMeasured = false) => {
  const present = labels.filter((label) => label !== null && label !== undefined);
  const dates = parseDates(present);

  if (dates) {
    const days = dates.map(({ day }) => day);
    const years = days.map((day) => day.slice(0, 4));
    const hasTimes = dates.some(({ time }) => time);
    const hasSeconds = dates.some(({ seconds }) => seconds);
    // The same hour comes twice when clocks go back.
    const hasOffsets = uniqueCount(dates.map(({ offset }) => offset)) > 1;
    const isOneDay = hasTimes && uniqueCount(days) === 1;
    const isOneYear = uniqueCount(years) === 1;
    const isMonths = !hasTimes && areMonths(days);
    const isYears =
      isMonths &&
      days.length > 1 &&
      uniqueCount(years) === days.length &&
      (days.every((day) => day.endsWith('-01-01')) || days.every((day) => day.endsWith('-12-31')));
    const month = dateFormat({ month: 'short', year: 'numeric' });
    const wholeDay = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });
    const year = (day: string) => day.slice(0, 4);
    const full = isYears ? year : isMonths ? month : wholeDay;
    const short = isYears
      ? year
      : isMonths
        ? isOneYear && days.length > 1
          ? dateFormat({ month: 'short' })
          : month
        : isOneYear
          ? dateFormat({ day: 'numeric', month: 'short' })
          : full;
    const write = (label: unknown, format: (day: string) => string, onlyTime = false) => {
      const date = parseDate(label);
      if (!date) return BLANK;
      const seconds = hasSeconds ? `:${date.seconds || '00'}` : '';
      const time = hasTimes ? `${date.time ?? '00:00'}${seconds}` : '';
      const offset = hasOffsets && format === full ? ` ${date.offset}` : '';
      return onlyTime ? time : [format(date.day), `${time}${offset}`].filter(Boolean).join(', ');
    };
    return {
      isDates: true,
      full: (label: unknown) => write(label, full),
      short: (label: unknown) => write(label, short, isOneDay),
    };
  }

  // A plain number here is often a year or an ID, so it is not grouped as an amount would be.
  const format = createValueFormat(present.filter(isNumber), false, [], 'min2');
  const full = (label: unknown) =>
    !isNumber(label)
      ? `${label ?? ''}`.trim() || BLANK
      : Number.isInteger(label) && !isMeasured
        ? `${label}`
        : format(label);
  return { isDates: false, full, short: full };
};

export const sum = (values: readonly unknown[]) =>
  values.reduce<number>((total, value) => total + (typeof value === 'number' ? value : 0), 0);

/** Whether the parts of a whole are percentages already, so a share of their sum would only confuse. */
export const areShares = ({ kind, unit = '', rows }: PythonChart) =>
  /^(%|percent)/i.test(unit) &&
  (kind === 'treemap' || Math.abs(sum(rows.map(([, value]) => value)) - 100) < 1.0001);

/** How a chart's own numbers read, and its targets among them. */
export const createChartFormat = (chart: PythonChart) => {
  const { kind, unit, series, rows, targets = [], lines: drawnLines, totals, size } = chart;
  const isShare = kind === 'stacked100';
  const hasOwnScale = drawnLines?.unit !== undefined;
  const sizeAt = series.length + 1;
  const end = hasOwnScale ? drawnLines.from + 1 : size === undefined ? undefined : sizeAt;
  // Counts of a histogram's bins and a box's values are not in the chart's unit.
  const measured =
    kind === 'histogram'
      ? rows.flatMap((row) => row.slice(0, 2))
      : rows.flatMap((row) => row.slice(kind === 'box' ? 2 : 1, end));
  if (kind === 'waterfall') measured.push(...getRunningTotals(rows, totals));
  const lines = targets.map(({ value }) => value);
  const units = createUnitFormat(unit, [...measured, ...(isShare ? [] : lines)].filter(isNumber));
  const ownUnits =
    hasOwnScale &&
    createUnitFormat(drawnLines.unit, rows.flatMap((row) => row.slice(end)).filter(isNumber));
  return {
    ...units,
    // Bars stacked to 100% are measured in percent, whatever unit their numbers have.
    target: isShare ? createUnitFormat('%', lines).value : units.value,
    /** The numbers of one series: a combo's lines can have a unit of their own. */
    of: (column: number) => (ownUnits && column >= drawnLines.from ? ownUnits : units).value,
    change: (value: unknown) => `${Number(value) > 0 ? '+' : ''}${units.value(value)}`,
    ownUnits: ownUnits || undefined,
    size: createUnitFormat('', rows.map((row) => row[sizeAt]).filter(isNumber)).value,
  };
};

/** How the names at each end of a row read: a sankey's are the same names on both sides. */
export const createNameFormats = ({ kind, rows, text }: PythonChart) => {
  const labels = rows.map(([label]) => label);
  const texts = text === undefined ? [] : rows.map((row) => row[row.length - 1]);
  const all = kind === 'sankey' ? [...labels, ...texts] : undefined;
  return {
    labels: createLabelFormat(all ?? labels, kind === 'scatter'),
    texts: createLabelFormat(all ?? texts),
  };
};

export type StepType = 'total' | 'rise' | 'fall' | 'same';
export const stepNames: Record<StepType, string> = {
  total: 'Total',
  rise: 'Increase',
  fall: 'Decrease',
  same: 'No change',
};
export const getStepType = ({ rows, totals }: PythonChart, at: number): StepType => {
  const change = Number(rows[at][1]);
  return totals?.includes(at) ? 'total' : change > 0 ? 'rise' : change < 0 ? 'fall' : 'same';
};
export const SO_FAR = 'Total so far';

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** An axis is not named when that would only repeat the chart's title. */
export const nameAxis = ({ title }: Pick<PythonChart, 'title'>, name = '') =>
  sameText(title, name) ? '' : name;

/** In plain words, from the lowest up. */
export const boxNames = {
  count: 'Number of values',
  lowest: 'Lowest',
  low: 'Usual lowest',
  first: '25% are below',
  median: 'Median',
  third: '75% are below',
  high: 'Usual highest',
  highest: 'Highest',
};

/**
 * A chart's data as a table: written with `format` for "Show data", and raw under `rawHead`, which
 * names the units and statistics, for files.
 */
export const getChartTable = (chart: PythonChart) => {
  const { kind, x, xTitle, yTitle, series, rows, band, unit, targets = [] } = chart;
  const { lines, totals, size, text } = chart;
  const units = createChartFormat(chart);
  const { labels, texts } = createNameFormats(chart);
  const label = (value: unknown) =>
    value === null && kind === 'scatter' ? '-' : labels.full(value);
  const columns = band ? [...series, band.low, band.high] : series;
  const notes = targets.map(({ label, value }) => `${label}: ${units.target(value)}`);
  type Format = (value: unknown, column: number, row: PythonChart['rows'][number]) => string;
  const inUnit = (names: string[]) => names.map((name) => nameWithUnit(name, unit));
  const [first, ...others] = [xTitle || x, ...columns];
  const table = (
    format: Format,
    head = [first, ...others],
    rawHead = [head[0], ...inUnit(head.slice(1))],
    body = rows,
    /** How many columns at the start hold names. */
    names = 1
  ) => ({ head, rawHead, rows: body, format, notes, names });

  switch (kind) {
    case 'histogram': {
      const bins = createBinFormat(rows, unit);
      const edges = bins.isWhole ? [first || 'Value'] : [`${first || 'Value'}, from`, 'To below'];
      return table(
        (value, column) => (column < edges.length ? bins.edge(value) : formatValue(value)),
        [...edges, ...series],
        [...inUnit(edges), ...series],
        bins.isWhole ? rows.map(([from, , ...counts]) => [Number(from) + 0.5, ...counts]) : rows
      );
    }
    case 'box': {
      const group = first || 'Group';
      const statistics = [
        'Minimum',
        'Lower whisker',
        'First quartile',
        'Median',
        'Third quartile',
        'Upper whisker',
        'Maximum',
      ];
      return table(
        (value, column) =>
          column === 0 ? label(value) : column === 1 ? formatValue(value) : units.value(value),
        [group, ...Object.values(boxNames)],
        [group, 'Count', ...inUnit(statistics)]
      );
    }
    case 'heatmap':
      return table(
        (value, column) => (column ? units.value(value) : label(value)),
        [yTitle || x, ...series.map(createLabelFormat(series).full)]
      );
    case 'stacked100':
      return table((value, column, [, ...values]) =>
        column === 0
          ? label(value)
          : value === null
            ? '-'
            : `${units.value(value)} (${formatShare(Number(value), sum(values))})`
      );
    case 'waterfall': {
      const soFar = getRunningTotals(rows, totals);
      const types = rows.map((_, at) => stepNames[getStepType(chart, at)]);
      return table(
        (value, column, [, type]) =>
          column === 0
            ? label(value)
            : column === 1
              ? `${value}`
              : column === 2 && type !== stepNames.total
                ? units.change(value)
                : units.value(value),
        [first, 'Type', ...others, SO_FAR],
        [first, 'Type', ...inUnit([...others, SO_FAR])],
        rows.map(([name, value], at) => [name, types[at], value, soFar[at]]),
        2
      );
    }
    case 'treemap':
    case 'pie':
    case 'sankey': {
      const hasText = text !== undefined;
      const whole = sum(rows.map(([, value]) => value));
      const amount = (value: unknown) =>
        !isNumber(value)
          ? '-'
          : kind === 'sankey' || areShares(chart)
            ? units.value(value)
            : `${units.value(value)} (${formatShare(value, whole)})`;
      // A group stands before what is in it, and where a flow goes after where it comes from.
      const isGrouped = hasText && kind === 'treemap';
      const names = !hasText ? [first] : isGrouped ? [text, first] : [first, text];
      return table(
        (value, column) =>
          column >= names.length
            ? amount(value)
            : (column === (isGrouped ? 0 : 1) ? texts : labels).full(value),
        [...names, ...others],
        [...names, ...inUnit(others)],
        hasText
          ? rows.map(([name, value, other]) =>
              isGrouped ? [other, name, value] : [name, other, value]
            )
          : rows,
        names.length
      );
    }
    default: {
      const hasNames = text !== undefined;
      const names = hasNames ? [text] : [];
      const unitOf = (at: number) => (lines && at >= lines.from ? (lines.unit ?? unit) : unit);
      const sizes = size === undefined ? [] : [size];
      return table(
        (value, column) => {
          const at = column - names.length;
          if (at < 0) return texts.full(value);
          if (at === 0) return label(value);
          return at > columns.length ? units.size(value) : units.of(at - 1)(value);
        },
        [...names, first, ...others, ...sizes],
        [...names, first, ...others.map((name, at) => nameWithUnit(name, unitOf(at))), ...sizes],
        hasNames ? rows.map((row) => [row[row.length - 1], ...row.slice(0, -1)]) : rows
      );
    }
  }
};
