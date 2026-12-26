/* The start of a Parquet file as text, for models to see. */
import { LargeParquetError } from './errors';
import { openParquet, toParquetError, type ParquetColumn } from './file';
import { createBudget } from './pages';

const MB = 1024 * 1024;
/** Only the first rows are wanted, but a page can't be unpacked in part. */
const getMaxUnpacked = (isTouch?: boolean) => (isTouch ? 96 : 256) * MB;
const FIRST_ROWS = 50;
const MAX_ROWS = 20_000;
const MAX_NAME_CHARS = 200;

export interface ParquetPreview {
  text: string;
  isWhole: boolean;
  rows: number;
  columnCount: number;
}

const toCsvCell = (text: string) =>
  /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

const count = (value: number, one: string) =>
  `${value.toLocaleString('en')} ${one}${value === 1 ? '' : 's'}`;

/** Throws if it can't be opened. */
export const readParquetPreview = async (
  file: Blob | string,
  maxChars: number,
  isTouch?: boolean
): Promise<ParquetPreview> => {
  const { rows, groups, columns, readColumn } = await openParquet(file);

  // Half of the room at most, or a wide table would leave none for its values.
  let left = Math.max(maxChars / 2, 1);
  const shown: ParquetColumn[] = [];
  const lines: string[] = [];
  for (const column of columns) {
    const name = column.name.slice(0, MAX_NAME_CHARS);
    const written = /^[^\s:"][^\n\r:"]*$/.test(name) ? name : JSON.stringify(name);
    const line = `${written}: ${column.type}${column.isIndex ? ' (index)' : ''}`;
    left -= line.length + 1;
    if (left < 0 && shown.length) break;
    shown.push(column);
    lines.push(line);
  }
  const hidden = columns.length - shown.length;
  if (hidden) lines.push(`[${count(hidden, 'more column')}]`);
  const top = `Columns and their types:\n${lines.join('\n')}\n`;

  const budget = createBudget(getMaxUnpacked(isTouch), isTouch);
  /** The first rows, a list of cells for each column. */
  const readRows = async (wanted: number) => {
    const cells = shown.map((): string[] => []);
    // Part by part, so columns stay in step when room runs out.
    let read = 0;
    for (let group = 0; group < groups.length && read < wanted; group += 1) {
      const take = Math.min(wanted - read, groups[group].rows);
      if (!take) continue;
      for (const [at, column] of shown.entries()) {
        let left = take;
        for (const page of await readColumn(column, group, take, budget)) {
          for (let row = 0; row < page.length && left > 0; row += 1, left -= 1) {
            // Longer than there is room for says no more.
            cells[at].push(toCsvCell(column.format(page[row]).text.slice(0, maxChars)));
          }
        }
      }
      read += take;
    }
    return cells;
  };
  const write = (cells: string[][]) => {
    const room = maxChars - top.length - 60;
    let text = `${shown.map(({ name }) => toCsvCell(name.slice(0, MAX_NAME_CHARS))).join(',')}\n`;
    let written = 0;
    const read = cells[0]?.length ?? 0;
    for (; written < read; written += 1) {
      const line = `${cells.map((column) => column[written]).join(',')}\n`;
      if (text.length + line.length > room) {
        // Part of the first row says more than none.
        if (!written) text += `${line.slice(0, Math.max(0, room - text.length))}\n`;
        break;
      }
      text += line;
    }
    return { text, written, read };
  };

  let result = { text: '', written: 0, read: 0 };
  if (rows && shown.length) {
    try {
      result = write(await readRows(Math.min(rows, FIRST_ROWS)));
      const wanted = Math.min(
        rows,
        MAX_ROWS,
        Math.ceil((maxChars / Math.max(1, result.text.length)) * FIRST_ROWS)
      );
      // A longer read that turns out too large still leaves these.
      if (result.written === result.read && wanted > result.read) {
        result = write(await readRows(wanted).catch(() => readRows(result.read)));
      }
    } catch (error) {
      // The columns are worth having on their own, and Python may have room for the rest.
      if (!(toParquetError(error) instanceof LargeParquetError)) throw toParquetError(error);
      return {
        text: `${top}\n[The rows are too large to show.]`,
        isWhole: false,
        rows,
        columnCount: columns.length,
      };
    }
  }
  const isWhole = !hidden && result.written === rows;
  const heading = !rows
    ? '[It has no rows.]'
    : !shown.length
      ? ''
      : isWhole
        ? 'All rows, as CSV:'
        : result.written
          ? `The first ${count(result.written, 'row')} of ${rows.toLocaleString('en')}, as CSV:`
          : `The start of the first of ${count(rows, 'row')}, as CSV:`;
  return {
    text: `${top}\n${heading}\n${result.text}`.trimEnd(),
    isWhole,
    rows,
    columnCount: columns.length,
  };
};
