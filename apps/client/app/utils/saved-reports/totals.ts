import type { Cell, Table } from '@/utils/data-check/parse';
import { isMissing } from '@/utils/data-check/parse';
import { readValue } from '@/utils/data-check/values';

/*
 * Rows that add up others, wherever they are: a total at the end, or one under each group. The data
 * check only looks at the end, which is enough to describe a file but not to trust a sum.
 */

export interface TotalRow {
  at: number;
  /** Empty when the row has numbers only. */
  label: string;
  labelColumn?: number;
  /** A line of text under the table, such as who made it. */
  isNote?: boolean;
  /** Nothing but totals and blank rows after it. */
  isLast: boolean;
}

const words =
  '(?:totals?|summe|gesamt(?:summe|betrag)?|somme|suma|totale|totaal|totalt|summa|razem|' +
  '\u0438\u0442\u043e\u0433\u043e|\u0432\u0441\u0435\u0433\u043e|\u5408\u8a08|\u5408\u8ba1|\u603b\u8ba1|\u7e3d\u8a08|\ud569\uacc4)';
/** Anywhere in the text: "North total", "Total for May", "Subtotal". */
export const namesTotal = new RegExp(`(?:^|[^\\p{L}])(?:sub-?\\s?)?${words}(?!\\p{L})`, 'iu');
const onlyTotal = new RegExp(`^(?:grand |sub-?\\s?)?${words}\\s*:?$|^sum\\s*:?$`, 'iu');
const onlyAverage =
  /^(?:average|avg|mean|median|durchschnitt|mittelwert|moyenne|promedio)\.?\s*:?$/i;

const MAX_LABEL = 60;
const isFilled = (cell: Cell) => cell !== undefined && String(cell).trim() !== '';

export const toNumber = (cell: Cell) => {
  if (typeof cell === 'number') return cell;
  if (typeof cell !== 'string' || !/\d/.test(cell)) return undefined;
  const reading = readValue(cell);
  return reading.kind === 'number' ? (reading.point ?? reading.comma) : undefined;
};

export const findTotalRows = ({ columns, rows, source }: Table): TotalRow[] => {
  const isBlank = (cell: Cell) => isMissing(cell, source) || !isFilled(cell);
  const facts = columns.map(({ cells }) => {
    let filled = 0;
    let numbers = 0;
    for (let row = 0; row < rows; row += 1) {
      if (isBlank(cells[row])) continue;
      filled += 1;
      if (toNumber(cells[row]) !== undefined) numbers += 1;
    }
    return { cells, filled, isNumber: numbers > filled * 0.8, isUsual: filled >= rows * 0.8 };
  });
  const amounts = facts.filter(({ isNumber }) => isNumber);
  const others = facts.filter(({ isNumber, isUsual }) => !isNumber && isUsual);
  if (rows < 4) return [];

  const found: Omit<TotalRow, 'isLast'>[] = [];
  const all = amounts.map(() => 0);
  const group = amounts.map(() => 0);
  let inGroup = 0;
  let inAll = 0;
  let lastReal = -1;
  for (let at = 0; at < rows; at += 1) {
    const values = amounts.map(({ cells }) => toNumber(cells[at]));
    const labelColumn = facts.findIndex(({ cells: { [at]: cell }, isNumber }) => {
      if (typeof cell !== 'string' || cell.length > MAX_LABEL) return false;
      if (isNumber && toNumber(cell) !== undefined) return false;
      const text = cell.trim();
      return namesTotal.test(text) || onlyTotal.test(text) || onlyAverage.test(text);
    });
    const label = labelColumn >= 0 ? String(facts[labelColumn].cells[at]).trim() : '';
    const labelled = facts[labelColumn];
    const gaps = others.filter((column) => column !== labelled && isBlank(column.cells[at])).length;
    const possibleGaps = others.filter((column) => column !== labelled).length;
    const isSum = (sums: readonly number[], count: number) =>
      count > 1 &&
      values.some(
        (value, index) =>
          value !== undefined &&
          value !== 0 &&
          Math.abs(value - sums[index]) <= Math.max(1e-6, Math.abs(sums[index]) * 1e-6)
      );
    const addsUp = isSum(group, inGroup) || isSum(all, inAll);
    const isEmpty = facts.every(({ cells }) => isBlank(cells[at]));
    const isTotal =
      !isEmpty &&
      (label
        ? addsUp ||
          (possibleGaps > 0 && gaps * 2 >= possibleGaps) ||
          (onlyTotal.test(label) && at === rows - 1)
        : gaps > 0 && gaps * 2 >= possibleGaps && addsUp);
    if (isTotal) {
      found.push({ at, label, ...(label && { labelColumn }) });
      group.fill(0);
      inGroup = 0;
      continue;
    }
    if (isEmpty) continue;
    lastReal = at;
    inGroup += 1;
    inAll += 1;
    values.forEach((value = 0, index) => {
      all[index] += value;
      group[index] += value;
    });
  }
  // A label that most rows have is a kind of row, not a total.
  if (found.length > rows / 3) return [];
  for (let at = lastReal; at > 0 && columns.length > 2; at -= 1) {
    const filled = facts.flatMap(({ cells }, column) => (isBlank(cells[at]) ? [] : [column]));
    const [labelColumn] = filled;
    const cell = facts[labelColumn]?.cells[at];
    if (filled.length !== 1 || typeof cell !== 'string') break;
    found.push({ at, label: cell.trim().slice(0, MAX_LABEL), labelColumn, isNote: true });
    lastReal = at - 1;
  }
  return found.map((row) => ({ ...row, isLast: row.at > lastReal })).sort((a, b) => a.at - b.at);
};
