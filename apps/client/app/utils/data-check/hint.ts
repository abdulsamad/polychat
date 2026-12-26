/* The line on a file's chip, apart from the rest since every page with a composer loads it. */
import type { DataCheckResult, Finding } from './types';
import { cleanText } from './values';

export const countOf = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** What to look at first, apart from what is often as it should be. */
export const splitFindings = (findings: readonly Finding[]) => ({
  things: findings.filter(({ isNote }) => !isNote),
  notes: findings.filter(({ isNote }) => isNote),
});

/** One line for the file's chip. */
export const describeHint = (result: DataCheckResult) => {
  if ('failure' in result) {
    const { failure } = result;
    return failure === 'empty'
      ? 'Empty file'
      : failure === 'not-json'
        ? 'Not valid JSON'
        : failure === 'not-csv'
          ? 'Not a CSV file'
          : failure === 'not-parquet'
            ? 'Not a Parquet file'
            : failure === 'encrypted'
              ? 'Encrypted file'
              : failure === 'no-table'
                ? 'No table in it'
                : undefined;
  }
  const { rows, share, findings, tables, table, source } = result.check;
  const place = tables.length > 1 ? `${cleanText(tables[table].name, 24)}: ` : '';
  // The others may well have something to check.
  const others =
    tables.length > 1
      ? ` (1 of ${tables.length.toLocaleString()} ${source === 'json' ? 'lists' : 'sheets'})`
      : '';
  if (!rows) return `${place}no rows${others}`;
  const { things, notes } = splitFindings(findings);
  const found = things.length
    ? `${countOf(things.length, 'thing')} to check`
    : notes.length
      ? countOf(notes.length, 'note')
      : 'nothing odd found';
  const size = countOf(rows, 'row');
  return `${place}${share === undefined ? `${size}, ${found}` : `${found} in the first ${size}`}${others}`;
};
