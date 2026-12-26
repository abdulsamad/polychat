import { getMaxBytes } from '@/utils/data-check/limits';
import {
  DATE_MARK,
  EmptyFileError,
  ERROR_MARK,
  isMissing,
  LIST_MARK,
  NotCsvError,
  NoTableError,
  NotJsonError,
  NUMBER_MARK,
  readCsv,
  readJson,
  readWorkbook,
  type Cell,
  type Table,
} from '@/utils/data-check/parse';
import { checkTable } from '@/utils/data-check/profile';
import type { DataCheckFailure, DataFileKind } from '@/utils/data-check/types';
import { cleanText, readValue, type DateReading } from '@/utils/data-check/values';
import { findTotalRows, type TotalRow } from './totals';
import { toProblem } from '@/utils/parquet/errors';
import type { readParquetTable } from '@/utils/parquet/table';
import { MAX_EXPECTED_TABLES } from './limits';
import type { DateFacts, ExpectedColumn, ExpectedTable, NumberWriting } from './schema';

export interface ReadRequest {
  kind: DataFileKind;
  bytes: Uint8Array<ArrayBuffer>;
  /** The strings in the code. */
  strings: readonly string[];
  /** A worker can't tell. */
  isTouch: boolean;
  /** The sheets the code opened, once it has run. */
  opened?: readonly string[];
  /** Of a new file: the first file's tables. */
  wanted?: readonly ExpectedTable[];
  /** Of a new file: the code opened every sheet of the first one. */
  wantsAll?: boolean;
}

/** A column of a file on the page, with what is shown and never kept. */
export interface ColumnFacts extends ExpectedColumn {
  /** The first cell that isn't what the column holds. */
  oddCell?: { text: string; row: number };
  /** The first value of a key that comes again. */
  again?: { text: string; row: number };
  /** Each filled cell has another value. */
  isUnique?: boolean;
  /** Its dates have the day where the first file's had the month. */
  isFlipped?: boolean;
  /** Its most common values, when it has a few kinds. */
  values?: { text: string; count: number }[];
}

export interface TableFacts extends Omit<ExpectedTable, 'columns'> {
  columns: ColumnFacts[];
  totalRows: (TotalRow & { row: number })[];
  /** Which of the first file's tables it stands for. */
  goesWith?: number;
  hasIds: boolean;
  /** All rows with something in them, totals too, and the number of the last one. */
  filledRows: number;
  lastRow: number;
}

export interface FileFacts {
  type: DataFileKind;
  hash?: string;
  sheets: string[];
  isOldText?: boolean;
  tables: TableFacts[];
  /** Sheets the code doesn't open. */
  otherSheets?: TableFacts[];
  failure?: DataCheckFailure;
}

/** Fewer numbers than this and a total says what the cells are. */
const MIN_SUMMED = 5;
const DAY = 86_400_000;

const getWriting = (text: string, style: string): NumberWriting => {
  if (/^\s*[-+]?\s*\(/.test(text)) return 'brackets';
  return style === 'symbol' && /\d[,\s\u00a0\u202f]\d{3}/.test(text)
    ? 'symbol-grouped'
    : (style as NumberWriting);
};

const getMark = (
  text: string,
  { point, comma }: { point?: number; comma?: number }
): NumberWriting | undefined => {
  if (point === undefined) return 'decimal-comma';
  return comma === undefined && text.includes('.') ? 'decimal-point' : undefined;
};

const toDay = (text: string) => {
  const [year, month, day] = text.split(/[^\d]+/).map(Number);
  const at = Date.UTC(year, month - 1, day || 1);
  return Number.isNaN(at) ? undefined : at;
};

/** Counts one column. `before` is the same one of the first file, which says what is odd in it. */
const measureColumn = (
  cells: readonly Cell[],
  { source, getRowNumber }: Table,
  isLeftOut: Uint8Array,
  base: Pick<ExpectedColumn, 'name' | 'type'>,
  words: ReadonlySet<string>,
  before?: ExpectedColumn
): ColumnFacts => {
  const type = before?.type ?? base.type;
  const known = before?.numbers && new Set(before.numbers.writings);
  const writings = new Set<NumberWriting>();
  const found = new Map<string, number>();
  const dates: DateReading[] = [];
  const days = new Set<number>();
  let [blank, odd, count, sum, zero, negative] = [0, 0, 0, 0, 0, 0];
  let largest: number | undefined;
  let oddCell: ColumnFacts['oddCell'];
  let order = before?.dates?.order;
  let isFlipped = false;
  const keys = before?.isKey && new Set<string>();
  let again: ColumnFacts['again'];
  const addOdd = (at: number, text: string) => {
    odd += 1;
    oddCell ??= {
      text: cleanText(text.replace(/^[\u0000-\u0002]/, ''), 40),
      row: getRowNumber(at),
    };
  };
  for (const [at, cell] of cells.entries()) {
    if (isLeftOut[at]) continue;
    if (isMissing(cell, source)) {
      // Only a workbook has cells with a failed formula, and pandas reads those as blank.
      if (typeof cell === 'string' && cell.startsWith(ERROR_MARK)) addOdd(at, cell);
      else blank += 1;
      continue;
    }
    const text = String(cell);
    if (keys && !again) {
      if (keys.has(text)) again = { text: cleanText(text, 40), row: getRowNumber(at) };
      keys.add(text);
    }
    if (words.has(text)) found.set(text, (found.get(text) ?? 0) + 1);
    if (type === 'number') {
      const isLong = text.startsWith(NUMBER_MARK);
      const reading = typeof cell === 'string' && !isLong ? readValue(cell) : undefined;
      const value =
        reading?.kind === 'number'
          ? (reading.point ?? reading.comma)
          : reading
            ? NaN
            : Number(isLong ? text.slice(1) : cell);
      const writing =
        reading?.kind !== 'number'
          ? 'plain'
          : source === 'sheet'
            ? 'text'
            : getWriting(text, reading.style);
      const mark =
        reading?.kind === 'number' && source !== 'sheet' ? getMark(text, reading) : undefined;
      const isOtherMark =
        known &&
        mark &&
        !known.has(mark) &&
        known.has(mark === 'decimal-point' ? 'decimal-comma' : 'decimal-point');
      // Code made for one way of writing may not read another, or read it as another number.
      if (
        value === undefined ||
        !Number.isFinite(value) ||
        isOtherMark ||
        (known && writing !== 'plain' && !known.has(writing))
      ) {
        addOdd(at, text);
        continue;
      }
      writings.add(writing);
      if (mark) writings.add(mark);
      count += 1;
      sum += value;
      if (value === 0) zero += 1;
      if (value < 0) negative += 1;
      largest = Math.max(largest ?? value, value);
    } else if (type === 'date') {
      if (text.startsWith(DATE_MARK)) {
        const day = toDay(text.slice(1));
        if (day !== undefined)
          dates.push({ kind: 'date', dayFirst: day, monthFirst: day } as DateReading);
        continue;
      }
      const reading = text.startsWith(LIST_MARK) ? undefined : readValue(text);
      if (reading?.kind !== 'date') {
        addOdd(at, text);
        continue;
      }
      const only =
        reading.monthFirst === undefined
          ? 'day-first'
          : reading.dayFirst === undefined
            ? 'month-first'
            : undefined;
      order ??= only;
      if (only && only !== order) {
        isFlipped = true;
        addOdd(at, text);
      } else dates.push(reading);
    }
  }
  const spans = dates.flatMap(
    ({ dayFirst, monthFirst }) =>
      (order === 'day-first' ? dayFirst : (monthFirst ?? dayFirst)) ?? []
  );
  const span: DateFacts | undefined = spans.length
    ? {
        count: spans.length,
        from: spans.reduce((a, b) => Math.min(a, b)),
        to: spans.reduce((a, b) => Math.max(a, b)),
        days: 0,
        ...(order && { order }),
      }
    : undefined;
  if (span) {
    for (const time of spans) days.add(Math.floor(time / DAY));
    span.days = days.size;
  }
  return {
    ...base,
    blank,
    ...(odd && { odd }),
    ...(oddCell && { oddCell }),
    ...(isFlipped && { isFlipped }),
    ...(again && { again }),
    ...(count && {
      numbers: {
        count,
        ...(count >= MIN_SUMMED && Number.isFinite(sum) && { sum, largest }),
        zero,
        negative,
        writings: [...writings],
      },
    }),
    ...(span && { dates: span }),
    ...(found.size && { words: Array.from(found, ([text, rows]) => ({ text, rows })) }),
  };
};

const describe = (table: Table, strings: readonly string[], wanted?: ExpectedTable): TableFacts => {
  const check = checkTable(table);
  const totalRows = findTotalRows(table).map((total) => ({
    ...total,
    row: table.getRowNumber(total.at),
  }));
  const isLeftOut = new Uint8Array(table.rows);
  let filledRows = 0;
  let lastRow = 0;
  for (let at = 0; at < table.rows; at += 1) {
    if (table.columns.every(({ cells }) => cells[at] === undefined)) isLeftOut[at] = 1;
    else {
      filledRows += 1;
      lastRow = table.getRowNumber(at);
    }
  }
  for (const { at } of totalRows) isLeftOut[at] = 1;

  const name = check.tables[check.table]?.name ?? '';
  const headings = table.columns.map(({ heading, name: ours }) => heading ?? ours);
  const words = new Set(
    strings.filter((text) => /\p{L}/u.test(text) && text.length <= 80 && !headings.includes(text))
  );
  const totals = totalRows.filter(({ isNote }) => !isNote).length;
  return {
    name,
    at: check.table,
    rows: isLeftOut.reduce((left, out) => left - out, table.rows),
    ...(check.share !== undefined && { isPart: true }),
    ...(totals && { totals }),
    ...(check.sameRows && { repeats: check.sameRows }),
    columns: table.columns.map(({ cells }, at) => {
      const { type, distinct, missing, values } = check.columns[at];
      const before = wanted?.columns.find((column) => column.name === headings[at]);
      const isGrouped = type === 'category' || type === 'yes-no';
      return {
        ...measureColumn(cells, table, isLeftOut, { name: headings[at], type }, words, before),
        ...(isGrouped && { kinds: distinct, values }),
        ...(distinct > 1 && distinct === check.rows - missing && { isUnique: true }),
      };
    }),
    totalRows,
    hasIds: check.columns.some(
      ({ type, distinct, missing }) => type === 'code' && distinct > (check.rows - missing) * 0.8
    ),
    filledRows,
    lastRow,
  };
};

/** Which sheets to read, and which of the first file's each stands for. */
const pickSheets = (
  sheets: readonly string[],
  { strings, opened, wanted, wantsAll }: ReadRequest
): { at: number; goesWith?: number }[] => {
  const known = opened?.map((name) => sheets.indexOf(name)).filter((at) => at >= 0);
  const all = (known?.length ? known : [...sheets.keys()]).slice(0, MAX_EXPECTED_TABLES);
  if (!wanted) return all.map((at) => ({ at }));
  const left = new Set(known?.length ? all : sheets.keys());
  const pairs = new Map<number, number>();
  const pair = (goesWith: number, at?: number) => {
    if (at !== undefined && !pairs.has(goesWith) && left.delete(at)) pairs.set(goesWith, at);
  };
  // A name in the code is looked for, whatever place it has. Any other sheet was opened by place.
  const isNamed = ({ name }: ExpectedTable) =>
    Boolean(known?.length) || wantsAll || strings.includes(name);
  wanted.forEach((table, index) => isNamed(table) && pair(index, sheets.indexOf(table.name)));
  wanted.forEach((table, index) => {
    if (known?.length) pair(index, [...left][0]);
    else if (wantsAll || !isNamed(table)) pair(index, table.at);
  });
  return [
    ...Array.from(pairs, ([goesWith, at]) => ({ at, goesWith })),
    ...(wantsAll || known?.length ? all.filter((at) => left.has(at)).map((at) => ({ at })) : []),
  ];
};

const failures = [
  [EmptyFileError, 'empty'],
  [NoTableError, 'no-table'],
  [NotCsvError, 'not-csv'],
  [NotJsonError, 'not-json'],
] as const;

/** Reads the tables the code opens. Runs in worker.ts, as it can take seconds. */
export const readTables = async (
  request: ReadRequest,
  readParquet?: typeof readParquetTable
): Promise<FileFacts> => {
  const { kind, bytes, wanted, isTouch } = request;
  const base = { type: kind, sheets: [], tables: [] };
  const maxBytes = getMaxBytes(isTouch);
  const describeOnly = (table: Table) => [
    { ...describe(table, request.strings, wanted?.[0]), ...(wanted?.length && { goesWith: 0 }) },
  ];
  try {
    if (!bytes.length) throw new EmptyFileError();
    if (kind === 'csv') {
      const isCut = bytes.length > maxBytes;
      const table = readCsv(
        isCut ? bytes.subarray(0, maxBytes) : bytes,
        isCut ? maxBytes / bytes.length : 1
      );
      return {
        ...base,
        ...(!isUtf8(bytes) && { isOldText: true }),
        tables: describeOnly(table),
      };
    }
    if (kind === 'json') {
      if (bytes.length > maxBytes) return { ...base, failure: 'too-big' };
      let table = readJson(bytes);
      const names = table.tables.map(({ name }) => name);
      const named = wanted?.length ? names.indexOf(wanted[0].name) : -1;
      if (named >= 0 && named !== table.table) table = readJson(bytes, named);
      return { ...base, sheets: names, tables: describeOnly(table) };
    }

    if (kind === 'parquet') {
      if (!readParquet) throw new Error('Needs the worker that reads Parquet');
      return { ...base, tables: describeOnly(await readParquet(new Blob([bytes]), isTouch)) };
    }

    const first = await readWorkbook(bytes, 0, isTouch);
    const sheets = first.tables.map(({ name }) => name);
    const read = async (at: number, before?: ExpectedTable) =>
      describe(
        at === first.table ? first : await readWorkbook(bytes, at, isTouch),
        request.strings,
        before
      );
    const tables: TableFacts[] = [];
    const picked = pickSheets(sheets, request);
    for (const { at, goesWith } of picked) {
      const table = await read(at, wanted?.[goesWith ?? 0]);
      tables.push({ ...table, ...(goesWith !== undefined && { goesWith }) });
    }
    // A new month is often a new sheet, which code that opens the first one never sees.
    const otherSheets: TableFacts[] = [];
    if (wanted?.length) {
      const others = [...sheets.keys()].filter((at) => !picked.some((sheet) => sheet.at === at));
      for (const at of others.slice(0, MAX_EXPECTED_TABLES)) otherSheets.push(await read(at));
    }
    return { ...base, sheets, tables, ...(otherSheets.length && { otherSheets }) };
  } catch (error) {
    if (kind === 'parquet') return { ...base, failure: toProblem(error) };
    const known = failures.find(([kindOfError]) => error instanceof kindOfError);
    return { ...base, failure: known?.[1] ?? 'damaged' };
  }
};

const isUtf8 = (bytes: Uint8Array) => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return !text.slice(0, 4_000).includes('\u0000');
  } catch {
    return false;
  }
};
