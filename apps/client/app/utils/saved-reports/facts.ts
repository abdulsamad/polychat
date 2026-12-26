import { getTableDates } from './compare';
import type { ColumnFacts, FileFacts, TableFacts } from './tables';
import type { ExpectedColumn, ExpectedFile, ExpectedTable } from './schema';
import { countOf, formatNumber, formatSpan, listNames, type Difference } from './words';

/*
 * The new file beside the first one, shown with every result whether or not anything is marked: a
 * total that is off is easier to see for a person who knows the shop than for a rule.
 */

/** One line of the table: each part goes on a row of its own. */
export interface FactLine {
  label: string;
  now: string[];
  before: string[];
  /** Something about it is worth a look, which is said in words elsewhere. */
  isMarked: boolean;
  /** A column or value the first file didn't have, or one that is gone. */
  isNew?: boolean;
}

export interface FactTable {
  /** Of the sheet, when the code opens several. */
  name?: string;
  lines: FactLine[];
}

const MAX_VALUES = 5;

const describeRows = ({ rows, isPart }: ExpectedTable) => [
  `${isPart ? 'first ' : ''}${countOf(rows, 'row')}`,
];

const describeDates = ({ dates, blank, odd }: ExpectedColumn) =>
  dates
    ? [
        formatSpan(dates),
        countOf(dates.days, 'day'),
        ...(blank ? [`${formatNumber(blank)} blank`] : []),
        ...(odd ? [`${formatNumber(odd)} not ${odd === 1 ? 'a date' : 'dates'}`] : []),
      ]
    : ['No dates'];

const describeNumbers = ({ numbers, blank, odd }: ExpectedColumn) => {
  if (!numbers) return ['No numbers'];
  const { count, sum, largest, zero, negative } = numbers;
  return [
    ...(sum !== undefined && largest !== undefined
      ? [
          `total ${formatNumber(sum, true)}`,
          `average ${formatNumber(sum / count)}`,
          `largest ${formatNumber(largest, true)}`,
        ]
      : [countOf(count, 'number')]),
    ...(blank ? [`${formatNumber(blank)} blank`] : []),
    ...(zero ? [`${formatNumber(zero)} zero`] : []),
    ...(negative ? [`${formatNumber(negative)} below zero`] : []),
    ...(odd ? [`${formatNumber(odd)} not ${odd === 1 ? 'a number' : 'numbers'}`] : []),
  ];
};

/** Words the code has are counted in both files. Other values are only shown of the new one. */
const describeKinds = ({ kinds, words = [], values }: ColumnFacts, known: readonly string[]) => [
  ...(kinds === undefined ? [] : [countOf(kinds, 'different value')]),
  ...(values
    ? values.slice(0, MAX_VALUES).map(({ text, count }) => `${text}: ${formatNumber(count)}`)
    : known.map((text) => {
        const rows = words.find((word) => word.text === text)?.rows ?? 0;
        return `${text}: ${formatNumber(rows)}`;
      })),
];

const isNumber = ({ type }: ExpectedColumn) => type === 'number';
const isDate = ({ type }: ExpectedColumn) => type === 'date';

const describeTable = (
  old: ExpectedTable,
  next: TableFacts,
  isMarked: (line: string, isColumn?: boolean) => boolean
): FactLine[] => {
  const columns = new Map(next.columns.map((column) => [column.name, column]));
  const lines: FactLine[] = [
    {
      label: 'Rows',
      now: describeRows(next),
      before: describeRows(old),
      isMarked: isMarked('rows', false),
    },
  ];
  const add = (
    column: ExpectedColumn,
    describe: (column: ColumnFacts) => string[],
    isNew?: boolean
  ) => {
    const now = columns.get(column.name);
    lines.push({
      label: column.name,
      now: now ? describe(now) : ['Missing'],
      before: describe(column),
      isMarked: isMarked(column.name),
      isNew,
    });
  };
  // The code's own columns first. The rest counts too, since a name in the code is easy to miss.
  const ordered = [...old.columns].sort((a, b) => Number(b.isUsed ?? 0) - Number(a.isUsed ?? 0));
  ordered.filter(isDate).forEach((column) => add(column, describeDates));
  ordered.filter(isNumber).forEach((column) => add(column, describeNumbers));
  for (const column of ordered) {
    if (isDate(column) || isNumber(column)) continue;
    const now = columns.get(column.name);
    const known = column.words?.map(({ text }) => text) ?? [];
    const hasNewKinds = column.kinds !== undefined && now?.kinds !== column.kinds;
    if (known.length || hasNewKinds || (column.isUsed && !now))
      add(column, (item) => describeKinds(item, known), hasNewKinds);
  }
  const names = new Set(old.columns.map(({ name }) => name));
  for (const column of next.columns) {
    if (names.has(column.name)) continue;
    const now = isNumber(column)
      ? describeNumbers(column)
      : isDate(column)
        ? describeDates(column)
        : describeKinds(column, []);
    lines.push({
      label: column.name,
      now: now.length ? now : ['New column'],
      before: ['Not there'],
      isMarked: false,
      isNew: true,
    });
  }
  const gone = old.columns.filter(({ name, isUsed }) => !isUsed && !columns.has(name));
  const unsaid = gone.filter((column) => !isDate(column) && !isNumber(column));
  if (unsaid.length)
    lines.push({
      label: 'Gone',
      now: [listNames(unsaid.map(({ name }) => name))],
      before: [],
      isMarked: false,
      isNew: true,
    });
  const dated = new Set(old.columns.filter(isDate).map(({ name }) => name));
  const getRank = ({ label, isMarked: marked, isNew }: FactLine) =>
    label === 'Rows' ? 0 : dated.has(label) ? 1 : marked ? 2 : isNew ? 3 : 4;
  return lines.sort((a, b) => getRank(a) - getRank(b));
};

/** `place` is the file's among the report's. */
export const getFactTables = (
  expected: ExpectedFile,
  facts: FileFacts,
  differences: readonly Difference[],
  place = 0
): FactTable[] => {
  const marked = new Set(
    differences.filter(({ level }) => level === 'warn').flatMap(({ about = [] }) => about)
  );
  return expected.tables.flatMap((old, at) => {
    const next = facts.tables.find(({ goesWith }) => goesWith === at);
    if (!next) return [];
    const isMarked = (line: string, isColumn = true) =>
      marked.has(`${place}:${at}:${line}`) || (isColumn && marked.has(line));
    const name = expected.tables.length > 1 ? next.name : undefined;
    return [{ name, lines: describeTable(old, next, isMarked) }];
  });
};

const MAX_SHEETS = 3;

/** "1,204 rows, 1 Nov 2025 to 30 Nov 2025", for each sheet the report uses */
export const describeFacts = ({ tables, sheets }: FileFacts) =>
  [
    ...tables.slice(0, MAX_SHEETS).map((table) => {
      const dates = getTableDates(table);
      const text = [...describeRows(table), ...(dates ? [formatSpan(dates)] : [])].join(', ');
      return sheets.length > 1 ? `"${table.name}": ${text}` : text;
    }),
    ...(tables.length > MAX_SHEETS ? [countOf(tables.length - MAX_SHEETS, 'more sheet')] : []),
  ].join('; ');

const typeNames = { csv: 'CSV', json: 'JSON', xlsx: 'Excel', parquet: 'Parquet' };

/** "CSV file with "Date", "Region" and "Total"" */
export const describeExpected = ({ type, tables }: ExpectedFile) => {
  const [first] = tables;
  const holds =
    tables.length > 1
      ? countOf(tables.length, 'sheet')
      : first?.columns.length && listNames(first.columns.map(({ name }) => name));
  return `${typeNames[type]} file${holds ? ` with ${holds}` : ''}`;
};
