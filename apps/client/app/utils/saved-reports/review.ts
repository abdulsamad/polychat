import type { ImageAttachment } from 'utils';

import { compareFile, getDateSpan, isMoreLost } from './compare';
import { getFactTables, type FactTable } from './facts';
import { findFixedDates, isDateStale } from './fixed';
import { compareSet } from './match';
import { countSkipped, getStrings, readFileFacts } from './read-file';
import { runWatched, type ReportOutcome, type RunCode } from './run';
import type { FileFacts, TableFacts } from './tables';
import type { ExpectedFile, ReportStep, SavedReport, WhatItDid } from './schema';
import type { Watched } from './watch';
import {
  countOf,
  formatNumber,
  list,
  listNames,
  listSteps,
  MAX_NAMED,
  note,
  sortDifferences,
  warn,
  type Difference,
} from './words';

/* What there is to say about the chosen files before a run, and about the results after it. */

export interface ChosenFile {
  attachment: ImageAttachment;
  /** Unset while the file is read. */
  facts?: FileFacts;
}
export type ReadFile = Required<ChosenFile>;

/** What a run starts with. It keeps these, so files chosen later never put their names on it. */
export interface RunInput {
  files: readonly ReadFile[];
  differences: readonly Difference[];
}

export interface FinishedReport extends RunInput {
  outcome: ReportOutcome;
  /** One list for each file. */
  tables: FactTable[][];
  time: Date;
}

/** Which steps each text is in, in the order found. */
const groupBySteps = (
  steps: readonly ReportStep[],
  find: (step: ReportStep) => readonly string[]
) => {
  const found = steps.map(find);
  const places = found.flatMap((texts, at) => (texts.length ? [at] : []));
  return { texts: [...new Set(found.flat())], where: `That is in ${listSteps(places)}` };
};

/** What is written into the code itself and may be about the first file only. */
export const findFixedValues = (
  steps: readonly ReportStep[],
  files: readonly ExpectedFile[],
  facts: readonly FileFacts[]
): Difference[] => {
  const fileNames = files.map(({ name }) => name);
  const first = getDateSpan(files.flatMap(({ tables }) => tables));
  const next = getDateSpan(facts.flatMap(({ tables }) => tables));
  const findDates = (labels: boolean) =>
    groupBySteps(steps, ({ code }) =>
      findFixedDates(code, fileNames)
        .filter((date) => Boolean(date.isLabel) === labels && isDateStale(date, first, next))
        .map(({ text }) => text)
    );
  const [dates, titles] = [findDates(false), findDates(true)];
  const numbers = groupBySteps(steps, ({ oldNumbers = [] }) => oldNumbers);
  const more = numbers.texts.length - MAX_NAMED;
  const listed = [
    ...numbers.texts.slice(0, MAX_NAMED),
    ...(more > 0 ? [`${more} more numbers`] : []),
  ];
  return [
    dates.texts.length &&
      warn(
        `The code has ${listNames(dates.texts)} written in it`,
        `${dates.where} and stays as it is, so it may leave out new rows.`
      ),
    titles.texts.length &&
      note(
        `A title will still say ${listNames(titles.texts)}`,
        'It is written in the code. The numbers are made from your new file.'
      ),
    numbers.texts.length &&
      warn(
        `The code has ${list.format(listed)} written in it`,
        `${numbers.where}. It matches a result from the first file, and isn't worked out again.`
      ),
  ].filter((item) => typeof item === 'object');
};

/** Everything to say about the chosen files. Some of it needs all of them. */
export const reviewFiles = (
  {
    steps,
    files: expected,
    changesEachTime,
  }: Pick<SavedReport, 'steps' | 'files' | 'changesEachTime'>,
  picks: readonly (ChosenFile | undefined)[]
): Difference[] => {
  // print("Total", ...) says nothing about a row that is called that.
  const strings = getStrings(
    steps.map(({ code }) => code),
    { hasLabels: false }
  );
  const isRead = (pick?: ChosenFile): pick is ReadFile => Boolean(pick?.facts);
  const read = picks.filter(isRead);
  const isComplete = read.length === expected.length;
  const ofSet = isComplete
    ? compareSet(
        expected,
        read.map(({ attachment, facts }) => ({ name: attachment.name, facts })),
        changesEachTime
      )
    : [];
  // On the very files they came from, dates and numbers in the code are right.
  if (isComplete && read.every(({ facts }, at) => facts.hash && facts.hash === expected[at].hash))
    return ofSet;
  const ofFiles = picks.flatMap((pick, at) =>
    isRead(pick)
      ? compareFile(expected[at], pick.facts, strings).map((difference) => ({
          ...difference,
          ...(expected.length > 1 && { title: `${pick.attachment.name}: ${difference.title}` }),
          about: difference.about?.map((line) => `${at}:${line}`),
        }))
      : []
  );
  const inCode = isComplete
    ? findFixedValues(
        steps,
        expected,
        read.map(({ facts }) => facts)
      )
    : [];
  const all = sortDifferences([...ofSet, ...ofFiles, ...inCode]);
  // What only matters once it runs would hide why it can't.
  const stops = all.filter(({ level }) => level === 'stop');
  return stops.length ? stops : all;
};

/** What pressing Run would run on, or nothing while a file is missing, being read or unfit. */
export const getRunInput = (
  report: Pick<SavedReport, 'steps' | 'files' | 'changesEachTime'>,
  picks: readonly (ChosenFile | undefined)[],
  isReading: boolean
): RunInput | undefined => {
  const files = picks.flatMap((pick) =>
    pick?.facts ? [{ attachment: pick.attachment, facts: pick.facts }] : []
  );
  if (isReading || files.length < report.files.length) return undefined;
  const differences = reviewFiles(report, picks);
  return differences.some(({ level }) => level === 'stop') ? undefined : { files, differences };
};

/** What Python saw, without any name that could come from a cell. */
export const keepWhatItDid = (
  { picked, notes }: Watched,
  codes: readonly string[],
  tables: readonly { columns: readonly { name: string }[] }[]
): WhatItDid => {
  const known = new Set([
    ...getStrings(codes),
    ...tables.flatMap(({ columns }) => columns.map(({ name }) => name)),
  ]);
  const isKnown = (name: string) => known.has(name);
  return {
    ...(picked && { picked: picked.filter(isKnown) }),
    notes: notes.map((item) => ({ ...item, names: item.names.filter(isKnown) })),
  };
};

const describeBefore = (count: number, none: string) =>
  count ? `It was ${formatNumber(count)} the first time.` : `${none} the first time.`;

/** Cells and rows that went missing on the way this time and not the first, as Python counted. */
const compareNotes = (
  old: WhatItDid,
  now: WhatItDid,
  tables: readonly TableFacts[]
): Difference[] => {
  // A total or a line under the table is no date or match either, and is spoken of already.
  const extraRows = Math.max(0, ...tables.map(({ totalRows }) => totalRows.length));
  const before = new Map(old.notes.map((item) => [`${item.kind} ${item.names.join()}`, item]));
  const describe = ({
    kind,
    names,
    rows,
    lost,
    more,
  }: WhatItDid['notes'][number]): Difference[] => {
    const first = before.get(`${kind} ${names.join()}`);
    if (!first) return [];
    const where = names.length ? ` in ${listNames(names)}` : '';
    if (!kind.startsWith('merge')) {
      const count = lost[0] - extraRows;
      if (!isMoreLost(count, rows[0], first.lost[0], first.rows[0])) return [];
      if (kind === 'dropna')
        return [
          warn(
            `${countOf(lost[0], 'row')} with a blank cell${where} ${lost[0] === 1 ? 'was' : 'were'} left out`,
            `The report drops such rows. ${describeBefore(first.lost[0], 'There were none')}`,
            names
          ),
        ];
      const them = lost[0] === 1 ? 'it' : 'them';
      const why =
        kind === 'map'
          ? `The report has no match for ${them}`
          : `The report couldn't read ${them} as ${lost[0] === 1 ? 'a ' : ''}${kind}${lost[0] === 1 ? '' : 's'}`;
      return [
        warn(
          `${countOf(lost[0], 'cell')}${where} turned blank`,
          `${why}, so ${lost[0] === 1 ? 'it is' : 'they are'} left out. ${describeBefore(first.lost[0], 'There were none')}`,
          names
        ),
      ];
    }
    // The longer side holds the data, and the other is a list to look things up in.
    const side = rows[1] > rows[0] ? 1 : 0;
    return [
      isMoreLost(lost[side] - extraRows, rows[side], first.lost[side], first.rows[side]) &&
        warn(
          `${countOf(lost[side], 'row')} found no match${where}`,
          `The report puts two tables together there, so ${lost[side] === 1 ? 'it' : 'they'} may be left out of the totals. ${describeBefore(first.lost[side], 'All rows had one')}`
        ),
      isMoreLost(more, rows[side], first.more, first.rows[side]) &&
        warn(
          `${countOf(more, 'row')} may be counted twice`,
          `Two tables are put together${where}, and both have the same value more than once.`
        ),
    ].filter((item) => typeof item === 'object');
  };
  const isDrop = ({ kind }: { kind: string }) => kind === 'dropna';
  const differences = now.notes.filter((item) => !isDrop(item)).flatMap(describe);
  // Rows are often dropped for what is said already, such as a cell that turned blank.
  return differences.length ? differences : now.notes.filter(isDrop).flatMap(describe);
};

/** Rows the code left unread, such as when it has the last row of the first file in it. */
const compareSkipped = (
  expected: readonly ExpectedFile[],
  files: readonly ReadFile[],
  sources: Watched['sources']
): Difference[] =>
  expected.flatMap(({ name, tables }, at) =>
    tables.flatMap((old, index) => {
      const { attachment, facts } = files[at];
      const next = facts.tables.find(({ goesWith }) => goesWith === index);
      const before = old.skipped ?? 0;
      // Code that always leaves most rows out is meant to, such as one that shows the first ten.
      if (!next || before > old.rows / 2) return [];
      const now = countSkipped(
        next,
        sources.filter(({ file }) => file === name)
      );
      if (now <= before) return [];
      return [
        warn(
          `The report didn't read ${countOf(now, 'row')} of ${attachment.name}`,
          `${describeBefore(before, 'It read them all')} The code may stop at the row that was the last one then.`,
          [`${at}:${index}:rows`]
        ),
      ];
    })
  );

/** Columns the code takes because they hold only numbers, once that has changed. */
const comparePicked = (
  expected: readonly ExpectedFile[],
  old: readonly string[] = [],
  now: readonly string[] = [],
  tables: readonly TableFacts[]
): Difference[] => {
  const isIn = (all: readonly { columns: readonly { name: string }[] }[], name: string) =>
    all.some(({ columns }) => columns.some((column) => column.name === name));
  const first = expected.flatMap((file) => file.tables);
  const inBoth = (name: string) => isIn(first, name) && isIn(tables, name);
  const gone = old.filter((name) => !now.includes(name) && inBoth(name));
  const added = now.filter((name) => !old.includes(name) && inBoth(name));
  return [
    gone.length > 0 &&
      warn(
        `The report left out ${listNames(gone)}`,
        `It takes the columns that hold only numbers, and there is something else in ${gone.length === 1 ? 'this one' : 'these'} now.`,
        gone
      ),
    added.length > 0 &&
      warn(
        `The report counts in ${listNames(added)}, which it left out the first time`,
        'It takes the columns that hold only numbers.',
        added
      ),
  ].filter((item) => typeof item === 'object');
};

/** What to say about the results, from the files and from what the code did with them. */
export const reviewRun = (
  { did, files: expected, steps }: Pick<SavedReport, 'did' | 'files' | 'steps'>,
  { files, differences }: RunInput,
  watched?: Watched
): Difference[] => {
  // Code without pandas can do its work where nothing is seen of it.
  if (!watched?.sources.length && !watched?.used.length)
    return [
      ...differences,
      note(
        "What happened to the rows inside the report couldn't be checked",
        'Such as rows without a match in another file, or cells that turned blank.'
      ),
    ];
  const tables = files.flatMap(({ facts }) => facts.tables);
  const now = keepWhatItDid(
    watched,
    steps.map(({ code }) => code),
    tables
  );
  const lost = compareNotes(did, now, tables);
  // Python has said now what was only likely before.
  const known = new Set(lost.flatMap(({ about = [] }) => about));
  const isSettled = ({ isGuess, about = [] }: Difference) =>
    isGuess && about.some((line) => known.has(line.replace(/^\d+:\d+:/, '')));
  return sortDifferences([
    ...compareSkipped(expected, files, watched.sources),
    ...(watched.picked && did.picked
      ? comparePicked(expected, did.picked, now.picked, tables)
      : []),
    ...lost,
    ...differences.filter((item) => !isSettled(item)),
  ]);
};

/** The sheets Python opened, when those aren't the ones that were compared. */
const findOtherSheets = ({ facts }: ReadFile, name: string, watched?: Watched) => {
  if (facts.type !== 'xlsx') return undefined;
  const opened = watched?.sources.flatMap(({ file, sheet }) => (file === name ? [sheet] : []));
  const compared = new Set(facts.tables.map((table) => table.name));
  return opened?.length && opened.some((sheet) => !compared.has(sheet)) ? opened : undefined;
};

/** Runs a report on its new files and says what there is to say about the results. */
export const runReport = async (
  report: SavedReport,
  input: RunInput,
  run: RunCode,
  signal?: AbortSignal
): Promise<FinishedReport> => {
  const { steps, files: expected } = report;
  const { outcome, watched } = await runWatched(steps, run);
  let { files, differences } = input;
  const others = files.map((file, at) => findOtherSheets(file, expected[at].name, watched));
  if (others.some(Boolean)) {
    const codes = steps.map(({ code }) => code);
    files = await Promise.all(
      files.map(async (file, at) =>
        others[at]
          ? {
              ...file,
              facts: await readFileFacts(file.attachment, codes, {
                expected: expected[at],
                opened: others[at],
                signal,
              }),
            }
          : file
      )
    );
    differences = reviewFiles(report, files);
  }
  const all =
    outcome.status === 'done' ? reviewRun(report, { files, differences }, watched) : differences;
  return {
    files,
    differences: all,
    outcome,
    tables: files.map(({ facts }, at) => getFactTables(expected[at], facts, all, at)),
    time: new Date(),
  };
};
