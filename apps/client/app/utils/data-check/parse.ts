/*
 * Turns a file into columns of cells. It is outside input: everything here stops at a limit, and
 * says so in `share`.
 */
import { readSheet } from '../python/spreadsheet';
import type { TableName } from './types';
import { cleanText, isMissingWord, isPlaceholder, readValue } from './values';

export const MAX_CELLS = 3_000_000;
export const MAX_COLUMNS = 500;
export const MAX_ROWS = 1_000_000;
const SAMPLE_CHARS = 100_000;
const SAMPLE_ROWS = 50;
const MAX_LINES_ABOVE = 20;
/** Kept between a sheet's rows. More than this is a second table, or a crafted file. */
const MAX_BLANK_ROWS = 1_000;

/** First characters of cells that aren't text. No text cell starts with one. */
export const DATE_MARK = '\u0000';
export const LIST_MARK = '\u0001';
export const ERROR_MARK = '\u0002';
/** A number with more digits than one can hold here. */
export const NUMBER_MARK = '\u0003';
/** A cell of raw bytes, which are only counted. */
export const BYTES_CELL = `${LIST_MARK}bytes`;

/** Undefined is an empty cell. A number or a boolean is one the file itself stores as such. */
export type Cell = string | number | boolean | undefined;

export interface Column {
  name: string;
  isUnnamed?: boolean;
  /** The heading as written. */
  heading?: string;
  cells: Cell[];
}

export interface Table {
  tables: TableName[];
  table: number;
  source: 'csv' | 'json' | 'sheet' | 'parquet';
  columns: Column[];
  /** Of the file, when more than fit. */
  columnCount: number;
  rows: number;
  getRowNumber: (at: number) => number;
  share?: number;
  /** Of the whole file, where it says so itself. */
  allRows?: number;
  separator?: string;
  /** What is wrong with how the table is laid out, by finding. */
  layout: {
    openQuote?: number;
    /** By place in the table. */
    longRows?: number[];
    shortRows?: number[];
    linesAbove?: number;
    /** A heading put together from both rows. */
    twoHeadings?: string;
    noHeadings?: boolean;
    /** Not UTF-8. With 'unsure' it probably isn't Western European either. */
    encoding?: 'old' | 'unsure';
    /** Rows of formulas without a saved result, by column. */
    noResults?: ReadonlyMap<number, number[]>;
  };
  /** Columns that pandas keeps as row labels, so they aren't among the others. */
  rowLabels?: string[];
}

interface Grid {
  rows: Cell[][];
  /** Each row's number as a spreadsheet shows it, when that isn't its place in the list. */
  numbers: number[];
}

export class EmptyFileError extends Error {}
export class NoTableError extends Error {}
export class NotJsonError extends Error {}
export class NotCsvError extends Error {}

const fromText = (text: string): Cell =>
  !text ? undefined : text.charCodeAt(0) < 4 ? text.replace(/^[\u0000-\u0003]+/, '') : text;

export const decodeText = (bytes: Uint8Array, isCut = false) => {
  const [first, second, third] = bytes;
  const read = (label: string, options?: TextDecoderOptions) =>
    new TextDecoder(label, options).decode(bytes, { stream: isCut });
  if (first === 0xff && second === 0xfe) return { text: read('utf-16le') };
  if (first === 0xfe && second === 0xff) return { text: read('utf-16be') };
  if (!(first === 0xef && second === 0xbb && third === 0xbf) && bytes.length > 3) {
    // Text saved as UTF-16 without saying so has an empty byte beside each plain letter.
    if (!second && first && !bytes[3] && third) return { text: read('utf-16le') };
    if (!first && second && !third && bytes[3]) return { text: read('utf-16be') };
  }
  try {
    return { text: read('utf-8', { fatal: true }) };
  } catch {
    const text = read('windows-1252');
    // Few letters of a Western European text have accents. In others read as one, most seem to.
    const sample = text.slice(0, SAMPLE_CHARS);
    const accented = sample.match(/[^\u0000-\u007f]/g)?.length ?? 0;
    const plain = sample.match(/[a-z]/gi)?.length ?? 0;
    return { text, encoding: accented > plain / 2 ? ('unsure' as const) : ('old' as const) };
  }
};

const separators = [',', ';', '\t', '|'];

interface Records {
  rows: string[][];
  numbers: number[];
  /** Characters used up. */
  end: number;
  openQuote?: number;
}

/** As pandas reads them: blank lines are skipped, and a quote only counts at a cell's start. */
const readRecords = (
  text: string,
  separator: string,
  maxRows: number,
  maxCells = MAX_CELLS
): Records => {
  const mark = separator.charCodeAt(0);
  const rows: string[][] = [];
  const numbers: number[] = [];
  let row: string[] = [];
  let number = 1;
  let cells = 0;
  let at = 0;
  let end = 0;
  let openQuote: number | undefined;
  while (at <= text.length) {
    let cell: string;
    if (text.charCodeAt(at) === 34 && openQuote === undefined) {
      const from = at + 1;
      let close = text.indexOf('"', from);
      let hasPairs = false;
      while (close >= 0 && text.charCodeAt(close + 1) === 34) {
        hasPairs = true;
        close = text.indexOf('"', close + 2);
      }
      if (close < 0) {
        // The rest of the file would be one cell, so quotes stop counting from here.
        openQuote = number;
        continue;
      }
      cell = text.slice(from, close);
      if (hasPairs) cell = cell.replaceAll('""', '"');
      at = close + 1;
      const more = at;
      while (at < text.length && !isBreak(text.charCodeAt(at), mark)) at += 1;
      if (at > more) cell += text.slice(more, at);
    } else {
      const from = at;
      while (at < text.length && !isBreak(text.charCodeAt(at), mark)) at += 1;
      cell = text.slice(from, at);
    }
    const code = at < text.length ? text.charCodeAt(at) : -1;
    row.push(cell);
    if (code === mark) {
      at += 1;
      // Too wide to be a row: the separator is wrong, or the file is hostile.
      if (row.length > 100_000) row.length = 100_000;
      continue;
    }
    if (row.length > 1 || cell.trim()) {
      rows.push(row);
      numbers.push(number);
      cells += row.length;
    }
    row = [];
    number += 1;
    at += code === 13 && text.charCodeAt(at + 1) === 10 ? 2 : 1;
    end = Math.min(at, text.length);
    if (rows.length >= maxRows || cells >= maxCells) break;
  }
  return { rows, numbers, end, openQuote };
};

const isBreak = (code: number, mark: number) => code === mark || code === 10 || code === 13;

const findMode = (values: readonly number[]) => {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let mode = 0;
  for (const [value, count] of counts) {
    const most = counts.get(mode) ?? 0;
    if (count > most || (count === most && value > mode)) mode = value;
  }
  return { mode, count: counts.get(mode) ?? 0 };
};

const findSeparator = (text: string) => {
  const sample = text.slice(0, SAMPLE_CHARS);
  let best = { separator: ',', score: 0 };
  for (const separator of separators) {
    const { rows } = readRecords(sample, separator, SAMPLE_ROWS);
    // The sample may end in the middle of a row.
    const widths = (rows.length > 2 && sample.length < text.length ? rows.slice(0, -1) : rows).map(
      ({ length }) => length
    );
    const { mode, count } = findMode(widths);
    if (mode < 2) continue;
    // Headings that split the same way tell a separator from a decimal comma.
    const score = count / widths.length + (widths[0] === mode ? 0.5 : 0) + Math.min(mode, 50) / 1e3;
    if (score > best.score) best = { separator, score };
  }
  return best.separator;
};

export const isFilled = (cell: Cell) =>
  cell !== undefined && !(typeof cell === 'string' && !cell.trim());

const findLastFilled = (row: readonly Cell[]) => {
  let last = row.length;
  while (last > 0 && !isFilled(row[last - 1])) last -= 1;
  return last;
};

/** Titles and notes above the table, which fill fewer columns than it does. */
const countLinesAbove = (rows: readonly Cell[][], numbers: readonly number[]) => {
  const widths = rows.slice(0, SAMPLE_ROWS).map(findLastFilled);
  const { mode } = findMode(widths);
  const least = Math.max(2, Math.ceil(mode / 2));
  if (mode < 2) return 0;
  const first = widths.findIndex((width) => width >= least);
  // Details in pairs, as above the lines of an invoice, end at an empty row and full headings.
  if (mode > 2 && widths[first] < mode) {
    const headings = widths.findIndex(
      (width, at) =>
        at > first &&
        at <= MAX_LINES_ABOVE &&
        width >= mode &&
        (!widths[at - 1] || numbers[at] > numbers[at - 1] + 1) &&
        rows[at].filter(isFilled).every((cell) => !isValue(cell))
    );
    if (headings > 0) return headings;
  }
  return first > 0 && first <= MAX_LINES_ABOVE ? first : 0;
};

const getPeriod = (cell: Cell) => {
  const text = String(cell)
    .replace(/^\u0000/, '')
    .trim();
  if (/^(?:19|20)\d{2}$/.test(text)) return { isYear: true, at: Date.UTC(Number(text), 0, 1) };
  const reading = readValue(text);
  return reading.kind === 'date'
    ? { isYear: false, at: reading.dayFirst ?? reading.monthFirst! }
    : undefined;
};

const isRising = (numbers: readonly number[]) =>
  numbers.length > 1 && numbers.every((number, at) => !at || number > numbers[at - 1]);
/** Such as 1, 2, 3 or 100, 200, 500. Three amounts go up by chance far too often. */
const isRun = (row: readonly Cell[]) => {
  const numbers = row.filter(isWholeNumber).map(Number);
  const steps = numbers.slice(1).map((number, at) => number - numbers[at]);
  return (
    steps.length > 1 &&
    ((steps[0] !== 0 && steps.every((step) => step === steps[0])) ||
      (isRising(numbers) && numbers.every((number) => number % 5 === 0)))
  );
};

const isWholeNumber = (cell: Cell) => /^\d+$/.test(String(cell ?? '').trim());

const isValue = (cell: Cell) =>
  typeof cell !== 'string' ||
  cell.charCodeAt(0) < 4 ||
  /^(?:number|date|time)$/.test(readValue(cell).kind) ||
  /^(?:https?:\/\/|[^\s@]+@[^\s@]+\.[a-z]+$)/i.test(cell);

/** Whether the first row names the columns, or is already data. */
const hasHeadings = (rows: readonly Cell[][], width: number) => {
  const [first, ...rest] = rows.slice(0, 200);
  const named = first.filter(isFilled);
  if (!named.length) return false;

  // Months, days and years make good headings, as in 2022, 2023, 2024.
  const periods = named.map(getPeriod);
  const years = periods.flatMap((period) => (period?.isYear ? [period.at] : []));
  const areYears =
    isRising(years) ||
    isRising([...years].reverse()) ||
    // A single number may be a year by chance, so the rest have to be words.
    (years.length === 1 &&
      named.length > 1 &&
      named.filter(isValue).length === 1 &&
      years[0] >= Date.UTC(1990, 0, 1) &&
      years[0] < Date.UTC(2050, 0, 1));
  // Doses, sizes or the days of a month make headings too, unless the rows below run up as well.
  const isRunOfNumbers =
    isRun(first) &&
    named.some((cell) => !isValue(cell)) &&
    rest.filter(isRun).length < rest.length / 2;
  const isPeriod = (cell: Cell) => {
    if (isRunOfNumbers && isWholeNumber(cell)) return true;
    const period = getPeriod(cell);
    return Boolean(period && (!period.isYear || areYears));
  };
  if (!rest.length) {
    const values = named.filter((cell) => isValue(cell) && !isPeriod(cell));
    return values.length < named.length / 2 || !values.length;
  }

  let contrasts = 0;
  let repeats = 0;
  let matches = 0;
  for (let at = 0; at < Math.min(width, 100); at += 1) {
    const heading = first[at];
    if (!isFilled(heading)) continue;
    const below = rest.map((row) => row[at]).filter(isFilled);
    if (!below.length) continue;
    const valuesBelow = below.filter(isValue).length / below.length;
    if (isRunOfNumbers && isWholeNumber(heading)) contrasts += 1;
    else if (isPeriod(heading)) {
      const isYear = getPeriod(heading)?.isYear;
      const alike = below.filter((cell) => getPeriod(cell)?.isYear === isYear);
      if (alike.length > below.length / 2) matches += 1;
      else contrasts += 1;
    } else if (isValue(heading)) {
      if (valuesBelow > 0.5) matches += 1;
    } else if (valuesBelow > 0.5) contrasts += 1;
    else if (below.some((cell) => cell === heading)) repeats += 1;
  }
  if (matches) return contrasts > matches;
  return contrasts > 0 || !repeats;
};

/** Units under the headings, or groups of columns above them. */
const hasSecondHeadings = (rows: readonly Cell[][], width: number) => {
  if (rows.length < 5) return false;
  const [first, second, ...rest] = rows.slice(0, 200);
  // Cells merged over a group leave gaps. Without any, the second row may be data that is unknown.
  const hasGap = Array.from({ length: width }, (_, at) => at).some(
    (at) => !isFilled(first[at]) || !isFilled(second[at])
  );
  if (!hasGap) return false;
  const isWord = (cell: Cell) => typeof cell === 'string' && !isValue(cell) && !isPlaceholder(cell);
  if (![first, second].every((row) => row.filter(isFilled).every(isWord))) return false;
  let contrasts = 0;
  for (let at = 0; at < Math.min(width, 100); at += 1) {
    if (!isFilled(second[at])) continue;
    const below = rest.map((row) => row[at]).filter(isFilled);
    if (below.length && below.filter(isValue).length / below.length >= 0.8) contrasts += 1;
    else if (below.includes(second[at])) return false;
  }
  return contrasts > 1;
};

/** A group's name counts for the columns after it too, up to the next one. */
const joinHeadings = ([first, second]: readonly Cell[][], width: number): Cell[] => {
  let group: Cell;
  return Array.from({ length: width }, (_, at) => {
    if (isFilled(first[at])) group = first[at];
    const own = isFilled(second[at]) ? second[at] : undefined;
    return own && group ? `${String(group).trim()} ${String(own).trim()}` : (first[at] ?? own);
  });
};

const nameColumns = (headings: readonly Cell[] | undefined, width: number) =>
  Array.from({ length: width }, (_, at) => {
    const heading = headings?.[at];
    const written =
      typeof heading === 'string'
        ? heading.replace(/^[\u0000-\u0003]/, '')
        : heading === undefined
          ? ''
          : String(heading);
    const name = cleanText(written, 100);
    return name ? { name, heading: written } : { name: `Column ${at + 1}`, isUnnamed: true };
  });

/** R leaves out the heading of its row names, so each heading stands one column too far left. */
const shiftHeadings = (rows: readonly Cell[][]) => {
  const first = [undefined, ...rows[0]];
  const full = rows.filter(
    (row) => row.length === first.length && isFilled(row[first.length - 1])
  ).length;
  return full > 1 &&
    full >= (rows.length - 1) * 0.9 &&
    hasHeadings([first, ...rows.slice(1, 200)], first.length)
    ? first
    : undefined;
};

/** Rows as columns, once it is clear where the table starts and what its columns are called. */
const toTable = (grid: Grid, isSheet: boolean) => {
  if (!grid.rows.length) throw new EmptyFileError();
  const linesAbove = countLinesAbove(grid.rows, grid.numbers);
  const rows = grid.rows.slice(linesAbove);
  const numbers = grid.numbers.slice(linesAbove);
  const shifted = isSheet ? undefined : shiftHeadings(rows);
  if (shifted) rows[0] = shifted;
  const widths = rows.map(({ length }) => length);
  const { mode } = findMode(widths.length > 1 ? widths.slice(1) : widths);
  const widest = widths.reduce((most, width) => Math.max(most, width), 0);
  const columnCount = isSheet ? widest : Math.max(widths[0], mode);
  const width = Math.min(
    columnCount,
    MAX_COLUMNS,
    // Reading stops at the row that goes past the limit, which mustn't cost every row a column.
    Math.max(1, Math.floor(MAX_CELLS / Math.max(1, rows.length - 1)))
  );
  const isNamed = hasHeadings(rows, width);
  const second = isNamed && hasSecondHeadings(rows, width) ? joinHeadings(rows, width) : undefined;
  const joined = second?.find((name, at) => name && name !== rows[0][at] && name !== rows[1][at]);
  const above = second ? 2 : isNamed ? 1 : 0;
  const body = rows.slice(above);
  const bodyNumbers = numbers.slice(above);

  const longRows: number[] = [];
  const shortRows: number[] = [];
  if (!isSheet) {
    body.forEach((row, at) => {
      if (row.length > columnCount && findLastFilled(row) > columnCount) longRows.push(at);
      else if (row.length < Math.min(widths[0], columnCount)) shortRows.push(at);
    });
  }
  const names = nameColumns(second ?? (isNamed ? rows[0] : undefined), width);
  if (shifted) names[0].name = 'Row names';
  return {
    columns: names.map((column, at): Column => ({ ...column, cells: body.map((row) => row[at]) })),
    columnCount,
    rows: body.length,
    getRowNumber: (at: number) => bodyNumbers[at],
    layout: {
      linesAbove: linesAbove ? (numbers[0] ?? 1) : undefined,
      noHeadings: !isNamed,
      twoHeadings: joined === undefined ? undefined : String(joined),
      longRows,
      shortRows,
    },
  };
};

/** An old Excel file, a web page and the like, which some programs save under the name .csv. */
const isOtherFile = (bytes: Uint8Array, text: string) =>
  /^(?:\u00d0\u00cf\u0011\u00e0|PK\u0003\u0004|%PDF-|\u001f\u008b)/.test(
    String.fromCharCode(...bytes.subarray(0, 5))
  ) ||
  /^\s*<(?:!doctype|html|table|\?xml|meta|head)[\s>]/i.test(text.slice(0, 500)) ||
  // Text never holds one of these.
  text.slice(0, 4_000).includes('\u0000');

/** The rows as written, before any of them is taken for a heading. */
export const readCsvRows = (bytes: Uint8Array, share: number, maxCells?: number) => {
  const { text: decoded, encoding } = decodeText(bytes, share < 1);
  if (isOtherFile(bytes, decoded)) throw new NotCsvError();
  // Excel writes the separator on a line of its own when asked to.
  const [stated, separatorStated] = /^sep=(.)\r?\n/.exec(decoded) ?? [''];
  const text = decoded.slice(stated.length);
  const separator = separatorStated ?? findSeparator(text);
  const { rows, numbers, end, openQuote } = readRecords(text, separator, MAX_ROWS, maxCells);
  const isCut = share < 1;
  // Its last row stopped in the middle.
  if (isCut && end >= text.length && rows.length > 1) rows.pop();
  const read = share * (text.length ? end / text.length : 1);
  return {
    rows,
    numbers: stated ? numbers.map((number) => number + 1) : numbers,
    separator,
    encoding,
    openQuote,
    share: read < 1 ? read : undefined,
  };
};

/** The number of the row that ends the headings, or 0 without any. */
export const findHeadingRow = (written: readonly string[][], numbers: readonly number[]) => {
  const cells = written.slice(0, 200).map((row) => row.map(fromText));
  const above = countLinesAbove(cells, numbers);
  const rows = cells.slice(above);
  if (!rows.length) return 0;
  const { mode } = findMode((rows.length > 1 ? rows.slice(1) : rows).map(({ length }) => length));
  const width = Math.min(MAX_COLUMNS, Math.max(rows[0].length, mode));
  if (shiftHeadings(rows)) return numbers[above];
  if (!hasHeadings(rows, width)) return 0;
  return numbers[above + (hasSecondHeadings(rows, width) ? 1 : 0)];
};

/** `share` is how much of the file `bytes` holds. */
export const readCsv = (bytes: Uint8Array, share = 1): Table => {
  const { rows, numbers, separator, encoding, openQuote, share: read } = readCsvRows(bytes, share);
  const table = toTable({ rows: rows.map((row) => row.map(fromText)), numbers }, false);
  return {
    ...table,
    tables: [{ name: '' }],
    table: 0,
    source: 'csv',
    separator,
    share: read,
    layout: { ...table.layout, encoding, openQuote },
  };
};

export const readWorkbook = async (
  bytes: Uint8Array<ArrayBuffer>,
  wanted?: number,
  isTouch?: boolean
): Promise<Table> => {
  const { sheets, index, rows, share } = await readSheet(bytes, wanted, isTouch);
  let left = Number.POSITIVE_INFINITY;
  for (const { cells } of rows) for (const at of cells.keys()) left = Math.min(left, at);
  const noResults = new Map<number, number[]>();
  const grid: Grid = { rows: [], numbers: [] };
  let widest = 0;
  let blanksLeft = MAX_BLANK_ROWS;
  for (const { number, cells } of rows) {
    const row: Cell[] = [];
    // One cell far to the right must not make a million empty ones.
    const fullWidth = Math.max(...cells.keys()) - left + 1;
    widest = Math.max(widest, fullWidth);
    const width = Math.min(fullWidth, MAX_COLUMNS + 1);
    for (let at = 0; at < width; at += 1) {
      const cell = cells.get(at + left);
      if (!cell) row.push(undefined);
      else if (cell.type === 'number' && !Number.isNaN(Number(cell.text)))
        row.push(Number(cell.text));
      else if (cell.type === 'boolean') row.push(cell.text === 'TRUE');
      else if (cell.type === 'date') row.push(DATE_MARK + cell.text);
      else if (cell.type === 'error') row.push(ERROR_MARK + cell.text);
      else if (cell.type === 'formula') {
        const found = noResults.get(at);
        if (found) found.push(number);
        else noResults.set(at, [number]);
        row.push(undefined);
      } else row.push(fromText(cell.text));
    }
    // An empty row inside the sheet is one that Python sees too.
    const last = grid.numbers.at(-1);
    if (last !== undefined && number - last - 1 <= blanksLeft) {
      blanksLeft -= number - last - 1;
      for (let blank = last + 1; blank < number; blank += 1) {
        grid.rows.push([]);
        grid.numbers.push(blank);
      }
    }
    grid.rows.push(row);
    grid.numbers.push(number);
  }
  const base = { tables: sheets, table: index, source: 'sheet' as const };
  if (!grid.rows.some((row) => row.some(isFilled))) {
    return {
      ...base,
      columns: [],
      columnCount: 0,
      rows: 0,
      getRowNumber: (at) => at,
      share: share < 1 ? share : undefined,
      layout: {},
    };
  }
  const table = toTable(grid, true);
  return {
    ...base,
    ...table,
    columnCount: table.columnCount > MAX_COLUMNS ? widest : table.columnCount,
    share: share < 1 ? share : undefined,
    layout: { ...table.layout, noResults },
  };
};

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const MAX_DEPTH = 4;
const MAX_LISTS = 50;

/** The lists in a JSON file that could be tables, by the path to each. */
const findLists = (value: unknown, path = '', depth = 0): { name: string; list: unknown[] }[] => {
  if (Array.isArray(value)) return value.length ? [{ name: path, list: value }] : [];
  if (!isObject(value) || depth >= MAX_DEPTH) return [];
  const lists: { name: string; list: unknown[] }[] = [];
  for (const [key, inner] of Object.entries(value).slice(0, 1_000)) {
    if (lists.length >= MAX_LISTS) break;
    const list = findLists(inner, path ? `${path}.${key}` : key, depth + 1);
    lists.push(...list);
  }
  return lists.slice(0, MAX_LISTS);
};

const toCell = (value: unknown): Cell => {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return `${LIST_MARK}${value.length}`;
  if (typeof value === 'object') return LIST_MARK;
  return typeof value === 'string' ? fromText(value) : (value as number | boolean);
};

/** One column per value, with the insides of nested objects as columns like address.city. */
const fromItems = (items: readonly unknown[]) => {
  const columns = new Map<string, Cell[]>();
  const names = new Set<string>();
  let rows = 0;
  const fill = (item: JsonObject, prefix: string, at: number, depth: number) => {
    for (const [key, value] of Object.entries(item)) {
      const name = prefix + key;
      if (isObject(value) && depth < MAX_DEPTH) {
        fill(value, `${name}.`, at, depth + 1);
        continue;
      }
      if (names.size < 100_000) names.add(name);
      let column = columns.get(name);
      if (!column) {
        // Every column is as long as the list, so a late one costs all the rows before it too.
        if (columns.size >= MAX_COLUMNS || (at + 1) * (columns.size + 1) > MAX_CELLS) continue;
        column = [];
        columns.set(name, column);
      }
      column[at] = toCell(value);
    }
  };
  for (const item of items) {
    if (rows >= MAX_ROWS || (rows + 1) * columns.size > MAX_CELLS) break;
    if (isObject(item)) fill(item, '', rows, 1);
    else if (item !== null) fill({ Value: item }, '', rows, 1);
    rows += 1;
  }
  return {
    columns: Array.from(columns, ([heading, filled]): Column => ({
      name: cleanText(heading, 100) || 'No name',
      heading,
      cells: Array.from({ length: rows }, (_, at) => filled[at]),
    })),
    columnCount: names.size,
    rows,
    used: rows,
    getRowNumber: (at: number) => at + 1,
    layout: {},
  };
};

const fromRows = (list: readonly unknown[][]) => {
  const rows: Cell[][] = [];
  let cells = 0;
  for (const row of list) {
    if (rows.length >= MAX_ROWS || cells >= MAX_CELLS) break;
    rows.push(row.map(toCell));
    cells += row.length;
  }
  return { ...toTable({ rows, numbers: rows.map((_, at) => at + 1) }, true), used: rows.length };
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // One value per line is common too.
    const lines = text.split('\n').filter((line) => line.trim());
    if (lines.length < 2) throw new NotJsonError();
    try {
      return lines.map((line) => JSON.parse(line) as unknown);
    } catch {
      throw new NotJsonError();
    }
  }
};

export const readJson = (bytes: Uint8Array, wanted?: number): Table => {
  const { text, encoding } = decodeText(bytes);
  if (!text.trim()) throw new EmptyFileError();
  let value = parseJson(text.replace(/^\ufeff/, ''));
  if (Array.isArray(value) && !value.length) throw new EmptyFileError();
  // Columns of equal length: {"city": [...], "sales": [...]}
  if (isObject(value)) {
    const inner = Object.entries(value);
    const first = inner[0]?.[1];
    if (
      inner.length > 1 &&
      Array.isArray(first) &&
      first.length &&
      inner.every(
        ([, list]) =>
          Array.isArray(list) &&
          list.length === first.length &&
          !list.some((entry) => typeof entry === 'object' && entry !== null)
      )
    ) {
      const lists = inner as [string, unknown[]][];
      value = first.map((_, at) => Object.fromEntries(lists.map(([key, list]) => [key, list[at]])));
    }
  }
  const lists = findLists(value);
  if (!lists.length) throw new NoTableError();
  const largest = lists.reduce(
    (best, { list }, at) => (list.length > lists[best].list.length ? at : best),
    0
  );
  const table = wanted !== undefined && lists[wanted] ? wanted : largest;
  const { list } = lists[table];
  const areRows = (items: unknown[]): items is unknown[][] => items.every(Array.isArray);
  const { used, ...read } = areRows(list) ? fromRows(list) : fromItems(list);
  return {
    ...read,
    tables: lists.map(({ name }) => ({ name: cleanText(name, 100) })),
    table,
    source: 'json',
    share: used < list.length ? used / list.length : undefined,
    layout: { ...read.layout, encoding },
  };
};

/** Cells that count as missing: blank, and the words Python reads as blank from this kind of file. */
export const isMissing = (cell: Cell, source: Table['source']) =>
  cell === undefined ||
  (typeof cell === 'string' &&
    (cell.charCodeAt(0) === 2 ||
      ((source === 'csv' || source === 'sheet') && isMissingWord(cell))));
