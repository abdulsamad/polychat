import { dropComments, findStrings, getBareCode } from './strings';

/*
 * Values written into the code that belong to the first file: its month in a title or a filter, a
 * number an earlier step worked out, a word it had in its cells. They stay as they are when the
 * steps run on another file, and give results that look right.
 */

const DAY = 86_400_000;

interface Period {
  /** Milliseconds since 1970, in UTC. `to` is where the next one starts. */
  from: number;
  to: number;
}

export interface FixedDate {
  text: string;
  /** Unknown for a month without a year. */
  period?: Period;
  /** Only in a title or another text to show, so no number depends on it. */
  isLabel?: boolean;
}

const months =
  'january february march april may june july august september october november december'.split(
    ' '
  );
const monthOf = (name: string) =>
  months.findIndex((month) => month.startsWith(name.toLowerCase().slice(0, 3)));
/** Words of their own too, so they count only beside a year or as the whole text. */
const UNSURE = /^(?:may|march|mar|jan|dec|jun|sep)$/i;

const monthPeriod = (year: number, month: number): Period => ({
  from: Date.UTC(year, month, 1),
  to: Date.UTC(year, month + 1, 1),
});
const dayPeriod = (year: number, month: number, day: number): Period => ({
  from: Date.UTC(year, month, day),
  to: Date.UTC(year, month, day) + DAY,
});
const isMonth = (month: number) => month >= 1 && month <= 12;

const YEAR = '(?:19|20)\\d\\d';
const MONTH_NAME = `(${months.map((month) => `${month}|${month.slice(0, 3)}`).join('|')}|sept)`;
const EDGE = '(?<![\\p{L}\\d])';
const END = '(?![\\p{L}\\d])';

const patterns: [RegExp, (match: RegExpMatchArray, whole: string) => FixedDate | undefined][] = [
  // 2025-10-31 and 2025-10
  [
    new RegExp(`${EDGE}(${YEAR})[-/.](\\d{1,2})(?:[-/.](\\d{1,2}))?${END}`, 'giu'),
    ([text, year, month, day]) =>
      isMonth(Number(month))
        ? {
            text,
            period: day
              ? dayPeriod(Number(year), Number(month) - 1, Number(day))
              : monthPeriod(Number(year), Number(month) - 1),
          }
        : undefined,
  ],
  // 31/10/2025, whose day and month can't be told apart up to the 12th
  [
    new RegExp(`${EDGE}(\\d{1,2})[-/.](\\d{1,2})[-/.](${YEAR})${END}`, 'giu'),
    ([text, first, second, year]) => {
      const [day, month] = Number(second) > 12 ? [second, first] : [first, second];
      return isMonth(Number(month))
        ? { text, period: dayPeriod(Number(year), Number(month) - 1, Number(day)) }
        : undefined;
    },
  ],
  // Q3 2025 and 2025 Q3
  [
    new RegExp(`${EDGE}(?:Q([1-4])[\\s_-]*(${YEAR})|(${YEAR})[\\s_-]*Q([1-4]))${END}`, 'giu'),
    ([text, quarter, year, otherYear, otherQuarter]) => {
      const from = (Number(quarter ?? otherQuarter) - 1) * 3;
      const inYear = Number(year ?? otherYear);
      return {
        text,
        period: { from: Date.UTC(inYear, from, 1), to: Date.UTC(inYear, from + 3, 1) },
      };
    },
  ],
  // 31 October 2025, October 31, 2025, October 2025 and Oct-25
  [
    new RegExp(
      `${EDGE}(?:\\d{1,2}(?:st|nd|rd|th)?[\\s_-]+)?${MONTH_NAME}\\.?(?:[\\s_-]+\\d{1,2}(?:st|nd|rd|th)?,?)?[\\s_,'-]*(${YEAR}|(?<=['-])\\d\\d)${END}`,
      'giu'
    ),
    ([text, month, year]) => ({
      text,
      period: monthPeriod(Number(year.length === 2 ? `20${year}` : year), monthOf(month)),
    }),
  ],
  // October
  [
    new RegExp(`${EDGE}${MONTH_NAME}${END}`, 'giu'),
    ([text, month], whole) =>
      (UNSURE.test(month) || month.length <= 4) && !/^[A-Z]/.test(month)
        ? undefined
        : UNSURE.test(month) && whole.trim() !== text
          ? undefined
          : { text },
  ],
  [
    new RegExp(`${EDGE}(${YEAR})${END}`, 'gu'),
    ([text, year]) => ({
      text,
      period: { from: Date.UTC(Number(year), 0, 1), to: Date.UTC(Number(year) + 1, 0, 1) },
    }),
  ],
];

/** More than this many month names is a list of them, such as for sorting. */
const MAX_BARE_MONTHS = 3;

/** Dates in the code's strings and calls. File names it opens are left out. */
export const findFixedDates = (code: string, fileNames: readonly string[] = []): FixedDate[] => {
  const bare = getBareCode(code);
  const found = new Map<string, FixedDate>();
  const bareMonths = new Set<string>();
  for (const { text: whole, isLabel } of findStrings(code)) {
    if (fileNames.some((name) => whole.endsWith(name))) continue;
    // Each part of the text is read once, by the fullest pattern that fits it.
    let rest = whole;
    for (const [pattern, read] of patterns) {
      rest = rest.replace(pattern, (...parts) => {
        const match = parts.slice(0, -2) as unknown as RegExpMatchArray;
        const date = read(match, whole);
        if (!date) return match[0];
        if (!isLabel || !found.has(date.text) || found.get(date.text)!.isLabel)
          found.set(date.text, { ...date, ...(isLabel && { isLabel }) });
        if (!date.period) bareMonths.add(date.text);
        return '\n';
      });
    }
  }
  if (bareMonths.size > MAX_BARE_MONTHS) bareMonths.forEach((text) => found.delete(text));

  const calls = new RegExp(
    `\\b(?:datetime|date|Timestamp|Period)\\s*\\(\\s*(?:year\\s*=\\s*)?(${YEAR})\\s*,\\s*(?:month\\s*=\\s*)?(\\d{1,2})(?:\\s*,\\s*(?:day\\s*=\\s*)?(\\d{1,2}))?`,
    'g'
  );
  for (const [, year, month, day] of bare.matchAll(calls)) {
    if (!isMonth(Number(month))) continue;
    const parts = [year, month.padStart(2, '0'), day?.padStart(2, '0')].filter(Boolean);
    found.set(parts.join('-'), {
      text: parts.join('-'),
      period: day
        ? dayPeriod(Number(year), Number(month) - 1, Number(day))
        : monthPeriod(Number(year), Number(month) - 1),
    });
  }
  // data["Date"].dt.month == 10. The strings are gone here, so a "month" column is looked up whole.
  const plain = dropComments(code);
  for (const [, unit, value] of plain.matchAll(
    /\b(year|month|quarter)\b["'\])]*\s*(?:==|>=|<=|=(?!=)|>|<)\s*(\d{1,4})\b/gi
  )) {
    const number = Number(value);
    const isYear = unit.toLowerCase() === 'year';
    if (isYear ? number < 1900 || number > 2100 : number < 1 || number > 12) continue;
    const text = `${unit.toLowerCase()} ${value}`;
    found.set(text, {
      text,
      ...(isYear && { period: { from: Date.UTC(number, 0, 1), to: Date.UTC(number + 1, 0, 1) } }),
    });
  }
  return [...found.values()];
};

export interface DateSpan {
  from: number;
  to: number;
}

/** Further than this from the first file's dates, a date has nothing to do with them. */
const NEARBY = 40 * DAY;
/** A file rarely starts on the very first day of its period. */
const START_SLACK = 7 * DAY;

/**
 * Whether a date in the code may no longer fit. One that covers all of the new file still does, and
 * so does the start of a file that keeps growing. Without dates to compare with, it is worth saying.
 */
export const isDateStale = ({ period }: FixedDate, first?: DateSpan, next?: DateSpan) => {
  if (!period) return true;
  if (first && (period.to < first.from - NEARBY || period.from > first.to + NEARBY)) return false;
  if (!next) return true;
  if (period.from <= next.from && next.to < period.to) return false;
  const isStart = first && period.from <= first.from + START_SLACK && period.to <= first.to;
  return !(isStart && next.from <= first.from + START_SLACK && next.to >= first.to);
};

const NUMBER = /(?<![\w.])\d[\d,_]*(?:\.\d+)?(?![\w.]|,\d)/g;
/** Read the same however it is written: 48,210.50 and 48210.5. */
const normalize = (number: string) => {
  const digits = number.replace(/[,_]/g, '');
  return digits.includes('.') ? digits.replace(/\.?0+$/, '') : digits;
};
const countDigits = (number: string) => number.replace('.', '').replace(/^0+|0+$/g, '').length;

/**
 * Numbers in the code that were shown before it was written, so they were copied from the first
 * file's results. Short ones and years are likely there for another reason.
 */
export const findOldNumbers = (code: string, shown: string) => {
  const known = new Set(Array.from(shown.matchAll(NUMBER), ([number]) => normalize(number)));
  const written = Array.from(dropComments(code).matchAll(NUMBER), ([number]) => number);
  return [...new Set(written)].filter((number) => {
    const normal = normalize(number);
    return countDigits(normal) >= 3 && !/^(?:19|20)\d\d$/.test(normal) && known.has(normal);
  });
};
