/*
 * Every kind of finding, in the order they are shown: what breaks the table first, then what is only
 * worth a look. The words are short, without statistics terms, and never call a value wrong when it
 * is only unusual.
 */
import { countOf } from './hint';
import type { DataCheck, Example, Finding, FindingItem } from './types';

const list = new Intl.ListFormat('en', { type: 'conjunction' });
const orList = new Intl.ListFormat('en', { type: 'disjunction' });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

export const formatShare = (share: number) => {
  const percent = share * 100;
  return percent < 1
    ? 'under 1%'
    : percent > 99 && percent < 100
      ? 'over 99%'
      : `${Math.round(percent)}%`;
};

export const quote = (text: string) =>
  text === '(spaces)' ? 'only spaces' : text === '(empty text)' ? 'empty text' : `"${text}"`;

const place = ({ text, row }: Example) =>
  `${quote(text)}${row ? ` (row ${row.toLocaleString()})` : ''}`;

/** With `total`, an example that is all of it doesn't say its count again. */
const describeExamples = ({ examples = [] }: Pick<FindingItem, 'examples'>, total?: number) =>
  list.format(
    examples.map((example) =>
      example.count && example.count > 1 && example.count !== total
        ? `${quote(example.text)} (${example.count.toLocaleString()} times)`
        : place(example)
    )
  );

const describeRows = ({ count, examples = [] }: FindingItem) => {
  const rows = examples.flatMap(({ row }) => (row ? [row.toLocaleString()] : []));
  if (!rows.length) return '';
  const more = count - rows.length;
  return `${count === 1 ? 'Row' : 'Rows'} ${more > 0 ? `${rows.join(', ')} and ${more.toLocaleString()} more` : list.format(rows)}`;
};

const outOf = ({ count, total }: Pick<FindingItem, 'count' | 'total'>) =>
  total ? `${count.toLocaleString()} of ${total.toLocaleString()}` : count.toLocaleString();

const countWords = (words: readonly Example[]) =>
  words.reduce((all, { count = 1 }) => all + count, 0);

/** Names the words that Python takes for blank, since "NA" may stand for North America. */
const describeMissing = ({ count, total = 0, words = [], standIns = [] }: FindingItem) => {
  const said = countWords(words);
  const kept = countWords(standIns);
  const say = (number: number, all: readonly Example[]) =>
    `${number === 1 ? 'says' : 'say'} ${orList.format(all.map(({ text }) => quote(text)))}`;
  return [
    said === count
      ? `${outOf({ count, total })} ${say(count, words)}, which Python reads as blank`
      : `${outOf({ count, total })} blank (${formatShare(count / total)})`,
    said &&
      said < count &&
      `${said.toLocaleString()} of them ${say(said, words)}, which Python reads as blank`,
    kept && `${kept.toLocaleString()} more ${say(kept, standIns)}, which Python keeps as text`,
  ]
    .filter(Boolean)
    .join('. ');
};

const describeBoth = ({ examples = [] }: FindingItem) =>
  `both ${list.format(examples.slice(0, 2).map(place))}`;
const describeWays = ({ examples = [] }: FindingItem) =>
  list.format(
    examples.map(({ text, count = 1 }) => `${count.toLocaleString()} like ${quote(text)}`)
  );
const describeText = (item: FindingItem) =>
  item.count === item.total
    ? `all ${item.count.toLocaleString()}, such as ${quote(item.examples![0].text)}`
    : `${outOf(item)}, ${item.count > item.examples!.length ? 'such as ' : ''}${describeExamples(item)}`;
const describeCells = (item: FindingItem) =>
  `${countOf(item.count, 'cell')} with ${describeExamples(item, item.count)}`;

/** What the title and the reason of a finding can depend on. */
interface Facts {
  items: FindingItem[];
  /** Of the first item. */
  first: FindingItem;
  count: number;
  /** How many items there are, as "2 columns". */
  columns: string;
  isOne: boolean;
  isNote?: boolean;
  source?: DataCheck['source'];
}

interface KindOfFinding {
  title: string | ((facts: Facts) => string);
  /** How it was decided, or what to do about it. */
  why: string | ((facts: Facts) => string);
  /** One line for each item. */
  line?: (item: FindingItem) => string;
  /** Often as it should be, so it doesn't count as a thing to check. */
  isNote?: true;
}

const have = ({ columns, isOne }: Facts) => `${columns} ${isOne ? 'has' : 'have'}`;
const getRow = ({ examples }: FindingItem) => examples?.[0].row?.toLocaleString() ?? '';

const kinds = {
  'open-quote': {
    title: 'A quote mark is never closed',
    why: ({ first }) =>
      `It opens on row ${getRow(first)}. From there on, quote marks were read as plain text.`,
  },
  'uneven-rows': {
    title: "Some rows don't line up with the headings",
    why: 'Often this is a separator inside a value that has no quotes around it.',
    line: (item) =>
      `${describeRows(item)} ${item.count === 1 ? 'is' : 'are'} ${item.type === 'list' ? 'longer than the headings, so the extra cells were left out' : 'shorter than the rest, so the missing cells count as blank'}`,
  },
  'lines-above': {
    title: ({ first }) => `The table starts on row ${getRow(first)}`,
    why: 'What is above it fills fewer columns, like a title or a note, so it was left out here. Python has to be told to skip it.',
  },
  'two-headings': {
    title: 'The headings take up two rows',
    why: ({ first }) =>
      `They were joined here, as in ${quote(first.examples![0].text)}. Python has to be told that there are two.`,
  },
  'no-headings': {
    title: 'There are no headings',
    why: 'The first row looks like data, so the columns are only numbered here.',
  },
  'same-headings': {
    title: ({ isOne }) => (isOne ? 'Two columns share a heading' : 'Some columns share a heading'),
    why: 'It is easy to use the wrong one by mistake.',
    line: ({ count }) => `used ${count === 2 ? 'twice' : `${count} times`}`,
  },
  'blank-headings': {
    title: (facts) => `${have(facts)} no heading`,
    why: 'The cells below it are filled in.',
  },
  encoding: {
    title: ({ isNote }) =>
      isNote ? 'Saved in an older text format' : 'Some text may look wrong here',
    why: ({ isNote }) =>
      `${isNote ? '' : 'The file is in an older text format. '}If the text looks wrong, save the file again as CSV UTF-8.`,
  },
  garbled: {
    title: 'Some letters look garbled',
    why: 'This happens when text is saved in one format and opened in another.',
    line: describeCells,
  },
  errors: {
    title: 'Some cells hold spreadsheet errors',
    why: 'A formula there could not be worked out.',
    line: describeCells,
  },
  'no-results': {
    title: ({ count }) =>
      `${countOf(count, 'formula')} ${count === 1 ? 'has' : 'have'} no saved result`,
    why: 'They count as blank here. Open the file in Excel, save it and attach it again.',
    line: (item) => `${countOf(item.count, 'cell')}: ${describeRows(item).toLowerCase()}`,
  },
  'total-row': {
    title: ({ items }) => {
      const rows = items.filter(({ type }) => type !== 'text').map(getRow);
      return rows.length === 1
        ? `Row ${rows[0]} looks like a total`
        : `Rows ${list.format(rows)} look like totals`;
    },
    why: ({ isOne }) =>
      isOne
        ? 'It is left out of the numbers below. Leave it out too when you add up a column.'
        : 'They are left out of the numbers below. Leave them out too when you add up a column.',
    line: (item) => {
      const { text } = item.examples![0];
      return `Row ${getRow(item)} ${item.type === 'text' ? `looks like a note: ${quote(text)}` : text ? `says ${quote(text)}` : 'adds up the rows above it'}`;
    },
  },
  'lost-digits': {
    title: 'Some long numbers were cut short',
    why: 'A spreadsheet shortened them when it saved this file, and the missing digits are not in it.',
    line: describeCells,
  },
  mixed: {
    title: (facts) => `${have(facts)} values that don't fit`,
    why: 'At least 8 in 10 values there are of one kind, and these are not.',
    line: (item) => {
      const [one, all] = item.expected
        ? ['an email address', 'email addresses']
        : item.type === 'date'
          ? ['a date', 'dates']
          : ['a number', 'numbers'];
      return `${outOf(item)} ${item.count === 1 ? `isn't ${one}` : `aren't ${all}`}: ${describeExamples(item)}`;
    },
  },
  'number-text': {
    title: 'Some numbers are stored as text',
    why: ({ source }) =>
      source === 'json' || source === 'parquet'
        ? `They are ${source === 'json' ? 'in quotes' : 'kept as text in the file'}, so a program has to turn them into numbers first.`
        : 'Excel leaves these out when it adds up the column.',
    line: describeText,
  },
  'date-text': {
    title: (facts) => `${have(facts)} dates stored as text`,
    why: ({ items, source }) =>
      `They look like dates, but the ${source === 'parquet' ? 'file' : 'workbook'} keeps them as text, so ${items.every(({ areSortable }) => areSortable) ? 'a program has to turn them into dates first' : 'sorting them may go wrong'}.`,
    line: describeText,
  },
  'number-styles': {
    title: 'Numbers are written in more than one way',
    why: 'The signs or separators differ within the column, so some may be misread or skipped.',
    line: describeBoth,
  },
  'mixed-currencies': {
    title: ({ columns, isOne }) => `${columns} ${isOne ? 'mixes' : 'mix'} currencies`,
    why: 'Adding it up would mix different money, so no average is given.',
    line: describeWays,
  },
  'mixed-percent': {
    title: ({ columns, isOne }) =>
      `${columns} ${isOne ? 'mixes' : 'mix'} percentages and plain numbers`,
    why: 'Without its percent sign, 4.5% would count as 4.5 next to a 0.045, so no average is given.',
    line: describeWays,
  },
  'unclear-numbers': {
    title: 'Some numbers can be read two ways',
    why: "Nothing in the file shows whether that mark is for decimals or thousands, so they aren't added up here.",
    line: ({ examples, middle }) =>
      `${place(examples![0])} could be ${[middle!.q1, middle!.q3]
        .map((text) => Number(text).toLocaleString(undefined, { maximumFractionDigits: 15 }))
        .join(' or ')}`,
  },
  'date-styles': {
    title: 'Dates are written in more than one way',
    why: 'Mixed styles are easily misread or skipped.',
    line: describeBoth,
  },
  'unclear-dates': {
    title: 'Some dates can be read two ways',
    why: 'No date in the column shows whether the day or the month comes first.',
    line: ({ examples, middle }) =>
      `${place(examples![0])} could be ${longDay.format(new Date(middle!.q1))} or ${longDay.format(new Date(middle!.q3))}`,
  },
  'same-rows': {
    title: ({ count }) =>
      `${countOf(count, 'row')} ${count === 1 ? 'repeats' : 'repeat'} an earlier one`,
    why: 'Every cell is the same. They can be real, such as two equal payments on one day.',
    line: describeRows,
  },
  spellings: {
    title: 'The same word is written in different ways',
    why: 'They differ in capitals or spacing, or by a short form such as Y for yes, so they would be counted apart.',
    line: (item) =>
      `${describeExamples(item)}${item.count > 1 ? `. ${countOf(item.count - 1, 'more word')} like this` : ''}`,
  },
  spaces: {
    title: 'Some text has stray spaces around it',
    why: 'They are hard to see, but keep it from matching the same word without them.',
    line: ({ type, count, examples }) =>
      type === 'text'
        ? 'in the heading itself'
        : `${countOf(count, 'cell')}, such as ${place(examples![0])}`,
  },
  'far-off': {
    title: (facts) => `${have(facts)} values far from the rest`,
    why: 'Much higher or lower than most of the column. They may well be right.',
    line: (item) => {
      const { q1, q3 } = item.middle!;
      const range =
        item.type === 'date' ? [q1, q3].map((at) => day.format(new Date(at))) : [q1, q3];
      const more = item.count - countWords(item.examples!);
      return `${describeExamples(item)}${more > 0 ? `, and ${more.toLocaleString()} more` : ''}. Half of the column is between ${range.join(' and ')}`;
    },
    isNote: true,
  },
  labels: {
    title: (facts) => `${have(facts)} words among other values`,
    why: 'They look like answers of their own, such as a grade or a result. Because of them, Python reads the whole column as text.',
    line: (item) => `${outOf(item)}: ${describeExamples(item)}`,
    isNote: true,
  },
  missing: {
    title: (facts) => `${have(facts)} blank cells`,
    why: ({ items, source }) =>
      source === 'json'
        ? 'The value is empty, null or not there at all.'
        : items.some(({ words }) => words)
          ? 'If one of these words is a real answer, Python has to be told to keep it.'
          : 'Often that is how it should be. Averages leave them out.',
    line: describeMissing,
    isNote: true,
  },
  placeholders: {
    title: 'Some cells may stand for blank',
    why: ({ source }) =>
      `They hold ${source === 'parquet' ? 'empty text, ' : ''}a dash, spaces or a word for "no value".`,
    line: describeCells,
    isNote: true,
  },
  'empty-rows': {
    title: ({ count }) => `${countOf(count, 'row')} ${count === 1 ? 'is' : 'are'} empty`,
    why: 'No cell in them is filled in.',
    line: describeRows,
    isNote: true,
  },
  'empty-columns': {
    title: ({ columns, isOne }) => `${columns} ${isOne ? 'is' : 'are'} empty`,
    why: 'No cell below the heading is filled in.',
    line: ({ type }) =>
      type === 'empty'
        ? 'no heading either, so it may come from a separator at the end of each row'
        : '',
    isNote: true,
  },
} satisfies Record<string, KindOfFinding>;

export type FindingKind = keyof typeof kinds;
export const findingKinds: Record<FindingKind, KindOfFinding> = kinds;

export interface FindingText {
  title: string;
  why: string;
  lines: { column?: string; text: string }[];
}

export const describeFinding = (
  { kind, items, isNote }: Finding,
  source?: DataCheck['source']
): FindingText => {
  const { title, why, line } = findingKinds[kind];
  const facts: Facts = {
    items,
    first: items[0],
    count: items.reduce((all, { count }) => all + count, 0),
    columns: countOf(items.length, 'column'),
    isOne: items.length === 1,
    isNote,
    source,
  };
  return {
    title: typeof title === 'string' ? title : title(facts),
    why: typeof why === 'string' ? why : why(facts),
    lines: items
      .map((item) => ({ column: item.column, text: line?.(item) ?? '' }))
      .filter(({ column, text }) => column || text),
  };
};
