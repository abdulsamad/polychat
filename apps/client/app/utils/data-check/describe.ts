/* The words for a check as a whole. Those for each finding are in findings.ts. */
import { DEMO_FILE_PROBLEM } from '@/utils/demo-files';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';
import { formatShare, quote, type FindingText } from './findings';
import { countOf } from './hint';
import type { ColumnSummary, ColumnType, DataCheck, DataCheckFailure, DataFileKind } from './types';
import { cleanText, formatDecimals } from './values';

export { describeFinding, type FindingText } from './findings';
export { countOf, describeHint, splitFindings } from './hint';

const list = new Intl.ListFormat('en', { type: 'conjunction' });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

export const columnTypeNames: Record<ColumnType, string> = {
  number: 'Number',
  date: 'Date',
  time: 'Time',
  'yes-no': 'Yes or no',
  category: 'Category',
  text: 'Text',
  code: 'ID or code',
  list: 'List',
  binary: 'Binary',
  empty: 'Empty',
};

export const describeSize = ({ rows, allRows, columnCount, share }: DataCheck) =>
  `${share === undefined || allRows ? '' : 'First '}${countOf(allRows ?? rows, 'row')}, ${countOf(columnCount, 'column')}`;

/** Said wherever only a part was read, since every count is then of that part alone. */
export const describePart = (
  { share, rows, allRows, columns, columnCount, source, rowLabels = [] }: DataCheck,
  isFromRun = false
) => {
  const isCut = share !== undefined;
  const leavesOutColumns = columns.length < columnCount;
  const isPart = isCut || leavesOutColumns;
  return [
    isCut &&
      `To stay fast, this check read only the first ${countOf(rows, 'row')}${!share ? '' : allRows ? ` (${formatShare(share)})` : `, about ${formatShare(share)} of the ${source === 'sheet' ? 'sheet' : 'file'}`}. Everything here is about that part.`,
    leavesOutColumns &&
      `${isCut ? 'It' : 'To stay fast, this check'} covers only the first ${columns.length.toLocaleString()} of ${countOf(columnCount, 'column')}, and it didn't look for repeated rows.`,
    isPart &&
      (isFromRun
        ? 'Download the file to see all of it.'
        : source === 'parquet'
          ? // It can unpack to more than Python has room for.
            "Your whole file is still attached. Python isn't limited to this part."
          : 'Your whole file is still attached, and Python can read all of it.'),
    rowLabels.length === 1 &&
      `"${rowLabels[0]}" labels the rows, as pandas saved it, so it isn't counted or checked as a column.`,
    rowLabels.length > 1 &&
      `${list.format(rowLabels.map((label) => `"${label}"`))} label the rows, as pandas saved them, so they aren't counted or checked as columns.`,
  ]
    .filter(Boolean)
    .join(' ');
};

/** A file that Run made isn't attached, and no model can be asked about it. */
export const describeFailure = (
  failure: DataCheckFailure,
  isFromRun = false,
  kind?: DataFileKind
) => {
  switch (failure) {
    case 'empty':
      return { title: 'This file is empty', detail: 'There is nothing in it to check.' };
    case 'missing':
      return { title: FILE_MISSING_TEXT, detail: 'Attach it again to check it.' };
    case 'not-loaded':
      return DEMO_FILE_PROBLEM;
    case 'damaged':
      return {
        title: "This file can't be opened",
        detail: isFromRun
          ? 'The code may not have written it correctly.'
          : 'It may be damaged. Save a new copy and attach that.',
      };
    case 'not-csv':
      return {
        title: "This isn't a CSV file",
        detail: isFromRun
          ? 'The code may have saved another kind of file under this name.'
          : 'Open it in Excel and save it as CSV or .xlsx.',
      };
    case 'not-json':
      return {
        title: "This isn't valid JSON",
        detail: 'A comma, quote or bracket may be missing, or the file may have been cut off.',
      };
    case 'not-parquet':
      return {
        title: "This isn't a Parquet file",
        detail: isFromRun
          ? 'The code may have saved another kind of file under this name.'
          : 'Save it as Parquet again, or attach it under its real name.',
      };
    case 'encrypted':
      return {
        title: 'This file is encrypted',
        detail: 'Save a copy without encryption to check it.',
      };
    case 'no-table':
      return {
        title: 'There is no table in this file',
        detail: 'The check needs a list of items, and this file has none.',
      };
    case 'too-big':
      return {
        title: 'This file is too big to check here',
        detail:
          kind !== 'parquet'
            ? 'You can still ask about it. Python can read all of it.'
            : isFromRun
              ? 'Download it to open it in another app.'
              : 'You can still ask about it. Python may still be able to read it.',
      };
    case 'too-slow':
      return {
        title: 'This took too long, so it was stopped',
        detail: isFromRun
          ? 'Download it to open it in another app.'
          : 'You can still ask about the file.',
      };
    case 'unavailable':
      return { title: "The check couldn't start", detail: 'Reload the page and try again.' };
  }
};

export const formatIn =
  ({ type, isYear, hasTimes, unit, decimals = 0 }: ColumnSummary) =>
  (value: number) => {
    if (type === 'date') return (hasTimes ? dayAndTime : day).format(new Date(value));
    if (isYear) return String(value);
    const text = formatDecimals(value, decimals);
    if (!unit) return text;
    return /^[A-Z%]/.test(unit)
      ? `${text}${unit === '%' ? '' : ' '}${unit}`
      : text.replace(/^-?/, `$&${unit}`);
  };

/** A column's values in a line or two. */
export const describeColumn = (column: ColumnSummary, rows: number): string[] => {
  const { type, numbers, values = [], distinct, missing, noNumbers, writtenWith } = column;
  if (!rows) return [];
  const format = formatIn(column);
  if (noNumbers) {
    return [
      noNumbers === 'unclear'
        ? "Decimals and thousands can't be told apart"
        : noNumbers === 'currencies'
          ? 'More than one currency'
          : 'Percentages and plain numbers',
    ];
  }
  const written = writtenWith ? `Written with ${list.format(writtenWith)}` : '';
  if (numbers) {
    const { min, max, median, mean, q1, q3 } = numbers;
    if (min === max) return [`Always ${format(min)}`, written].filter(Boolean);
    if (type === 'date') return [`${format(min)} to ${format(max)}`];
    // Whole numbers have no average of their own kind: 0.342 of a visit.
    const size = Math.abs(mean);
    const formatMean = formatIn({
      ...column,
      decimals: Math.max(column.decimals ?? 0, size < 1 ? 3 : size < 10 ? 2 : 1),
    });
    return [
      `${format(min)} to ${format(max)}`,
      column.isYear || rows < 4
        ? ''
        : `${Number.isFinite(mean) ? `Average ${formatMean(mean)}, middle` : 'Middle'} value ${format(median)}, half between ${format(q1)} and ${format(q3)}`,
      written,
    ].filter(Boolean);
  }
  if (type === 'empty') return ['No values'];
  if (type === 'date') return ["Day and month can't be told apart"];
  if (type === 'binary') return ['Raw bytes, not checked'];
  if (type === 'list') return ['Lists or nested parts, not checked'];
  if (distinct === 1 && values.length) return [`Always ${quote(values[0].text)}`];
  if (distinct === rows - missing) {
    return [`All different, such as ${list.format(values.map(({ text }) => quote(text)))}`];
  }
  const some = `, such as ${list.format(values.slice(0, 2).map(({ text }) => quote(text)))}`;
  return [`${countOf(distinct, 'different value')}${distinct > 50 && values.length ? some : ''}`];
};

const MAX_LINES = 5;

/** The question a press puts in the composer. */
export const askAbout = (
  fileName: string,
  { tables, table, share, rows }: DataCheck,
  findings: readonly FindingText[]
) => {
  const file = cleanText(fileName, 200);
  const place =
    tables.length > 1 ? `${JSON.stringify(cleanText(tables[table].name, 100))} in ${file}` : file;
  const part = share === undefined ? '' : ` (its first ${countOf(rows, 'row')})`;
  const parts = findings.map(({ title, why, lines }) =>
    [
      lines.length ? `${title}:` : `${title}. ${why}`,
      ...lines
        .slice(0, MAX_LINES)
        .map(({ column, text }) => `- ${[column, text].filter(Boolean).join(': ')}`),
      ...(lines.length > MAX_LINES ? [`- and ${lines.length - MAX_LINES} more`] : []),
    ].join('\n')
  );
  return [
    `In ${place}${part}, the data check found:`,
    ...parts,
    `${findings.length === 1 ? 'Does this' : 'Do these'} matter for my file? If so, what should I do?`,
  ].join(findings.length === 1 ? '\n' : '\n\n');
};
