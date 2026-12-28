/* Reads a CSV file as a sheet, with every cell as it is written. Runs in worker.ts. */
import { findHeadingRow, readCsvRows } from '../data-check/parse';
import { createTexts, MAX_CELL_CHARS } from './texts';
import type { BookData, SheetData, ViewLook, ViewRow } from './types';

/** The page gets a copy of them all. */
const getMaxCells = (isTouch: boolean) => (isTouch ? 100_000 : 500_000);
const CHAR_WIDTH = 8.5;
const MIN_WIDTH = 64;
const MAX_WIDTH_CHARS = 40;

/** To set it to the right and never cut it. The text itself stays as it is. */
const isNumber = (text: string) =>
  text.length < 30 &&
  /^ *[-+(]? ?[$\u20ac\u00a3\u20b9]? ?\d[\d.,]*(?:e[-+]?\d+)? ?%?\)? *$/i.test(text);

const TEXT = 0;
const NUMBER = 1;
const HEADING = 2;
const HEADING_NUMBER = 3;
/** Of the rows at a cut, as many as one cell that it went through could have made. */
const MAX_ROWS_IN_CELL = 1_000;
const plain: ViewLook = { size: 11 * (4 / 3), valign: 'bottom', indent: 0, align: 'left' };
const looks: ViewLook[] = [
  plain,
  { ...plain, align: 'right', isNumber: true },
  { ...plain, bold: true },
  { ...plain, bold: true, isNumber: true },
];

const readCsvSheet = (bytes: Uint8Array, size: number, isTouch: boolean): SheetData => {
  const share = Math.min(1, bytes.length / Math.max(1, size));
  const read = readCsvRows(bytes, share, getMaxCells(isTouch));
  let { openQuote } = read;
  if (share < 1 && openQuote !== undefined) {
    // The file was cut inside a cell in quotes, whose lines would look like rows.
    const from = read.numbers.findIndex((number) => number >= openQuote!);
    if (from > 0 && read.rows.length - from <= MAX_ROWS_IN_CELL) {
      read.rows.length = from;
      openQuote = undefined;
    }
  }
  const headingRow = findHeadingRow(read.rows, read.numbers);

  const { texts, keep, isFull } = createTexts();
  const rows: ViewRow[] = [];
  const widths: number[] = [];
  let hasCutCells = false;
  let longRows = 0;
  const headingAt = read.numbers.indexOf(headingRow);
  const headingCount = headingAt < 0 ? 0 : read.rows[headingAt].length;
  let isWhole = read.share === undefined;
  for (const [at, cells] of read.rows.entries()) {
    if (isFull()) {
      isWhole = false;
      break;
    }
    const number = read.numbers[at];
    const row: ViewRow = { number, columns: [], texts: [], looks: [] };
    for (const [column, cell] of cells.entries()) {
      widths[column] ??= 0;
      if (!cell) continue;
      const text = cell.slice(0, MAX_CELL_CHARS);
      hasCutCells ||= text.length < cell.length;
      const isHeading = number <= headingRow;
      const look = isNumber(text)
        ? isHeading
          ? HEADING_NUMBER
          : NUMBER
        : isHeading
          ? HEADING
          : TEXT;
      row.columns.push(column);
      row.texts.push(keep(text));
      row.looks.push(look);
      const start = text.slice(0, MAX_WIDTH_CHARS);
      // Letters of East Asian languages are twice as wide.
      const wide = start.match(/[\u1100-\uffdc]/g)?.length ?? 0;
      // A title above the table mustn't make its column wide.
      if (number >= headingRow)
        widths[column] = Math.max(widths[column], Math.min(MAX_WIDTH_CHARS, start.length + wide));
    }
    if (number > headingRow && (row.columns[row.columns.length - 1] ?? 0) >= headingCount)
      longRows += 1;
    rows.push(row);
  }

  return {
    rows,
    texts,
    looks,
    rowHeight: 20,
    columnWidth: MIN_WIDTH,
    rowHeights: new Map(),
    columnWidths: widths.map((chars, at) => ({
      from: at,
      to: at,
      width: Math.max(MIN_WIDTH, Math.ceil(chars * CHAR_WIDTH) + 10),
    })),
    merges: [],
    frozenRows: headingRow,
    frozenColumns: 0,
    hasGrid: true,
    lastRow: rows[rows.length - 1]?.number ?? 0,
    lastColumn: Math.max(0, widths.length - 1),
    isWhole,
    hasDrawings: false,
    hasRuleColors: false,
    doubts: {
      hasCutCells,
      isUnsureEncoding: read.encoding === 'unsure',
      openQuote,
      // In most rows, it is how the file is made: R, for one, writes row names without a heading.
      longRows: headingCount && longRows <= rows.length / 2 ? longRows : 0,
    },
  };
};

const createCsvReader = async (bytes: Uint8Array, size = bytes.length) => {
  const book: BookData = {
    sheets: [{ name: '', at: 0, isChart: false }],
    hiddenCount: 0,
    active: 0,
  };
  return {
    book,
    readSheet: async (_at: number, isTouch: boolean) => readCsvSheet(bytes, size, isTouch),
  };
};

export default createCsvReader;
