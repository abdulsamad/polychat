/*
 * What each column holds and what looks odd in it. The rules lean towards silence: a finding that
 * is wrong costs more trust than one that is missed. They are listed in docs/agents/files.md.
 */
import {
  DATE_MARK,
  ERROR_MARK,
  isMissing,
  BYTES_CELL,
  LIST_MARK,
  NUMBER_MARK,
  type Cell,
  type Column,
  type Table,
} from './parse';
import type {
  Bin,
  ColumnSummary,
  ColumnType,
  DataCheck,
  Example,
  Finding,
  FindingItem,
  FindingKind,
  NumberSummary,
} from './types';
import {
  isAmountName,
  isCodeName,
  isPeriodName,
  isPhoneName,
  isPlaceName,
  isScaleName,
  isYearName,
} from './names';
import { findingKinds } from './findings';
import { findEndRows, type EndRow } from './totals';
import {
  formatDecimals,
  cleanText,
  foldText,
  getCurrency,
  isGarbled,
  isMissingWord,
  isPlaceholder,
  isSheetError,
  readValue,
  type DateReading,
  type NumberReading,
  type Reading,
} from './values';

/** The share of values that settles a column's type. The rest are then the odd ones. */
const MAIN_SHARE = 0.8;
const MIN_FOR_FAR_OFF = 12;
const MAX_FAR_OFF_SHARE = 0.02;
const BINS = 12;
const DAY = 86_400_000;

interface Value {
  cell: Exclude<Cell, undefined>;
  count: number;
  /** The first row it is in. */
  row: number;
}

const getText = (cell: Cell) =>
  typeof cell === 'string' && cell.charCodeAt(0) < 4
    ? cell.slice(1)
    : typeof cell === 'number'
      ? String(cell).replace('Infinity', 'inf')
      : String(cell ?? '');

const toExample = ({ cell, count, row }: Value, table: Table): Example => ({
  text: cleanText(getText(cell)) || (typeof cell === 'string' && cell ? '(spaces)' : ''),
  row: table.getRowNumber(row),
  count,
});

const sum = (values: readonly { count: number }[]) =>
  values.reduce((total, { count }) => total + count, 0);

const byCount = (a: Value, b: Value) => b.count - a.count || a.row - b.row;

const makeItem = (values: Value[], table: Table, column?: string): FindingItem => ({
  column,
  count: sum(values),
  examples: [...values]
    .sort(byCount)
    .slice(0, 3)
    .map((value) => toExample(value, table)),
});

/** Each different cell once, and which of them every row has. Empty cells are -1. */
const findValues = (cells: readonly Cell[]) => {
  const places = new Map<Cell, number>();
  const values: Value[] = [];
  const ids = new Int32Array(cells.length);
  for (let row = 0; row < cells.length; row += 1) {
    const cell = cells[row];
    if (cell === undefined) {
      ids[row] = -1;
      continue;
    }
    let id = places.get(cell);
    if (id === undefined) {
      id = values.length;
      values.push({ cell, count: 0, row });
      places.set(cell, id);
    }
    values[id].count += 1;
    ids[row] = id;
  }
  return { values, ids };
};

/** One column after its cells were counted, before the file as a whole has been looked at. */
const countColumn = (column: Column, table: Table) => {
  const found = findValues(column.cells);
  const values: Value[] = [];
  const errors: Value[] = [];
  const words: Value[] = [];
  const places = found.values.map((value) => {
    if (!isMissing(value.cell, table.source)) return values.push(value) - 1;
    if (typeof value.cell === 'string' && value.cell.startsWith(ERROR_MARK)) errors.push(value);
    else words.push(value);
    return -1;
  });
  const ids =
    values.length === found.values.length
      ? found.ids
      : found.ids.map((id) => (id < 0 ? id : places[id]));
  const missing = column.cells.length - sum(values);

  const readings = values.map(({ cell }): Reading => {
    if (typeof cell === 'number') {
      return { kind: 'number', style: 'plain', point: cell, comma: cell };
    }
    if (typeof cell === 'string' && cell.startsWith(NUMBER_MARK)) {
      const number = Number(cell.slice(1));
      return { kind: 'number', style: 'plain', point: number, comma: number };
    }
    if (typeof cell === 'boolean') return { kind: 'yes-no' };
    if (cell.startsWith(DATE_MARK)) {
      const reading = readValue(cell.slice(1));
      return reading.kind === 'date' ? reading : { kind: 'time' };
    }
    return readValue(cell);
  });
  return { column, values, readings, ids, missing, errors, words };
};

type Counted = ReturnType<typeof countColumn>;

const countReadings = <T extends Reading['kind']>(
  { values, readings }: Counted,
  kind: T,
  test: (reading: Extract<Reading, { kind: T }>) => unknown
) =>
  values.reduce((total, { count }, at) => {
    const reading = readings[at];
    return reading.kind === kind && test(reading as Extract<Reading, { kind: T }>)
      ? total + count
      : total;
  }, 0);

/** What the file as a whole shows, for columns that could be read two ways. */
interface FileHabits {
  usesComma: boolean;
  usesPoint: boolean;
  /** Commas separate its cells, so a number's own comma can't be for decimals unless quoted. */
  isCommaSeparated: boolean;
  dayFirst: boolean;
  monthFirst: boolean;
}

/** Whether a column can only mean commas for decimals, or only points. */
const findDecimalMark = (counted: Counted) => {
  const comma = countReadings(
    counted,
    'number',
    (reading) => reading.point === undefined && reading.comma !== undefined
  );
  const point = countReadings(
    counted,
    'number',
    (reading) => reading.comma === undefined && reading.point !== undefined
  );
  return comma > point ? 'comma' : point ? 'point' : undefined;
};

const findHabits = (counted: readonly Counted[], table: Table): FileHabits => {
  const marks = counted.map(findDecimalMark);
  const has = (test: (reading: DateReading) => boolean) =>
    counted.some((column) => countReadings(column, 'date', test) > 0);
  const day = has(({ monthFirst }) => monthFirst === undefined);
  const month = has(({ dayFirst }) => dayFirst === undefined);
  return {
    usesComma: marks.includes('comma'),
    usesPoint: marks.includes('point'),
    isCommaSeparated: table.source !== 'csv' || table.separator === ',',
    dayFirst: day && !month,
    monthFirst: month && !day,
  };
};

/** How a column's numbers are read: 1.234 is one or a thousand, and sometimes nothing tells which. */
const findNumberMark = (
  counted: Counted,
  { usesComma, usesPoint, isCommaSeparated }: FileHabits
): 'comma' | 'point' | 'unclear' => {
  const own = findDecimalMark(counted);
  if (own) return own;
  const either = counted.values.flatMap(({ cell }, at) => {
    const reading = counted.readings[at];
    return reading.kind === 'number' && reading.point !== reading.comma ? [String(cell)] : [];
  });
  if (!either.length) return usesComma ? 'comma' : 'point';
  // No thousand starts with a zero.
  const small = either.find((text) => /^\D*0[.,]/.test(text));
  if (small) return small.includes(',') ? 'comma' : 'point';
  if (usesComma) return 'comma';
  if (usesPoint || isCommaSeparated) return 'point';
  // A thousand without a point beside them means that the point is for decimals.
  const hasLongPlain = counted.values.some(({ cell }) => /^[+-]?\d{4,}$/.test(String(cell).trim()));
  return hasLongPlain && either.every((text) => text.includes('.')) ? 'point' : 'unclear';
};

const createNumberReader = (mark: 'comma' | 'point' | 'unclear') =>
  mark === 'comma'
    ? ({ point, comma }: NumberReading) => comma ?? point!
    : ({ point, comma }: NumberReading) => point ?? comma!;

const groupMarks: Record<string, string> = { ',': 'a comma', '.': 'a point' };

/** Whether all the numbers in a CSV column are written one way, and which. */
const findWriting = (
  numbers: readonly { value: Value; reading: NumberReading }[],
  usesComma: boolean
) => {
  const read = createNumberReader(usesComma ? 'comma' : 'point');
  const groupPattern = usesComma ? /\d([.'\u2019\s])\d{3}/ : /\d([,'\u2019\s])\d{2,3}/;
  let group: string | undefined;
  let smallestGrouped = Number.POSITIVE_INFINITY;
  let largestPlain = 0;
  let hasBrackets = false;
  let hasMinus = false;
  let hasComma = false;
  const units = new Set<string | undefined>();
  for (const { value, reading } of numbers) {
    const text = getText(value.cell).trim();
    const number = Math.abs(read(reading));
    // A zero often goes without its sign.
    if (reading.unit || number) units.add(reading.unit);
    const found = groupPattern.exec(text)?.[1];
    if (found) {
      group = found;
      smallestGrouped = Math.min(smallestGrouped, number);
    } else largestPlain = Math.max(largestPlain, number);
    if (/^\(.*\)$/.test(text)) hasBrackets = true;
    else if (/^\D{0,4}[-\u2212]\s?\D{0,4}\d/.test(text)) hasMinus = true;
    if (usesComma && text.includes(',')) hasComma = true;
  }
  const isOneWay =
    units.size < 2 && !(hasBrackets && hasMinus) && (!group || largestPlain < smallestGrouped);
  const [unit] = units;
  return {
    isOneWay,
    group,
    writtenWith: [
      unit,
      hasComma && 'a comma for decimals',
      group &&
        `${groupMarks[group] ?? (/\s/.test(group) ? 'a space' : 'an apostrophe')} for thousands`,
      hasBrackets && 'brackets for minus',
    ].filter((part): part is string => Boolean(part)),
  };
};

const summarize = (
  sorted: Float64Array,
  isWhole: boolean,
  isFarOff: (value: number) => boolean
) => {
  const last = sorted.length - 1;
  const quantile = (share: number) => {
    const at = last * share;
    const low = sorted[Math.floor(at)];
    if (!(at % 1)) return low;
    const high = sorted[Math.ceil(at)];
    return Number.isFinite(low) ? low + (high - low) * (at % 1) : low + high;
  };
  const kept = sorted.filter((value) => Number.isFinite(value) && !isFarOff(value));
  const from = kept[0];
  const to = kept[kept.length - 1];
  const steps = to - from;
  const count = !kept.length ? 0 : steps === 0 ? 1 : isWhole && steps < BINS ? steps + 1 : BINS;
  const width = isWhole && steps < BINS ? 1 : steps / count || 1;
  const bins: Bin[] = Array.from({ length: count }, (_, at) => ({
    from: from + at * width,
    to: isWhole && width === 1 ? from + at : from + (at + 1) * width,
    count: 0,
  }));
  for (const value of kept)
    bins[Math.min(count - 1, Math.floor((value - from) / width))].count += 1;
  return {
    min: sorted[0],
    max: sorted[last],
    median: quantile(0.5),
    q1: quantile(0.25),
    q3: quantile(0.75),
    mean: sorted.reduce((total, value) => total + value / sorted.length, 0),
    bins,
    leftOut: sorted.length - kept.length,
  } satisfies NumberSummary;
};

/**
 * More than three times the middle half's width outside it. Amounts often spread by multiples, as
 * incomes do, so values above zero must also be far off on that scale. A column where many values
 * qualify simply has a wide spread.
 */
const findFarOff = (sorted: Float64Array): ((value: number) => boolean) | undefined => {
  if (sorted.length < MIN_FOR_FAR_OFF) return undefined;
  // Marks out of 5 or 10: any of them is a possible answer.
  if (sorted[0] >= 0 && sorted[sorted.length - 1] <= 10 && sorted.every(Number.isInteger))
    return undefined;
  // Zeros have no place on the scale of multiples, and say nothing about the rest.
  const above = sorted[0] >= 0 ? sorted.subarray(sorted.findIndex((value) => value > 0)) : sorted;
  const quantile = (share: number, scale?: (value: number) => number) => {
    const list = scale ? above : sorted;
    const get = (at: number) => (scale ? scale(list[at]) : list[at]);
    const at = (list.length - 1) * share;
    const low = get(Math.floor(at));
    return low + (get(Math.ceil(at)) - low) * (at % 1);
  };
  const getLimits = (scale?: (value: number) => number) => {
    const [q1, q3] = [quantile(0.25, scale), quantile(0.75, scale)];
    return { low: q1 - 3 * (q3 - q1), high: q3 + 3 * (q3 - q1), spread: q3 - q1 };
  };
  const { low, high, spread } = getLimits();
  if (!spread) return undefined;
  const byRatio = sorted[0] >= 0 ? getLimits(Math.log) : undefined;
  const isFarOff = (value: number) =>
    value < low || (value > high && (!byRatio || Math.log(value) > byRatio.high));
  const count = sorted.reduce((total, value) => total + (isFarOff(value) ? 1 : 0), 0);
  return count && count <= Math.max(1, sorted.length * MAX_FAR_OFF_SHARE) ? isFarOff : undefined;
};

const expand = (values: readonly { count: number }[], numbers: readonly number[]) => {
  const all = new Float64Array(sum(values));
  let at = 0;
  values.forEach(({ count }, index) => {
    all.fill(numbers[index], at, at + count);
    at += count;
  });
  return all.sort();
};

const styleNames = {
  'year-first': 'year first',
  numbers: 'numbers only',
  words: 'with month names',
} as const;

/** Digits after the decimal mark. A point can't be told from one for thousands here. */
const countDecimals = (text: string, usesComma: boolean) => {
  const small = /^[+-]?\d+(?:\.(\d+))?e([+-]?\d+)$/i.exec(text.trim());
  if (small) return Math.max(0, (small[1]?.length ?? 0) - Number(small[2]));
  return (usesComma ? /,(\d+)\D*$/ : /\.(\d+)\D*$/).exec(text)?.[1].length ?? 0;
};

/** The decimals to show: those the column has, but of many only what keeps its numbers apart. */
const getShownDecimals = (
  decimals: number,
  { min, q1, median, q3, max }: NonNullable<ColumnSummary['numbers']>
) => {
  if (decimals < 4) return decimals;
  const marks = [min, q1, median, q3, max];
  const gaps = marks.slice(1).flatMap((mark, at) => (mark > marks[at] ? mark - marks[at] : []));
  if (!gaps.length) return decimals;
  return Math.min(decimals, Math.max(3, 1 - Math.floor(Math.log10(Math.min(...gaps)))));
};

const isEmail = (cell: Cell) =>
  typeof cell === 'string' && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/.test(cell.trim());

/** Counts up or down from row to row, as an order number or a row's own number does. */
const isCountingUp = ({ values, ids }: Counted, all: readonly number[]) => {
  // A row may be in the file twice.
  if (values.length < ids.length * 0.9 || values.length < 5) return false;
  const numbers = [...new Set(all)];
  const down = numbers[1] < numbers[0] ? -1 : 1;
  const steps = numbers.slice(1).map((number, at) => (number - numbers[at]) * down);
  return (
    numbers[0] >= 0 &&
    numbers[numbers.length - 1] >= 0 &&
    steps.every((step) => step > 0) &&
    [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)] <= 3
  );
};

const formatDate = (at: number) => new Date(at).toISOString().slice(0, 10);

type AddFinding = (kind: FindingKind, item: FindingItem | undefined) => void;

const profileColumn = (
  counted: Counted,
  table: Table,
  isFirst: boolean,
  habits: FileHabits,
  add: AddFinding
): { summary: ColumnSummary; isPlain: boolean; numbers?: Map<number, number> } => {
  const { column, values, readings, missing, errors } = counted;
  const { name, isUnnamed } = column;
  const isTyped = table.source !== 'csv';
  const base = { name, isUnnamed, missing, distinct: values.length };
  const makeColumnItem = (list: Value[]) => makeItem(list, table, name);
  /** The spaces are the point here, so they are left on. */
  const withSpaces = (list: Value[]): FindingItem => {
    const [{ cell, row }] = [...list].sort(byCount);
    return {
      column: name,
      count: sum(list),
      examples: [{ text: cleanText(getText(cell), 60, true), row: table.getRowNumber(row) }],
    };
  };

  const isErrorText = ({ cell }: Value) => typeof cell === 'string' && isSheetError(cell);
  const errorTexts = values.filter(isErrorText);
  if (errors.length || errorTexts.length) add('errors', makeColumnItem([...errors, ...errorTexts]));

  const entries = values
    .map((value, at) => ({ value, reading: readings[at], id: at }))
    .filter(({ value }) => !isErrorText(value));
  const list = entries.find(
    ({ value: { cell } }) => typeof cell === 'string' && cell.startsWith(LIST_MARK)
  );
  if (!entries.length)
    return { summary: { ...base, type: errorTexts.length ? 'text' : 'empty' }, isPlain: true };
  if (list) {
    const type = list.value.cell === BYTES_CELL ? 'binary' : 'list';
    return { summary: { ...base, type }, isPlain: true };
  }

  const present = sum(entries.map(({ value }) => value));
  const getShare = (kind: Reading['kind']) =>
    sum(entries.filter(({ reading }) => reading.kind === kind).map(({ value }) => value)) / present;
  const texts = entries.filter(({ value: { cell } }) => typeof cell === 'string');
  const isStoredAsText = ({ cell }: Value) =>
    typeof cell === 'string' && !cell.startsWith(DATE_MARK) && !cell.startsWith(NUMBER_MARK);

  const isEmails =
    present >= 10 &&
    sum(texts.filter(({ value }) => isEmail(value.cell)).map(({ value }) => value)) >=
      present * 0.9;
  const garbled = texts.filter(({ value }) => isGarbled(value.cell as string));
  if (garbled.length) add('garbled', makeColumnItem(garbled.map(({ value }) => value)));

  const numbers = entries.filter(
    (entry): entry is typeof entry & { reading: NumberReading } => entry.reading.kind === 'number'
  );
  const written = numbers.map(({ value }) => getText(value.cell).trim());
  const areWhole = written.every((text) => /^\d+$/.test(text));
  const isOneLength =
    written.length > 2 && written.every(({ length }) => length === written[0].length);
  // Counts by device have a heading such as Mobile too.
  const isPhone = ({ cell }: Value) => {
    const text = getText(cell).trim();
    return /^\+?[\d\s()./-]+$/.test(text) && /^\d{8,15}$/.test(text.replace(/\D/g, ''));
  };
  const isLabelName =
    isCodeName(name) ||
    (isPhoneName(name) &&
      !isAmountName(name) &&
      sum(values.filter(isPhone)) >= present * MAIN_SHARE);
  const isCode =
    numbers.length > 0 &&
    getShare('number') >= MAIN_SHARE &&
    // 007 would lose its zeros as a number, and 16 digits are more than one holds.
    (written.some((text) => /^0\d/.test(text) || /^\d{16,}$/.test(text)) ||
      (isLabelName && written.every((text) => /^[\d\s()+-]+$/.test(text) || /E\+/.test(text))) ||
      // Long and all of one length, as phone and tax numbers are.
      (areWhole &&
        isOneLength &&
        !isAmountName(name) &&
        (written[0].length > 9 ||
          // Hundreds of millions have 9 digits too, but they start with any of them.
          (written[0].length === 9 && new Set(written.map(([first]) => first)).size < 5))) ||
      // 202601 for a month and 20260131 for a day.
      (areWhole &&
        isOneLength &&
        (written[0].length === 8 || (written[0].length === 6 && isPeriodName(name))) &&
        written.every((text) =>
          /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])?$/.test(text)
        )) ||
      (isFirst &&
        areWhole &&
        numbers.length === values.length &&
        !isScaleName(name) &&
        !isAmountName(name) &&
        isCountingUp(
          counted,
          numbers.map(({ reading }) => reading.point!)
        )) ||
      // Spaced out like a phone number, not like a thousand: always the same count of digits.
      (numbers.some(({ reading }) => reading.hasSpaces) &&
        written.length > 2 &&
        written.every((text) => /^[\d\s()+-]+$/.test(text)) &&
        !written.every((text) => /^[+-]?\d{1,3}(?:\s\d{3})*$/.test(text)) &&
        new Set(written.map((text) => text.replace(/\D/g, '').length)).size === 1) ||
      // Kept as text on purpose, as postcodes in a workbook are.
      (isTyped &&
        written.length > 2 &&
        numbers.every(({ value }) => isStoredAsText(value)) &&
        written.every((text) => /^\d{5,}$/.test(text) && text.length === written[0].length)));

  const numberShare = getShare('number');
  const dateShare = getShare('date');
  const main: Reading['kind'] =
    present >= 4 || numberShare === 1 || dateShare === 1
      ? ((['number', 'date', 'time', 'yes-no'] as const).find((kind) =>
          kind === 'yes-no' ? getShare(kind) === 1 : getShare(kind) >= MAIN_SHARE
        ) ?? 'text')
      : 'text';
  const others = entries.filter(({ reading }) => reading.kind !== main);
  // 12, 12A and 14 are house numbers, not numbers with a mistake among them.
  const areOthersCodes =
    main === 'number' &&
    others.length > 0 &&
    others.filter(({ value }) =>
      /^[a-z]{0,4}[-/]?\d[\d/-]*[a-z]?$/i.test(getText(value.cell).trim())
    ).length >
      others.length / 2;

  // Grades from K to 12, places in a race and DNF, or ages up to 85+: words that come back mean
  // something, unlike a typing mistake or a word for "no value".
  const areOthersLabels = others.every(({ value: { cell, count } }) => {
    const text = getText(cell).trim();
    return (
      /^(?:[<>]=?\s?\d+(?:[.,]\d+)?|\d+\+)$/.test(text) ||
      (count > 1 && !/\d/.test(text) && !isPlaceholder(text))
    );
  });

  const finishText = (type?: ColumnType): ReturnType<typeof profileColumn> => {
    const isCodeLike =
      values.length / present > 0.9 &&
      values.every(({ cell }) => /^(?=.*\d)[\w.\-/#+]{3,64}$/.test(getText(cell).trim()));
    const kind =
      type ??
      (isLabelName || isCodeLike ? 'code' : present / values.length >= 2 ? 'category' : 'text');
    const isShort =
      sum(
        entries.filter(({ value }) => getText(value.cell).length <= 60).map(({ value }) => value)
      ) >=
      present / 2;
    const isPadded = ({ cell }: Value) =>
      typeof cell === 'string' && cell.trim() !== '' && cell !== cell.trim();
    if (isShort) {
      const padded = entries.map(({ value }) => value).filter(isPadded);
      if (padded.length) add('spaces', withSpaces(padded));
    }
    if (isEmails) {
      const odd = entries.map(({ value }) => value).filter(({ cell }) => !isEmail(cell));
      if (odd.length)
        add('mixed', { ...makeColumnItem(odd), total: present, type: 'text', expected: 'email' });
    }
    if (main === 'text' && !isEmails) {
      const blanks = texts
        .map(({ value }) => value)
        .filter(
          ({ cell }) =>
            (isPlaceholder(cell as string) || isMissingWord((cell as string).trim())) &&
            // Beside a plus it is a minus.
            !(cell === '-' && values.some((other) => other.cell === '+'))
        );
      if (blanks.length && blanks.length < values.length)
        add('placeholders', makeColumnItem(blanks));
    }
    if (kind === 'category' || isEmails || main === 'yes-no') {
      const groups = new Map<string, Value[]>();
      for (const { value } of texts) {
        const text = (value.cell as string).trim();
        // mW and MW, or Co and CO, are different things.
        const isShortCode = main !== 'yes-no' && !/\p{L}.*\p{L}.*\p{L}/u.test(text);
        if (isShortCode || text.length > 100) continue;
        const key =
          main === 'yes-no'
            ? text[0].toLowerCase().replace('t', 'y').replace('f', 'n')
            : foldText(text);
        const group = groups.get(key);
        if (group) group.push(value);
        else groups.set(key, [value]);
      }
      const variants = [...groups.values()].filter(
        (group) =>
          (isEmails || group.some(({ count }) => count > 1)) &&
          new Set(group.map(({ cell }) => (cell as string).trim())).size > 1
      );
      if (variants.length) {
        const [group] = variants.sort((a, b) => sum(b) - sum(a));
        add('spellings', { ...makeColumnItem(group), count: variants.length });
      }
    }
    const top = [...values].sort(byCount);
    const repeats = top[0].count > 1;
    return {
      summary: {
        ...base,
        type: kind,
        values: top.slice(0, repeats ? 4 : 2).map(({ cell, count }) => ({
          text: cleanText(getText(cell)) || (cell ? '(spaces)' : '(empty text)'),
          count,
        })),
      },
      isPlain: false,
    };
  };

  if (isCode) {
    const cut = numbers.filter(({ value }) =>
      /^\d(?:[.,]\d+)?E\+(?:1\d)$/.test(getText(value.cell))
    );
    if (cut.length) add('lost-digits', makeColumnItem(cut.map(({ value }) => value)));
    return finishText('code');
  }
  if ((main !== 'number' && main !== 'date') || areOthersCodes) {
    return finishText(main === 'time' || main === 'yes-no' ? main : undefined);
  }

  if (others.length) {
    add(areOthersLabels ? 'labels' : 'mixed', {
      ...makeColumnItem(others.map(({ value }) => value)),
      total: present,
      type: main,
    });
  }

  if (main === 'date') {
    const dates = entries.filter(
      (entry): entry is typeof entry & { reading: DateReading } => entry.reading.kind === 'date'
    );
    const onlyDay = dates.filter(({ reading }) => reading.monthFirst === undefined);
    const onlyMonth = dates.filter(({ reading }) => reading.dayFirst === undefined);
    const either = dates.filter(
      ({ reading: { dayFirst, monthFirst } }) =>
        dayFirst !== undefined && monthFirst !== undefined && dayFirst !== monthFirst
    );
    const isUnclear =
      either.length > 0 &&
      !onlyDay.length &&
      !onlyMonth.length &&
      // Another column shows it.
      !habits.dayFirst &&
      !habits.monthFirst;
    if (isUnclear) {
      const [{ value, reading }] = either;
      add('unclear-dates', {
        ...makeColumnItem([value]),
        count: sum(either.map((entry) => entry.value)),
        middle: { q1: formatDate(reading.dayFirst!), q3: formatDate(reading.monthFirst!) },
      });
    }
    const styles = (Object.keys(styleNames) as (keyof typeof styleNames)[])
      .map((style) => dates.filter(({ reading }) => reading.style === style))
      .concat(onlyDay.length && onlyMonth.length ? [onlyDay, onlyMonth] : [])
      .filter((list) => list.length)
      .map((list) => ({
        ...[...list.map(({ value }) => value)].sort(byCount)[0],
        count: sum(list.map(({ value }) => value)),
      }));
    if (styles.length > 1) {
      add('date-styles', {
        column: name,
        count: styles.length,
        examples: styles.slice(-2).map((value) => toExample(value, table)),
      });
    }
    const asText = dates.filter(({ value }) => isStoredAsText(value));
    if ((table.source === 'sheet' || table.source === 'parquet') && asText.length) {
      add('date-text', {
        ...makeColumnItem(asText.map(({ value }) => value)),
        total: present,
        areSortable: asText.every(({ value }) => /^\d{4}-\d\d-\d\d/.test(String(value.cell))),
      });
    }
    const summary: ColumnSummary = {
      ...base,
      type: 'date',
      hasTimes: dates.some(({ reading }) => reading.hasTime) || undefined,
    };
    if (isUnclear) return { summary, isPlain: false };
    const isMonthFirst =
      (habits.monthFirst && !onlyDay.length) ||
      sum(onlyMonth.map(({ value }) => value)) > sum(onlyDay.map(({ value }) => value));
    const times = dates.map(({ reading: { dayFirst, monthFirst } }) =>
      isMonthFirst ? (monthFirst ?? dayFirst!) : (dayFirst ?? monthFirst!)
    );
    const sorted = expand(
      dates.map(({ value }) => value),
      times
    );
    const isFarOff = findFarOff(sorted);
    if (isFarOff) {
      const far = dates.filter((_, at) => isFarOff(times[at])).map(({ value }) => value);
      const { q1, q3 } = summarize(sorted, false, isFarOff);
      add('far-off', {
        ...makeColumnItem(far),
        type: 'date',
        middle: { q1: formatDate(q1), q3: formatDate(q3) },
      });
    }
    const isInDays = sorted.every((value) => value % DAY === 0);
    const scaled = isInDays ? sorted.map((value) => value / DAY) : sorted;
    const byDay = summarize(scaled, isInDays, (value) =>
      Boolean(isFarOff?.(isInDays ? value * DAY : value))
    );
    const back = (value: number) => (isInDays ? value * DAY : value);
    return {
      summary: {
        ...summary,
        numbers: {
          ...byDay,
          min: back(byDay.min),
          max: back(byDay.max),
          median: back(byDay.median),
          mean: back(byDay.mean),
          q1: back(byDay.q1),
          q3: back(byDay.q3),
          bins: byDay.bins.map(({ from, to, count }) => ({
            from: back(from),
            to: back(to),
            count,
          })),
        },
      },
      isPlain: false,
    };
  }

  const mark = findNumberMark(counted, habits);
  const usesComma = mark === 'comma';
  const readNumber = createNumberReader(mark);
  const results = numbers.map(({ reading }) => readNumber(reading));
  // Python reads the whole column as numbers then, so 1.5 and 1.50 are one value.
  const isPlain =
    !others.length &&
    !errorTexts.length &&
    !usesComma &&
    numbers.every(
      ({ value, reading }) =>
        reading.style === 'plain' &&
        // Too long to tell apart as numbers.
        !(typeof value.cell === 'string' && value.cell.startsWith(NUMBER_MARK)) &&
        !((table.source === 'json' || table.source === 'parquet') && isStoredAsText(value))
    );
  const summaryBase = {
    ...base,
    type: 'number' as const,
    distinct: isPlain ? new Set(results).size : base.distinct,
  };

  const currencies = new Map<string, Value[]>();
  const percents: Value[] = [];
  const bare: Value[] = [];
  numbers.forEach(({ value, reading: { unit } }, at) => {
    if (unit === '%') percents.push(value);
    else if (unit) {
      const list = currencies.get(getCurrency(unit));
      if (list) list.push(value);
      else currencies.set(getCurrency(unit), [value]);
    } else if (results[at]) bare.push(value);
  });
  /** One example of each way, with how many there are like it. */
  const toWays = (ways: readonly Value[][]): FindingItem => ({
    column: name,
    count: sum(ways.flat()),
    examples: ways
      .filter((list) => list.length)
      .sort((a, b) => sum(b) - sum(a))
      .slice(0, 4)
      .map((list) => ({
        ...toExample([...list].sort((a, b) => a.row - b.row)[0], table),
        count: sum(list),
      })),
  });
  const mix =
    currencies.size > 1
      ? ('currencies' as const)
      : percents.length && (bare.length || currencies.size)
        ? ('percent' as const)
        : mark === 'unclear'
          ? ('unclear' as const)
          : undefined;
  const hasWrongMark = ({ reading }: (typeof numbers)[number]) =>
    usesComma ? reading.comma === undefined : reading.point === undefined;
  const wrongMark = numbers.filter(hasWrongMark);
  if (mix === 'currencies')
    add('mixed-currencies', toWays([...currencies.values(), percents, bare]));
  else if (mix === 'percent')
    add('mixed-percent', toWays([percents, bare, ...currencies.values()]));
  else if (mix === 'unclear') {
    const either = numbers.filter(({ reading }) => reading.point !== reading.comma);
    const [{ value, reading }] = either;
    add('unclear-numbers', {
      ...makeColumnItem([value]),
      count: sum(either.map((entry) => entry.value)),
      middle: { q1: String(reading.point), q3: String(reading.comma) },
    });
  }
  const writing = findWriting(numbers, usesComma);
  // Any text that a workbook or JSON file could hold as numbers.
  const asText = numbers.filter(
    ({ value, reading }) =>
      isStoredAsText(value) &&
      (isTyped || reading.style !== 'plain' || (usesComma && reading.point !== reading.comma))
  );
  if (!mix) {
    if (wrongMark.length) {
      const right = numbers.find(
        (entry) => entry.reading.style !== 'plain' && !hasWrongMark(entry)
      );
      add('number-styles', {
        ...makeColumnItem([wrongMark[0], ...(right ? [right] : [])].map(({ value }) => value)),
        count: sum(wrongMark.map(({ value }) => value)),
      });
    } else if (isTyped && asText.length)
      add('number-text', { ...makeColumnItem(asText.map(({ value }) => value)), total: present });
    else if (!isTyped && !writing.isOneWay) {
      const isGroupedText = (text: string) =>
        writing.group !== undefined && text.includes(writing.group);
      const getWay = ({ value, reading }: (typeof numbers)[number]) => {
        const text = getText(value.cell).trim();
        return `${reading.unit ?? ''}|${text.startsWith('(')}|${isGroupedText(text)}`;
      };
      const large = numbers.filter((_, at) => Math.abs(results[at]) >= (writing.group ? 1000 : 1));
      const [one] = large.length ? large : numbers;
      const other = (large.length ? large : numbers).find((entry) => getWay(entry) !== getWay(one));
      add('number-styles', makeColumnItem([one, other ?? one].map(({ value }) => value)));
    }
  }
  const padded = isTyped
    ? []
    : others.filter(
        ({ value: { cell } }) => typeof cell === 'string' && cell.trim() && cell !== cell.trim()
      );
  if (padded.length) add('spaces', withSpaces(padded.map(({ value }) => value)));

  const sorted = expand(
    numbers.map(({ value }) => value),
    results
  );
  const isWhole = sorted.every((value) => Number.isInteger(value) || !Number.isFinite(value));
  const isFarOff = isPlaceName(name) || mix ? undefined : findFarOff(sorted);
  const summary = summarize(sorted, isWhole, isFarOff ?? (() => false));
  const decimals = getShownDecimals(
    written.reduce((most, text) => Math.max(most, countDecimals(text, usesComma)), 0),
    summary
  );
  const isYear = isWhole && isYearName(name) && summary.median > 1000 && summary.median < 3000;
  if (isFarOff) {
    const far = numbers.filter((_, at) => isFarOff(results[at])).map(({ value }) => value);
    const write = (value: number) => (isYear ? String(value) : formatDecimals(value, decimals));
    add('far-off', {
      ...makeColumnItem(far),
      type: 'number',
      middle: { q1: write(summary.q1), q3: write(summary.q3) },
    });
  }
  const units = new Set(numbers.filter((_, at) => results[at]).map(({ reading }) => reading.unit));
  return {
    summary: mix
      ? { ...summaryBase, noNumbers: mix }
      : {
          ...summaryBase,
          numbers: summary,
          isYear: isYear || undefined,
          unit: units.size === 1 ? [...units][0] : undefined,
          decimals,
          writtenWith:
            !isTyped && writing.isOneWay && !wrongMark.length && writing.writtenWith.length
              ? writing.writtenWith
              : undefined,
        },
    isPlain,
    numbers: new Map(numbers.map(({ id }, at) => [id, results[at]])),
  };
};

/**
 * Rows equal to an earlier one in every column, as pandas counts them. Rows are put in groups one
 * column at a time, so nothing is compared or joined as text.
 */
const findSameRows = (columns: readonly { ids: Int32Array; distinct: number }[], rows: number) => {
  let groups = new Float64Array(rows);
  let count = 1;
  // Those that tell most rows apart come first, so it can often stop early.
  for (const { ids, distinct } of [...columns].sort((a, b) => b.distinct - a.distinct)) {
    const next = new Map<number, number>();
    const size = distinct + 1;
    for (let row = 0; row < rows; row += 1) {
      const key = groups[row] * size + ids[row] + 1;
      let group = next.get(key);
      if (group === undefined) {
        group = next.size;
        next.set(key, group);
      }
      groups[row] = group;
    }
    count = next.size;
    if (count === rows) return [];
  }
  const seen = new Uint8Array(count);
  const repeated: number[] = [];
  groups.forEach((group, row) => {
    if (seen[group]) repeated.push(row);
    seen[group] = 1;
  });
  return repeated;
};

const findTableEnd = (counted: readonly Counted[], table: Table, habits: FileHabits): EndRow[] => {
  if (table.share !== undefined) return [];
  const columns = counted.map((column) => {
    const { values, readings, ids } = column;
    const read = createNumberReader(findNumberMark(column, habits));
    const numbers = readings.map((reading) =>
      reading.kind === 'number' ? read(reading) : undefined
    );
    let total = 0;
    let max = Number.NEGATIVE_INFINITY;
    let count = 0;
    numbers.forEach((number, at) => {
      if (number === undefined) return;
      total += number * values[at].count;
      max = Math.max(max, number);
      count += values[at].count;
    });
    const filled = table.rows - column.missing;
    return {
      cells: column.column.cells,
      isCode: isCodeName(column.column.name) || count < filled * 0.6,
      getNumber: (row: number) => numbers[ids[row]],
      sum: total,
      max,
      count,
      filled,
    };
  });
  return findEndRows(columns, table.rows);
};

const dropRows = (table: Table, dropped: ReadonlySet<number>): Table => {
  const kept = Array.from({ length: table.rows }, (_, row) => row).filter(
    (row) => !dropped.has(row)
  );
  const places = new Map(kept.map((row, at) => [row, at]));
  const move = (rows?: number[]) =>
    rows?.flatMap((row) => {
      const at = places.get(row);
      return at === undefined ? [] : [at];
    });
  return {
    ...table,
    rows: kept.length,
    columns: table.columns.map((column) => ({
      ...column,
      cells: kept.map((row) => column.cells[row]),
    })),
    getRowNumber: (at) => table.getRowNumber(kept[at]),
    layout: {
      ...table.layout,
      longRows: move(table.layout.longRows),
      shortRows: move(table.layout.shortRows),
    },
  };
};

export const checkTable = (whole: Table): DataCheck => {
  let table = whole;
  let counted = table.columns.map((column) => countColumn(column, table));
  let habits = findHabits(counted, table);
  const ends = findTableEnd(counted, table, habits);
  if (ends.length) {
    table = dropRows(whole, new Set(ends.map(({ at }) => at)));
    counted = table.columns.map((column) => countColumn(column, table));
    habits = findHabits(counted, table);
  }
  const { rows, layout } = table;
  const items = new Map<FindingKind, FindingItem[]>();
  const add: AddFinding = (kind, item) => {
    if (!item) return;
    const list = items.get(kind);
    if (list) list.push(item);
    else items.set(kind, [item]);
  };

  const toRows = (list: number[]) =>
    list.slice(0, 3).map((row) => ({ text: '', row: table.getRowNumber(row) }));

  if (layout.openQuote)
    add('open-quote', { count: 1, examples: [{ text: '', row: layout.openQuote }] });
  const toRowItem = (list: number[] = []): FindingItem | undefined =>
    list.length ? { count: list.length, examples: toRows(list) } : undefined;
  const longRows = toRowItem(layout.longRows);
  add('uneven-rows', longRows && { ...longRows, type: 'list' });
  add('uneven-rows', toRowItem(layout.shortRows));
  if (layout.twoHeadings)
    add('two-headings', { count: 1, examples: [{ text: cleanText(layout.twoHeadings) }] });
  if (layout.linesAbove)
    add('lines-above', { count: 1, examples: [{ text: '', row: layout.linesAbove }] });
  if (layout.noHeadings && rows) add('no-headings', { count: 1 });
  if (layout.encoding) add('encoding', { count: 1 });
  for (const [at, found] of layout.noResults ?? []) {
    if (!table.columns[at]) continue;
    add('no-results', {
      column: table.columns[at].name,
      count: found.length,
      examples: found.slice(0, 3).map((row) => ({ text: '', row })),
    });
  }

  const names = new Map<string, number>();
  for (const { heading, name } of table.columns) {
    if (heading !== undefined) names.set(heading, (names.get(heading) ?? 0) + 1);
    if (heading !== undefined && heading !== heading.trim())
      add('spaces', { column: name, count: 1, type: 'text' });
  }
  for (const [heading, count] of names) {
    if (count > 1) add('same-headings', { column: cleanText(heading, 100), count });
  }

  const filled = new Int32Array(rows);
  for (const { ids } of counted)
    for (let row = 0; row < rows; row += 1) if (ids[row] >= 0) filled[row] += 1;

  const profiled = counted.map((column, at) =>
    rows
      ? profileColumn(column, table, at === 0, habits, add)
      : {
          summary: {
            name: column.column.name,
            isUnnamed: column.column.isUnnamed,
            type: 'empty' as const,
            missing: 0,
            distinct: 0,
          },
          isPlain: true,
          numbers: undefined,
        }
  );
  const columns = profiled.map(({ summary }) => summary);

  // Row names often have no heading: the numbers that pandas and R add, or what each row is about.
  const isRowNames = (at: number) =>
    at === 0 && columns[at].distinct === rows - columns[at].missing;
  if (!layout.noHeadings) {
    columns.forEach(({ isUnnamed, name, type }, at) => {
      if (isUnnamed && rows && type !== 'empty' && !isRowNames(at))
        add('blank-headings', { column: name, count: 1 });
    });
  }
  if (rows) {
    const stand = new Map(items.get('placeholders')?.map((item) => [item.column, item]));
    columns.forEach(({ name, isUnnamed, missing, type }, at) => {
      // Said already, and why.
      if (missing && missing <= (layout.noResults?.get(at)?.length ?? 0)) return;
      if (type === 'empty' && !counted[at].words.length) {
        if (missing === rows) {
          const isExtra = Boolean(isUnnamed) && at === columns.length - 1;
          add('empty-columns', {
            column: name,
            count: missing,
            type: isExtra ? 'empty' : undefined,
          });
        }
      } else if (missing) {
        const words = [...counted[at].words].sort(byCount);
        add('missing', {
          column: name,
          count: missing,
          total: rows,
          words: words.length ? words.slice(0, 3).map((word) => toExample(word, table)) : undefined,
          standIns: stand.get(name)?.examples,
        });
        stand.delete(name);
      }
    });
    if (items.has('placeholders')) {
      const left = items.get('placeholders')!.filter(({ column }) => stand.has(column));
      if (left.length) items.set('placeholders', left);
      else items.delete('placeholders');
    }
    items.get('missing')?.sort((a, b) => b.count - a.count);
  }

  const empty: number[] = [];
  filled.forEach((count, row) => {
    if (!count) empty.push(row);
  });
  if (empty.length && columns.length > 1)
    add('empty-rows', { count: empty.length, examples: toRows(empty) });

  let sameRows: number | undefined;
  if (
    rows &&
    columns.length === table.columnCount &&
    !columns.some(({ type }) => type === 'list' || type === 'binary')
  ) {
    const repeated = findSameRows(
      counted.map(({ ids, values }, at) => {
        // 1 and 1.0 are the same number to Python, once the whole column reads as numbers.
        const { isPlain, numbers } = profiled[at];
        if (!isPlain || !numbers) return { ids, distinct: values.length };
        const byNumber = new Map<number, number>();
        const same = values.map((_, id) => {
          const number = numbers.get(id)!;
          const known = byNumber.get(number) ?? byNumber.size;
          byNumber.set(number, known);
          return known;
        });
        return byNumber.size === values.length
          ? { ids, distinct: values.length }
          : { ids: ids.map((id) => (id < 0 ? id : same[id])), distinct: values.length };
      }),
      rows
    );
    sameRows = repeated.length;
    // Rows of few or common values repeat by chance: this is how many pairs would, on average.
    const pairs = (count: number) => (count * (count - 1)) / 2;
    const byChance = counted.reduce(
      (total, { values }, at) =>
        (total *
          values.reduce((sum, { count }) => sum + pairs(count), pairs(columns[at].missing))) /
        pairs(rows),
      pairs(rows)
    );
    if (columns.length > 1 && sameRows > Math.max(empty.length - 1, byChance * 3)) {
      add('same-rows', { count: sameRows, total: rows, examples: toRows(repeated) });
    }
  }
  for (const { at, kind, label } of ends) {
    add('total-row', {
      count: 1,
      examples: [{ text: cleanText(label), row: whole.getRowNumber(at) }],
      type: kind === 'note' ? 'text' : 'number',
    });
  }
  return {
    tables: table.tables,
    table: table.table,
    source: table.source,
    rows: whole.rows,
    leftOutRows: ends.length || undefined,
    columnCount: table.columnCount,
    columns,
    sameRows,
    findings: (Object.keys(findingKinds) as FindingKind[]).flatMap((kind): Finding[] => {
      const list = items.get(kind);
      if (!list) return [];
      const isNote =
        findingKinds[kind].isNote || (kind === 'encoding' && layout.encoding === 'old');
      return [{ kind, items: list, isNote: isNote || undefined }];
    }),
    share: table.share,
    allRows: table.allRows,
    separator: table.separator,
    rowLabels: table.rowLabels?.length ? table.rowLabels : undefined,
  };
};
