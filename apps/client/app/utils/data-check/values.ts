/*
 * What a single cell's text could be. Whether 1,234 or 03/04/2025 means one thing or the other is
 * decided for a whole column, in profile.ts.
 */

/** Longer text is never a number or a date. */
const MAX_VALUE_CHARS = 40;

/** What pandas reads as missing, so Python counts the same cells. */
const missingWords = new Set(
  '-1.#IND|1.#QNAN|1.#IND|-1.#QNAN|#N/A N/A|#N/A|N/A|n/a|NA|<NA>|#NA|NULL|null|NaN|-NaN|nan|-nan|None'.split(
    '|'
  )
);
export const isMissingWord = (text: string) => missingWords.has(text);

const placeholders = new Set(
  '-|--|---|?|??|???|.|n.a.|n.a|n/a|na|nan|null|none|nil|missing|not available|tbd|tba|#'.split('|')
);
/** Stands for "no value" without being blank. */
export const isPlaceholder = (text: string) => {
  const trimmed = text.trim();
  return !trimmed || (trimmed.length < 15 && placeholders.has(trimmed.toLowerCase()));
};

export const isSheetError = (text: string) =>
  /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!|#{2,}$)/.test(text);

export type NumberStyle = 'plain' | 'grouped' | 'symbol' | 'decimal-comma' | 'brackets';

export interface NumberReading {
  kind: 'number';
  style: NumberStyle;
  /** With a point for decimals. */
  point?: number;
  /** With a comma for decimals. */
  comma?: number;
  unit?: string;
  hasSpaces?: boolean;
}

export type DateStyle = 'year-first' | 'numbers' | 'words';

export interface DateReading {
  kind: 'date';
  style: DateStyle;
  /** The day and the month as written, when only their order is unknown. */
  dayFirst?: number;
  monthFirst?: number;
  hasTime: boolean;
}

export type Reading =
  NumberReading | DateReading | { kind: 'time' } | { kind: 'yes-no' } | { kind: 'text' };

const text: Reading = { kind: 'text' };

const plainNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,3})?$/i;
// The two-digit groups are how India writes 1,00,000.
const pointNumber =
  /^(?:\d{1,3}(?:([,'\u2019 \u00a0\u202f])\d{2,3}(?:\1\d{2,3})*)|\d+)?(?:\.\d+)?$/;
const commaNumber = /^(?:\d{1,3}(?:([.'\u2019 \u00a0\u202f])\d{3}(?:\1\d{3})*)|\d+)(?:,\d+)?$/;
const signs = '$\u20ac\u00a3\u00a5\u20b9\u20bd\u20a9\u20ba\u20aa';
const currencyCodes =
  'USD|EUR|GBP|INR|JPY|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|ZAR|SGD|HKD|CNY|AED|SAR|PKR|BDT|TRY|RUB|KRW';
const symbol = new RegExp(
  `^(?:(?:US|CA|C|AU|A|NZ|HK|S|R|MX)?[${signs}]|(?:${currencyCodes}|Rs\\.?)(?=[\\s\\d]))\\s*`
);
const symbolAfter = new RegExp(
  `\\s*(?:[%${signs}]|\\s(?:${currencyCodes}|kr\\.?|z\u0142|K\u010d|Ft))$`
);

/** The same money, however it is written. */
export const getCurrency = (unit: string) =>
  ({
    $: 'USD',
    US$: 'USD',
    '\u20ac': 'EUR',
    '\u00a3': 'GBP',
    '\u00a5': 'JPY',
    '\u20b9': 'INR',
    Rs: 'INR',
    'Rs.': 'INR',
  })[unit] ?? unit;

/** How Excel writes zero in its accounting format, once saved as CSV. */
const accountingZero = new RegExp(`^([${signs}])\\s*-$`);

const readNumber = (value: string): NumberReading | undefined => {
  if (plainNumber.test(value)) {
    const number = Number(value);
    if (!Number.isFinite(number)) return undefined;
    // 1.234 is a thousand and more where commas are for decimals.
    const comma = /^[+-]?\d{1,3}(?:\.\d{3})+$/.test(value)
      ? Number(value.replace('.', ''))
      : /^[+-]?\d+$/.test(value)
        ? number
        : undefined;
    return { kind: 'number', style: 'plain', point: number, comma };
  }
  const zero = accountingZero.exec(value);
  if (zero) return { kind: 'number', style: 'symbol', point: 0, comma: 0, unit: zero[1] };
  if (!/\d/.test(value)) return undefined;
  const inBrackets = /^\((.+)\)$/.exec(value)?.[1];
  let rest = inBrackets ?? value;
  let sign = inBrackets ? -1 : 1;
  const takeSign = () => {
    const found = /^([+\-\u2212])\s*/.exec(rest);
    if (!found) return;
    if (found[1] !== '+') sign = -sign;
    rest = rest.slice(found[0].length);
  };
  takeSign();
  const before = symbol.exec(rest)?.[0];
  if (before) {
    rest = rest.slice(before.length);
    takeSign();
  }
  const after = before ? undefined : symbolAfter.exec(rest)?.[0];
  if (after) rest = rest.slice(0, -after.length);
  if (!/^[\d.,]/.test(rest) || !/\d$/.test(rest)) return undefined;

  const asPoint = pointNumber.exec(rest);
  // The last group always has three digits, or it is no group.
  const point =
    asPoint && !(asPoint[1] && !/\d{3}(?:\.\d+)?$/.test(rest))
      ? sign * Number(rest.replace(/[^\d.]/g, ''))
      : undefined;
  const asComma = commaNumber.exec(rest);
  const comma = asComma ? sign * Number(rest.replace(/[^\d,]/g, '').replace(',', '.')) : undefined;
  if (point === undefined && comma === undefined) return undefined;
  const unit = (before ?? after)?.trim();
  return {
    kind: 'number',
    style: unit
      ? 'symbol'
      : inBrackets
        ? 'brackets'
        : point === undefined
          ? 'decimal-comma'
          : 'grouped',
    point,
    comma,
    unit,
    hasSpaces: /[ \u00a0\u202f]/.test(rest) || undefined,
  };
};

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const longMonths =
  'january february march april may june july august september october november december'.split(
    ' '
  );
const findMonth = (word: string) => {
  const name = word.toLowerCase();
  return (
    (name === 'sept'
      ? 8
      : longMonths.indexOf(name) < 0
        ? months.indexOf(name)
        : longMonths.indexOf(name)) + 1
  );
};

const clock = String.raw`(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*([ap]m)?\s*(?:Z|UTC|[+-]\d{2}:?\d{2})?)?`;
const yearFirst = new RegExp(String.raw`^(\d{4})([-/.])(\d{1,2})(?:\2(\d{1,2})${clock})?$`, 'i');
const numbersOnly = new RegExp(String.raw`^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})${clock}$`, 'i');
const dayAndWord = new RegExp(
  String.raw`^(?:[a-z]{3,9},?\s)?(\d{1,2})(?:st|nd|rd|th)?[\s-]([a-z]{3,9})\.?,?[\s-](\d{4}|\d{2})${clock}$`,
  'i'
);
const wordAndDay = new RegExp(
  String.raw`^(?:[a-z]{3,9},?\s)?([a-z]{3,9})\.?\s(\d{1,2})(?:st|nd|rd|th)?,?\s(\d{4})${clock}$`,
  'i'
);
const wordAndYear = /^([a-z]{3,9})\.?[\s-](\d{4})$/i;

const toTime = (year: number, month: number, day: number, parts: (string | undefined)[] = []) => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const [hour = 0, minute = 0, second = 0] = parts.slice(0, 3).map((part) => Number(part ?? 0));
  const half = parts[3]?.toLowerCase();
  const hours = half ? (hour % 12) + (half === 'pm' ? 12 : 0) : hour;
  if (hours > 24 || minute > 59 || second > 60) return undefined;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  // Rolled over, as 30 February does.
  if (date.getUTCDate() !== day) return undefined;
  return date.getTime() + ((hours * 60 + minute) * 60 + second) * 1000;
};

/** As Python splits two-digit years. */
const toYear = (written: string) =>
  written.length > 2 ? Number(written) : Number(written) + (Number(written) < 69 ? 2000 : 1900);

const readDate = (value: string): DateReading | undefined => {
  let found = yearFirst.exec(value);
  if (found) {
    const [, year, mark, month, day, ...time] = found;
    if (!day && mark !== '-') return undefined;
    const at = toTime(Number(year), Number(month), Number(day ?? 1), time);
    if (at === undefined) return undefined;
    return {
      kind: 'date',
      style: 'year-first',
      dayFirst: at,
      monthFirst: at,
      hasTime: Boolean(time[0]),
    };
  }
  found = numbersOnly.exec(value);
  if (found) {
    const [, first, mark, second, year, ...time] = found;
    // 1.2.34 is more likely a version.
    if (mark === '.' && year.length === 2 && (first.length < 2 || second.length < 2))
      return undefined;
    const dayFirst = toTime(toYear(year), Number(second), Number(first), time);
    // Dots are only used day first.
    const monthFirst =
      mark === '.' ? undefined : toTime(toYear(year), Number(first), Number(second), time);
    if (dayFirst === undefined && monthFirst === undefined) return undefined;
    return { kind: 'date', style: 'numbers', dayFirst, monthFirst, hasTime: Boolean(time[0]) };
  }
  found = dayAndWord.exec(value);
  let [year, month, day] = found ? [found[3], found[2], found[1]] : [];
  let time = found?.slice(4);
  if (!found) {
    found = wordAndDay.exec(value);
    if (found) [month, day, year] = found.slice(1);
    time = found?.slice(4);
  }
  if (!found) {
    found = wordAndYear.exec(value);
    if (found) [month, year] = found.slice(1);
    day = '1';
    time = undefined;
  }
  if (!found || !month || !year) return undefined;
  const at = toTime(toYear(year), findMonth(month), Number(day), time);
  if (at === undefined) return undefined;
  return {
    kind: 'date',
    style: 'words',
    dayFirst: at,
    monthFirst: at,
    hasTime: Boolean(time?.[0]),
  };
};

export const readValue = (written: string): Reading => {
  const value = written.trim();
  if (!value || value.length > MAX_VALUE_CHARS) return text;
  if (/^(?:true|false|yes|no|y|n)$/i.test(value)) return { kind: 'yes-no' };
  // Everything else has a digit in it, and most text doesn't.
  if (!/\d/.test(value)) {
    // With the spaces Excel puts around it, a dash is a zero too.
    if (value === '-' && /^\s+-\s{2,}$/.test(written))
      return { kind: 'number', style: 'plain', point: 0, comma: 0 };
    return value.endsWith('-') ? (readNumber(value) ?? text) : text;
  }
  if (/^\d{1,3}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?[ap]m)?$/i.test(value)) return { kind: 'time' };
  return readNumber(value) ?? readDate(value) ?? text;
};

/** Groups the ways one word is written: upper and lower case, and spaces inside it. */
export const foldText = (value: string) =>
  value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** UTF-8 that something read as another encoding, or a character that was already lost. */
export const isGarbled = (value: string) =>
  /\ufffd|\u00c3[\u0080-\u00bf\u0192\u2030\u0160\u2039\u0152\u017d\u2018-\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]|\u00e2\u20ac/.test(
    value
  );

/** Invisible characters and line breaks out, so a cell can't disguise itself, and short enough to show. */
export const cleanText = (value: string, max = 60, keepsSpaces = false) => {
  const plain = value
    .slice(0, max * 4)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  const clean = keepsSpaces ? plain : plain.trim();
  if (clean.length <= max && value.length <= max * 4) return clean;
  return `${clean.slice(0, max - 3).replace(/[\ud800-\udbff]$/, '')}...`;
};

/** A number with at most this many decimals, and prices with both of theirs: 17.30. */
export const formatDecimals = (value: number, decimals: number) =>
  value.toLocaleString(undefined, {
    minimumFractionDigits: decimals === 2 && !Number.isInteger(value) ? 2 : 0,
    maximumFractionDigits: Math.min(20, Math.max(1, decimals)),
  });
