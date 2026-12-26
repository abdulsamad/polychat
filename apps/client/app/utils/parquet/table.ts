/* A Parquet file as the table that the data check looks at. */
import {
  BYTES_CELL,
  DATE_MARK,
  LIST_MARK,
  MAX_COLUMNS,
  MAX_ROWS,
  NUMBER_MARK,
  type Cell,
  type Column,
  type Table,
} from '../data-check/parse';
import { cleanText } from '../data-check/values';
import { LargeParquetError } from './errors';
import { openParquet, toParquetError, type ParquetColumn } from './file';
import { createBudget } from './pages';

const MB = 1024 * 1024;
/** Text takes several times what it unpacks to, and so many numbers up to 1.2 GB for a moment. */
const getLimits = (isTouch?: boolean) =>
  isTouch ? { cells: 700_000, bytes: 40 * MB } : { cells: 2_000_000, bytes: 160 * MB };

const toCell = (column: ParquetColumn, value: unknown): Cell => {
  const { kind, text } = column.format(value);
  switch (kind) {
    case 'missing':
      return undefined;
    case 'number':
      return Number(text.replace('inf', 'Infinity'));
    case 'long-number':
      return NUMBER_MARK + text;
    case 'yes-no':
      return text === 'True';
    case 'date':
      // Midnight in every row means that the column has only days.
      return DATE_MARK + text.replace(/ 00:00:00(?:[+-]\d\d:\d\d)?$/, '');
    case 'time':
      return DATE_MARK + text;
    case 'bytes':
      return BYTES_CELL;
    case 'nested':
      return LIST_MARK;
    case 'text':
      return text.replace(/^[\u0000-\u0003]+/, '');
  }
};

export const readParquetTable = async (file: Blob | string, isTouch?: boolean): Promise<Table> => {
  const { rows, isRowCountSure, groups, columns, readColumn, readPresence } =
    await openParquet(file);
  const all = columns.filter(({ isIndex }) => !isIndex);
  const read = all.slice(0, MAX_COLUMNS);

  // By what the file says it unpacks to. If that isn't true, the budget below ends it.
  const limits = getLimits(isTouch);
  let count = Math.min(rows, MAX_ROWS, Math.floor(limits.cells / Math.max(1, read.length)));
  let bytes = 0;
  let before = 0;
  for (const group of groups) {
    if (before >= count) break;
    const size = read.reduce(
      (sum, { leaves }) =>
        sum +
        leaves.reduce(
          (total, at) => total + Number(group.columns[at].meta_data?.total_uncompressed_size ?? 0),
          0
        ),
      0
    );
    const room = limits.bytes - bytes;
    if (size > room) count = Math.min(count, before + Math.floor((group.rows * room) / size));
    bytes += size;
    before += group.rows;
  }
  if (rows && read.length && !count) throw new LargeParquetError();

  const budget = createBudget(limits.bytes * 2, isTouch);
  const result: Column[] = [];
  try {
    for (const column of read) {
      const cells: Cell[] = [];
      for (let group = 0; group < groups.length && cells.length < count; group += 1) {
        const take = Math.min(count - cells.length, groups[group].rows);
        if (column.isNested) {
          // Whether there is a value at all is all that is asked of these.
          for (const isThere of await readPresence(column, group, take, budget))
            cells.push(isThere ? LIST_MARK : undefined);
          continue;
        }
        let left = take;
        for (const page of await readColumn(column, group, take, budget)) {
          for (let row = 0; row < page.length && left > 0; row += 1, left -= 1)
            cells.push(toCell(column, page[row]));
        }
      }
      const name = cleanText(column.name, 100);
      result.push(
        name ? { name, heading: column.name, cells } : { name: 'No name', isUnnamed: true, cells }
      );
    }
  } catch (error) {
    throw toParquetError(error);
  }
  return {
    tables: [{ name: '' }],
    table: 0,
    source: 'parquet',
    columns: result,
    columnCount: all.length,
    rows: count,
    getRowNumber: (at) => at + 1,
    share: count < rows ? (isRowCountSure ? count / rows : 0) : undefined,
    allRows: isRowCountSure ? rows : undefined,
    layout: {},
    rowLabels: columns.flatMap(({ name, isIndex }) =>
      isIndex && !/^__index_level_\d+__$/.test(name) ? [cleanText(name)] : []
    ),
  };
};
