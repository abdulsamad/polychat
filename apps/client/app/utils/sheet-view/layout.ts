import type { Merge, SheetData } from './types';

/** Browsers can't scroll further: Firefox ends at about 17.8 million. */
const MAX_PIXELS = 15_000_000;
/** So a small table doesn't stand in an empty window. */
const MIN_ROWS = 60;
const MIN_COLUMNS = 26;
const SPARE = 3;

export const HEADER_HEIGHT = 24;

/** Where each row or column starts, and at the end where the last one ends. */
export type Axis = Float64Array;

const createAxis = (sizes: Float64Array): Axis => {
  const starts = new Float64Array(sizes.length + 1);
  let count = 0;
  while (count < sizes.length && starts[count] + sizes[count] <= MAX_PIXELS) {
    starts[count + 1] = starts[count] + sizes[count];
    count += 1;
  }
  return starts.subarray(0, count + 1);
};

/** The first is row 1. */
export const getRowAxis = ({ lastRow, rowHeight, rowHeights }: SheetData) => {
  const sizes = new Float64Array(Math.min(1_048_576, Math.max(MIN_ROWS, lastRow + SPARE)));
  sizes.fill(rowHeight);
  for (const [number, height] of rowHeights) if (number <= sizes.length) sizes[number - 1] = height;
  return createAxis(sizes);
};

export const getColumnAxis = ({ lastColumn, columnWidth, columnWidths }: SheetData) => {
  const sizes = new Float64Array(Math.min(16_384, Math.max(MIN_COLUMNS, lastColumn + 1 + SPARE)));
  sizes.fill(columnWidth);
  for (const { from, to, width } of columnWidths) sizes.fill(width, from, to + 1);
  return createAxis(sizes);
};

export const countOn = (axis: Axis) => axis.length - 1;

/** The one that is `offset` pixels in. */
export const findAt = (axis: Axis, offset: number) => {
  let low = 0;
  let high = axis.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (axis[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
};

export const nameColumn = (column: number) => {
  let name = '';
  for (let left = column + 1; left > 0; left = Math.floor((left - 1) / 26))
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
};

export const nameCell = (row: number, column: number) => `${nameColumn(column)}${row}`;

/** How much stays in place, unless that would leave too little room to scroll the rest. */
export const getFrozen = (axis: Axis, wanted: number, room: number) => {
  const count = Math.min(wanted, countOn(axis));
  return axis[count] > room * 0.6 ? 0 : count;
};

/** The next one that isn't hidden, or the same when there is none. */
export const step = (axis: Axis, from: number, by: number) => {
  const last = countOn(axis) - 1;
  const direction = Math.sign(by);
  let at = Math.min(last, Math.max(0, from + by));
  while (at > 0 && at < last && axis[at + 1] === axis[at]) at += direction;
  if (axis[at + 1] !== axis[at]) return at;
  return from;
};

/** The one at `from`, or the next that isn't hidden, going up (1) or down (-1) in number. */
export const findShown = (axis: Axis, from: number, direction: 1 | -1) => {
  const isHidden = (at: number) => axis[at + 1] === axis[at];
  let at = from;
  while (isHidden(at) && at + direction >= 0 && at + direction < countOn(axis)) at += direction;
  return isHidden(at) ? from : at;
};

export const isIn = ({ top, bottom, left, right }: Merge, row: number, column: number) =>
  row >= top && row <= bottom && column >= left && column <= right;
