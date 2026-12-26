import { describeFailure } from '@/utils/data-check/describe';
import type { DateSpan } from './fixed';
import type { ColumnFacts, FileFacts, TableFacts } from './tables';
import { namesTotal } from './totals';
import type { ExpectedColumn, ExpectedFile, ExpectedTable } from './schema';
import {
  countOf,
  foldName,
  formatNumber,
  getLikeness,
  listNames,
  note,
  sortDifferences,
  stop,
  warn,
  type Difference,
} from './words';

/*
 * A new file beside the first one. An error is easy to see, so a warning is for what would run
 * without one and give a wrong number. Anything that may well be right is a fact (facts.ts).
 */

const typeNames = {
  csv: 'a CSV file',
  json: 'a JSON file',
  xlsx: 'an Excel file',
  parquet: 'a Parquet file',
};
const AGAIN = 'then choose the file again';

/** Averages move from month to month, though rarely this much. */
const FAR_OFF = 4;
/** A word that fewer rows had may well be missing in another month. */
const MIN_WORD_ROWS = 5;
/** Of the days the first file covers. A short month or a few closed days stay within. */
const FEW_DAYS = 0.75;
const MANY_DAYS = 1.6;
/** With fewer days than this, one more or less is too much of it. */
const MIN_DAYS = 5;
/** Rows that come back this often are more than chance, even without an ID to tell them by. */
const MANY_REPEATS = 0.1;

/** Whether what is lost is clearly more than what always was. */
export const isMoreLost = (lost: number, rows: number, oldLost: number, oldRows: number) =>
  lost > 0 && (!oldLost || lost / rows >= (2 * oldLost) / Math.max(1, oldRows) + 0.02);

/** Which new heading a missing one may be now. A guess, and worded as one. */
const findRenamed = (missing: ExpectedColumn, old: ExpectedTable, next: ExpectedTable) => {
  const known = new Set(old.columns.map(({ name }) => name));
  const place = old.columns.indexOf(missing);
  const scored = next.columns.flatMap(({ name, type }, at) => {
    if (known.has(name)) return [];
    const likeness = getLikeness(missing.name, name);
    const isSamePlace = old.columns.length === next.columns.length && at === place;
    const isLikely = likeness >= 0.6 || (isSamePlace && type === missing.type);
    return isLikely ? [{ name, score: likeness + (isSamePlace ? 0.5 : 0) }] : [];
  });
  return scored.sort((a, b) => b.score - a.score)[0]?.name;
};

const compareHeadings = (old: ExpectedTable, next: ExpectedTable): Difference[] => {
  const names = new Set(next.columns.map(({ name }) => name));
  const used = old.columns.filter(({ isUsed }) => isUsed);
  const missing = used.filter(({ name }) => !names.has(name));
  if (missing.length > 1 && missing.length === used.length) {
    const gone = missing.map(({ name }) => name);
    return [
      warn(
        'None of the columns the report uses are here',
        `It uses ${listNames(gone)}. Make sure this is the right file.`,
        gone
      ),
    ];
  }
  return missing.map((column) => {
    const { name } = column;
    const now = findRenamed(column, old, next);
    if (!now)
      return warn(
        `"${name}" is missing`,
        'The report uses this column, so expect an error or a wrong result.',
        [name]
      );
    const rename = `ename it to "${name}" in your file, ${AGAIN}.`;
    return foldName(now) === foldName(name)
      ? warn(`"${now}" is written another way`, `The report looks for "${name}". R${rename}`, [
          name,
        ])
      : warn(`"${name}" is missing`, `It may be "${now}" now. If so, r${rename}`, [name]);
  });
};

/** Too few or too many days, by the days it has and by how far apart the first and last are. */
const compareDays = ({ name, dates: old }: ExpectedColumn, { dates }: ColumnFacts) => {
  if (!old || !dates || old.days < MIN_DAYS) return [];
  const ratios = [dates.days / old.days, (dates.to - dates.from) / (old.to - old.from)];
  const isFew = ratios.every((ratio) => ratio < FEW_DAYS);
  if (!isFew && !ratios.every((ratio) => ratio > MANY_DAYS)) return [];
  return [
    warn(
      `This file covers ${isFew ? 'fewer' : 'more'} days than the first one`,
      `"${name}" has ${countOf(dates.days, 'different day')}, and had ${formatNumber(old.days)}. ${isFew ? 'Some rows may be missing.' : 'It may hold more than one period.'}`,
      [name]
    ),
  ];
};

const compareColumn = (
  old: ExpectedColumn,
  next: ColumnFacts,
  isWhole: boolean,
  isPeriod: boolean
): Difference[] => {
  const { name, type } = old;
  const about = [name];
  const [count, oldCount] = [next, old].map(({ numbers, dates }) => (numbers ?? dates)?.count ?? 0);
  const { odd = 0, oddCell } = next;
  if (type === 'number' || type === 'date') {
    if (oldCount && !count && !odd)
      return [warn(`"${name}" is empty`, `It held ${type}s in the first file.`, about)];
    if (isMoreLost(odd, odd + count, old.odd ?? 0, (old.odd ?? 0) + oldCount)) {
      const example = oddCell ? `Row ${formatNumber(oddCell.row)} says "${oddCell.text}". ` : '';
      const [it, they] = odd === 1 ? ['it', 'it'] : ['them', 'they'];
      const fix = `Write ${it} like the first file did, ${AGAIN}.`;
      return [
        next.isFlipped
          ? warn(`Days and months changed places in "${name}"`, `${example}${fix}`, about)
          : {
              ...warn(
                `${count ? `${countOf(odd, 'cell')} in ` : ''}"${name}" may be read wrong`,
                `${example}If so, ${they} may stop the report, be left out or count as another ${type}. ${fix}`,
                about
              ),
              isGuess: true,
            },
      ];
    }
  }

  const differences: Difference[] = [];
  const [average, oldAverage] = [next, old].map(({ numbers }) =>
    numbers?.sum === undefined ? 0 : numbers.sum / numbers.count
  );
  const ratio = oldAverage ? average / oldAverage : 0;
  const isFarOff = (times: number) => times >= FAR_OFF || (times > 0 && times <= 1 / FAR_OFF);
  // Money in and out nearly cancel, so their average moves a lot. Another unit moves all of it.
  const isMixed = [next, old].some(
    ({ numbers }) =>
      numbers && numbers.negative > 0 && numbers.negative + numbers.zero < numbers.count
  );
  if (
    isFarOff(ratio) &&
    (!isMixed || isFarOff((next.numbers?.largest ?? 0) / (old.numbers?.largest || 1)))
  ) {
    const times = Number(Math.max(ratio, 1 / ratio).toPrecision(ratio < 10 && ratio > 0.1 ? 1 : 2));
    differences.push(
      warn(
        `The numbers in "${name}" are about ${formatNumber(times)} times ${ratio > 1 ? 'higher' : 'lower'}`,
        `The average is ${formatNumber(average)}, and it was ${formatNumber(oldAverage)}. The unit may have changed, such as cents for dollars.`,
        about
      )
    );
  }
  if (isPeriod && isWhole) differences.push(...compareDays(old, next));
  if (type === 'number' && old.isUsed && !old.blank && next.blank)
    differences.push({
      ...warn(
        `${countOf(next.blank, 'cell')} in "${name}" ${next.blank === 1 ? 'is' : 'are'} blank`,
        'There were none in the first file. The report may leave them out without saying so.',
        about
      ),
      isGuess: true,
    });
  if (next.again)
    differences.push(
      warn(
        `"${next.again.text}" is in "${name}" more than once`,
        `Row ${formatNumber(next.again.row)} has it again. The report looks rows up by it, and each was there once in the first file, so some numbers may be counted twice.`,
        about
      )
    );
  // Which one is new isn't known, as only words in the code are kept of the first file.
  if (old.words && old.kinds && next.kinds && next.kinds > old.kinds)
    differences.push(
      warn(
        `"${name}" has ${formatNumber(next.kinds)} different values, not ${formatNumber(old.kinds)}`,
        `The code looks for ${listNames(old.words.map(({ text }) => text))}. Make sure it does the right thing with a new one.`,
        about
      )
    );
  const found = new Set(next.words?.map(({ text }) => text));
  const gone = isWhole
    ? (old.words ?? []).filter(({ text, rows }) => rows >= MIN_WORD_ROWS && !found.has(text))
    : [];
  if (gone.length)
    differences.push(
      warn(
        `${listNames(gone.map(({ text }) => text))} ${gone.length === 1 ? "isn't" : "aren't"} in "${name}"`,
        `The code has ${gone.length === 1 ? 'this word' : 'these words'}, and ${formatNumber(gone[0].rows)} rows had "${gone[0].text}" in the first file. It may be written another way now.`,
        about
      )
    );
  return differences;
};

const compareTotals = (
  old: ExpectedTable,
  { totalRows, columns }: TableFacts,
  strings: readonly string[]
): Difference[] => {
  // A label in the code means that it knows about them, unless it only names the column "Total".
  const words = old.totals
    ? strings
    : strings.filter((text) => !columns.some(({ name }) => name === text));
  const unknown = totalRows.filter(({ label }) => !label || !words.includes(label));
  const added = unknown.filter(({ isNote }) => !isNote);
  const known = words.find((text) => text.length < 40 && namesTotal.test(text));
  const isOtherLabel = known && added.some(({ label }) => label);
  if (!added.length || (added.length <= (old.totals ?? 0) && !isOtherLabel)) {
    const line = unknown.find(({ isNote }) => isNote);
    const says = line && `It says "${line.label}". It may be counted as a row.`;
    return line ? [note(`Row ${formatNumber(line.row)} is a line of text`, says)] : [];
  }
  const [{ label, isLast, row }] = added;
  const says = label ? `says "${label}"` : 'looks like a total';
  const [title, them, rows] =
    added.length === 1
      ? [`${isLast ? 'The last row' : `Row ${formatNumber(row)}`} ${says}`, 'it', 'that row']
      : [
          `${formatNumber(added.length)} rows look like totals${label ? `, such as "${label}"` : ''}`,
          'them',
          `those rows, starting with row ${formatNumber(row)}`,
        ];
  return [
    warn(
      isOtherLabel ? `${title}, not "${known}"` : title,
      `The report may count ${them} in and double your numbers. Delete ${rows}, ${AGAIN}.`,
      ['rows']
    ),
  ];
};

const compareTable = (
  old: ExpectedTable,
  next: TableFacts,
  strings: readonly string[]
): Difference[] => {
  const headings = compareHeadings(old, next);
  if (!next.rows)
    return [warn('There are no rows in it', 'The results would be empty.', ['rows']), ...headings];
  const isWhole = !old.isPart && !next.isPart;
  const columns = new Map(next.columns.map((column) => [column.name, column]));
  const period = findDateColumn(old);
  const differences = [
    ...compareTotals(old, next, strings),
    ...headings,
    ...old.columns.flatMap((column) => {
      const now = columns.get(column.name);
      return now ? compareColumn(column, now, isWhole, column === period) : [];
    }),
  ];
  const repeats = next.repeats ?? 0;
  if (
    (next.hasIds || repeats >= next.rows * MANY_REPEATS) &&
    isMoreLost(repeats, next.rows, old.repeats ?? 0, old.rows)
  )
    differences.push(
      warn(
        `${countOf(repeats, 'row')} ${repeats === 1 ? 'is' : 'are'} the same as an earlier one`,
        'That can be right, such as two equal payments. If the same data is in the file twice, get a new export of it and choose that.',
        ['rows']
      )
    );
  if (!isWhole)
    differences.push(
      note(
        `Only the first ${countOf((next.isPart ? next : old).rows, 'row')} of ${next.isPart ? 'this file' : 'the first file'} could be checked`,
        'The report itself reads all of it, so look at the rest yourself.'
      )
    );
  return differences;
};

/** The same rows, dates and totals as the first file had. */
const isSameData = (old: ExpectedTable, next: ExpectedTable) => {
  const columns = new Map(next.columns.map((column) => [column.name, column]));
  const measured = old.columns.filter(({ numbers, dates }) => numbers?.sum !== undefined || dates);
  return (
    old.rows === next.rows &&
    measured.length > 0 &&
    measured.every(({ name, numbers, dates }) => {
      const now = columns.get(name);
      return (
        now?.numbers?.sum === numbers?.sum &&
        now?.dates?.from === dates?.from &&
        now?.dates?.to === dates?.to
      );
    })
  );
};

/** Sheets the code never opens, which a person may think are counted. */
const describeOtherSheets = (
  { sheets = [], tables: old }: ExpectedFile,
  { tables, otherSheets = [] }: FileFacts
): Difference[] => {
  if (!otherSheets.length || !tables.length) return [];
  const wereLeftOut = new Set(sheets.filter((name) => !old.some((table) => table.name === name)));
  const alike = otherSheets.filter(
    (table) =>
      !wereLeftOut.has(table.name) &&
      old.some(({ columns }) => {
        const names = new Set(table.columns.map(({ name }) => name));
        const shared = columns.filter(({ name }) => names.has(name)).length;
        return shared > 0 && shared >= Math.max(columns.length, names.size) * 0.7;
      }) &&
      // Last month's sheet may stay behind the new one.
      !old.some((first) => isSameData(first, table))
  );
  const used = listNames(tables.map(({ name }) => name));
  const only = `Only ${used} ${tables.length === 1 ? 'seems' : 'seem'} to be used`;
  const names = listNames((alike.length ? alike : otherSheets).map(({ name }) => name));
  return [
    alike.length
      ? warn(
          only,
          `${names} ${alike.length === 1 ? 'has' : 'have'} the same columns and would be left out. If that's the new data, give it the name and place of ${used} in Excel, ${AGAIN}.`
        )
      : note(only, `${names} would be left out.`),
  ];
};

/** What a new file has that the first one didn't, or the other way round. Worst first. */
export const compareFile = (
  expected: ExpectedFile,
  facts: FileFacts,
  strings: readonly string[]
): Difference[] => {
  if (facts.type !== expected.type) {
    const [names, known] = [facts, expected].map(({ tables }) =>
      tables.flatMap(({ columns }) => columns.map(({ name }) => name))
    );
    if (
      names.length &&
      known.length &&
      !names.some((name) => known.some((other) => foldName(name) === foldName(other)))
    )
      return [
        stop(
          'This looks like a different file',
          `The report needs ${typeNames[expected.type]} with ${listNames([...new Set(known)])}, and none of these columns are here.`
        ),
      ];
    return [
      stop(
        `This report needs ${typeNames[expected.type]}`,
        `This is ${typeNames[facts.type]}. Save it as ${expected.type === 'xlsx' || expected.type === 'parquet' ? `.${expected.type}` : expected.type.toUpperCase()}, ${AGAIN}.`
      ),
    ];
  }
  if (facts.hash && facts.hash === expected.hash) return [];
  if (facts.isOldText && !expected.isOldText)
    return [
      stop(
        'This file is saved in an older text format',
        `In Excel, use Save As and pick "CSV UTF-8", ${AGAIN}.`
      ),
    ];
  if (facts.failure || !expected.tables.length) {
    const { title } = facts.failure
      ? describeFailure(facts.failure)
      : { title: "The first file couldn't be read when the report was saved" };
    return ['empty', 'damaged', 'not-csv', 'not-json'].includes(facts.failure ?? '')
      ? [stop(title, 'Choose another file.')]
      : [
          warn(
            "This file couldn't be checked",
            `${title}. Look at its columns, rows and dates yourself before you trust the results.`
          ),
        ];
  }

  const differences: Difference[] = [];
  expected.tables.forEach((old, at) => {
    const next = facts.tables.find(({ goesWith }) => goesWith === at);
    if (!next) {
      const title = `There is no sheet "${old.name}"`;
      const likely = facts.sheets.find((name) => getLikeness(name, old.name) >= 0.6);
      differences.push(
        // Code that takes whatever sheets there are may well do with fewer.
        !strings.includes(old.name) && expected.tables.length > 1
          ? note(title, 'The first file had it.')
          : warn(
              title,
              likely
                ? `The report uses it. If "${likely}" is the one, rename it to "${old.name}" in your file, ${AGAIN}.`
                : 'The report uses it, so expect an error or a wrong result.'
            )
      );
      return;
    }
    const place = facts.tables.length > 1 ? ` (in "${next.name}")` : '';
    differences.push(
      ...compareTable(old, next, strings).map((item) => ({
        ...item,
        title: item.title + place,
        about: item.about?.map((line) => `${at}:${line}`),
      }))
    );
  });
  const added = facts.tables.filter(({ goesWith }) => goesWith === undefined);
  if (added.length)
    differences.push(
      note(
        `New ${added.length === 1 ? 'sheet' : 'sheets'}: ${listNames(added.map(({ name }) => name))}`,
        'The report read every sheet of the first file, so it may count this in too.'
      )
    );
  differences.push(...describeOtherSheets(expected, facts));
  return sortDifferences(differences);
};

/** The dates a table covers, from the columns the code uses if it uses any. */
const findDateColumn = ({ columns }: Pick<ExpectedTable, 'columns'>) => {
  const dated = columns.filter(({ dates }) => dates);
  return dated.find(({ isUsed }) => isUsed) ?? dated[0];
};
export const getTableDates = (table: Pick<ExpectedTable, 'columns'>) =>
  findDateColumn(table)?.dates;

export const getDateSpan = (
  tables: readonly Pick<ExpectedTable, 'columns'>[]
): DateSpan | undefined => {
  const spans = tables.flatMap((table) => getTableDates(table) ?? []);
  if (!spans.length) return undefined;
  return {
    from: Math.min(...spans.map(({ from }) => from)),
    to: Math.max(...spans.map(({ to }) => to)),
  };
};
