/*
 * Rows at the end of a table that aren't part of it: a total, an average, and a note under them.
 * Left in, they would double every sum and stretch every range.
 */
import { isFilled, type Cell } from './parse';

export interface EndRow {
  at: number;
  kind: 'total' | 'average' | 'note';
  label: string;
}

/** A column as this needs it: `getNumber` is undefined for a cell that isn't a number. */
export interface TotalsColumn {
  cells: readonly Cell[];
  /** Whether its numbers are only labels. */
  isCode: boolean;
  getNumber: (row: number) => number | undefined;
  /** Of the whole column. */
  sum: number;
  max: number;
  count: number;
  filled: number;
}

const LAST = 3;
/** Fewer amounts than this can add up to the next one by chance. */
const MIN_ADDED = 3;
const totalWords =
  '(?:grand |sub-? ?)?(?:totals?|sum|summe|gesamt(?:summe|betrag)?|somme|suma|totale|totaal|totalt|summa|razem|' +
  '\u0438\u0442\u043e\u0433\u043e|\u0432\u0441\u0435\u0433\u043e|\u5408\u8a08|\u5408\u8ba1|\u603b\u8ba1|\u7e3d\u8a08|\ud569\uacc4)';
const onlyTotal = new RegExp(
  `^${totalWords}(?: g[e\u00e9]n[e\u00e9]ral)?(?: (?:19|20)\\d{2})?\\s*:?$`,
  'i'
);
const startsAsTotal = new RegExp(`^${totalWords}(?!\\p{L})`, 'iu');
const namesAverage =
  /(?:^|[^\p{L}])(?:average|avg|mean|median|durchschnitt|mittelwert|moyenne|promedio)(?!\p{L})/iu;

export const findEndRows = (columns: readonly TotalsColumn[], rows: number): EndRow[] => {
  const isUsed = (row: number) => columns.some(({ cells }) => isFilled(cells[row]));
  const last: number[] = [];
  for (let row = rows - 1; row > 2 && last.length < LAST && row > rows - 20; row -= 1)
    if (isUsed(row)) last.unshift(row);
  const amounts = columns.filter(({ isCode, count }) => !isCode && count > 3);

  const found: EndRow[] = [];
  for (const at of last) {
    const text = columns
      .slice(0, 3)
      .filter(({ getNumber }) => getNumber(at) === undefined)
      .map(({ cells }) => cells[at])
      .find((cell): cell is string => typeof cell === 'string' && cell.trim() !== '');
    const label = text?.replace(/^[\u0000-\u0003]/, '').trim() ?? '';

    let equal = 0;
    let isLargest = amounts.length > 0;
    let means = 0;
    let seen = 0;
    for (const { getNumber, sum, max, count } of amounts) {
      const value = getNumber(at);
      if (value === undefined) continue;
      seen += 1;
      // Everything above it, without totals already found.
      let above = sum;
      let counted = count;
      for (let row = at; row < rows; row += 1) {
        const later = getNumber(row);
        if (later === undefined) continue;
        above -= later;
        counted -= 1;
      }
      for (const end of found) {
        const earlier = getNumber(end.at);
        if (earlier === undefined) continue;
        above -= earlier;
        counted -= 1;
      }
      if (value < max) isLargest = false;
      // Marks of 0 and 1 easily add up, and zeros add nothing.
      let added = 0;
      for (let row = 0; row < at && added < MIN_ADDED; row += 1) if (getNumber(row)) added += 1;
      if (added < MIN_ADDED || !above) continue;
      const loose = label && startsAsTotal.test(label) ? 0.005 : 1e-6;
      if (Math.abs(value - above) <= Math.abs(above) * loose) equal += 1;
      if (Math.abs(value - above / counted) <= Math.abs(above / counted) * 0.01) means += 1;
    }
    const gaps = columns.filter(
      ({ cells, filled }) => filled > rows * 0.8 && !isFilled(cells[at])
    ).length;
    const isAlone = !columns.slice(0, 3).some(({ cells }) => {
      for (let row = 0; row < last[0]; row += 1) if (cells[row] === text) return true;
      return false;
    });

    if (
      equal > 1 ||
      (label && isAlone && onlyTotal.test(label) && (equal || gaps || isLargest)) ||
      (label && isAlone && startsAsTotal.test(label) && equal)
    )
      found.push({ at, kind: 'total', label });
    else if (
      label &&
      isAlone &&
      namesAverage.test(label) &&
      // Under a total, or the mean in every column. Close in one happens by chance.
      (found.length || (means && means === seen))
    )
      found.push({ at, kind: 'average', label });
    else if (
      found.length &&
      label &&
      columns.length > 1 &&
      columns.filter(({ cells }) => isFilled(cells[at])).length === 1
    )
      found.push({ at, kind: 'note', label });
  }
  // Tax between a subtotal and a total belongs to them.
  const [first, end] = [found[0]?.at, found.findLast(({ kind }) => kind !== 'note')?.at ?? -1];
  return last.flatMap((at): EndRow[] => {
    const known = found.find((row) => row.at === at);
    if (known) return [known];
    if (!(at > first && at < end)) return [];
    const label = columns.map(({ cells }) => cells[at]).find((cell) => typeof cell === 'string');
    return [{ at, kind: 'total', label: String(label ?? '').trim() }];
  });
};
