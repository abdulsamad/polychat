/*
 * Writes numbers the way a cell's format says. Whatever it isn't sure of gives nothing, and the cell
 * shows its plain value: a number written wrongly would mislead.
 */

export interface Formatted {
  text: string;
  /** A color the format itself asks for, such as red for less than zero. */
  color?: string;
}

/** Excel's own formats. 14 and 22 are dates in the order of the computer's region, so not here. */
const builtIn: Record<number, string> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  // Excel writes these four and 42 and 44 out when they are in another currency.
  5: '"$"#,##0_);("$"#,##0)',
  6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)',
  8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  37: '#,##0_);(#,##0)',
  38: '#,##0_);[Red](#,##0)',
  39: '#,##0.00_);(#,##0.00)',
  40: '#,##0.00_);[Red](#,##0.00)',
  41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  49: '@',
};

export const getFormatCode = (id: number, custom: ReadonlyMap<number, string>) =>
  custom.get(id) ?? builtIn[id];

const colors: Record<string, string> = {
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  green: '#00ff00',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};

type Part =
  | { kind: 'literal'; text: string }
  | { kind: 'digit'; text: string }
  | { kind: 'date'; text: string }
  | { kind: 'elapsed'; text: string }
  | { kind: 'point' | 'comma' | 'percent' | 'text' | 'general' }
  | { kind: 'exponent'; plus: boolean };

interface Section {
  parts: Part[];
  color?: string;
  isDate: boolean;
  /** A fraction, when it is for a number. */
  hasSlash: boolean;
}

const MAX_CODE_CHARS = 255;

/** Nothing for a section with something in it that isn't known here. */
const readSection = (code: string): Section | undefined => {
  const parts: Part[] = [];
  let color: string | undefined;
  let isForeign = false;
  let hasSlash = false;
  const literal = (text: string) => parts.push({ kind: 'literal', text });
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(code);
    if (found) at = pattern.lastIndex;
    return found;
  };
  while (at < code.length) {
    let found: RegExpExecArray | null;
    if ((found = take(/"([^"]*)"/y))) literal(found[1]);
    else if ((found = take(/\\(.)/suy))) literal(found[1]);
    // As wide as another character, or filled up with one: a space does for the first.
    else if (take(/_./suy)) literal(' ');
    else if (take(/\*./suy)) continue;
    else if ((found = take(/\[(h+|m+|s+)\]/iy)))
      parts.push({ kind: 'elapsed', text: found[1].toLowerCase() });
    else if ((found = take(/\[(black|blue|cyan|green|magenta|red|white|yellow)\]/iy)))
      color = colors[found[1].toLowerCase()];
    else if ((found = take(/\[\$([^\]-]*)(?:-([\da-f]{1,8}))?\]/iy))) {
      if (found[1]) literal(found[1]);
      // Month and day names in that language. English ends in 09.
      else if (found[2] && !/09$/.test(found[2].padStart(2, '0'))) isForeign = true;
    } else if (take(/general/iy)) parts.push({ kind: 'general' });
    else if ((found = take(/am\/pm|a\/p/iy))) parts.push({ kind: 'date', text: found[0] });
    else if ((found = take(/e([+-])(?=[0#?])/iy)))
      parts.push({ kind: 'exponent', plus: found[1] === '+' });
    else if ((found = take(/y+|m+|d+|h+|s+(?:\.0{1,3})?/iy)))
      parts.push({ kind: 'date', text: found[0].toLowerCase() });
    else if ((found = take(/[0#?]/y))) parts.push({ kind: 'digit', text: found[0] });
    else if (take(/\./y)) parts.push({ kind: 'point' });
    else if (take(/,/y)) parts.push({ kind: 'comma' });
    else if (take(/%/y)) parts.push({ kind: 'percent' });
    else if (take(/@/y)) parts.push({ kind: 'text' });
    else if ((found = take(/[^a-z[\]\\"*_]/iuy))) {
      literal(found[0]);
      hasSlash ||= found[0] === '/';
    } else return undefined;
  }
  const isDate = parts.some(({ kind }) => kind === 'date' || kind === 'elapsed');
  if (isForeign && isDate) return undefined;
  return { parts, color, isDate, hasSlash };
};

const splitSections = (code: string) => {
  const sections = [''];
  for (const [piece] of code.matchAll(/"[^"]*"|\[[^\]]*\]|[\\_*][^]|[^]/g)) {
    if (piece === ';') sections.push('');
    else sections[sections.length - 1] += piece;
  }
  return sections;
};

/** The 15 digits that Excel keeps, rounded as it does: 1.005 to 1.01, which `toFixed` doesn't. */
const toDigits = (value: number, shift: number, decimals: number) => {
  const [digits, exponent] = value.toExponential(14).split('e');
  const move = Number(exponent) - 14 + shift + decimals;
  if (Math.abs(move) > 60) return move < 0 ? '0' : undefined;
  const whole = BigInt(digits.replace('.', ''));
  if (move >= 0) return String(whole * 10n ** BigInt(move));
  const unit = 10n ** BigInt(-move);
  return String((whole + unit / 2n) / unit);
};

const writeNumber = (value: number, parts: readonly Part[]): string | undefined => {
  const digitsAt = parts.flatMap(({ kind }, at) => (kind === 'digit' ? [at] : []));
  if (!digitsAt.length) {
    // Only words, as "None" for zero.
    return parts.some(({ kind }) => kind !== 'literal' && kind !== 'percent')
      ? undefined
      : parts.map((part) => (part.kind === 'literal' ? part.text : '%')).join('');
  }
  const exponentAt = parts.findIndex(({ kind }) => kind === 'exponent');
  const pointAt = parts.findIndex(({ kind }) => kind === 'point');
  const isBefore = (at: number) => exponentAt < 0 || at < exponentAt;
  const whole = digitsAt.filter((at) => isBefore(at) && (pointAt < 0 || at < pointAt));
  const decimal = digitsAt.filter((at) => isBefore(at) && pointAt >= 0 && at > pointAt);
  // Two decimal points.
  if (parts.filter(({ kind }) => kind === 'point').length > 1) return undefined;

  const lastWhole = whole[whole.length - 1] ?? -1;
  const lastDigit = decimal[decimal.length - 1] ?? lastWhole;
  let shift = 2 * parts.filter(({ kind }) => kind === 'percent').length;
  let isGrouped = false;
  const isRunAfter = (last: number, at: number) =>
    last >= 0 && at > last && parts.slice(last + 1, at).every(({ kind }) => kind === 'comma');
  for (const [at, { kind }] of parts.entries()) {
    if (kind !== 'comma') continue;
    if (at > (whole[0] ?? Infinity) && at < lastWhole) isGrouped = true;
    // Each comma after the last digit is a thousand less.
    else if (isRunAfter(lastWhole, at) || isRunAfter(lastDigit, at)) shift -= 3;
    else return undefined;
  }

  let exponent = 0;
  if (exponentAt >= 0) {
    // Exponents in steps of three.
    if (whole.length !== 1) return undefined;
    exponent = value ? Number(value.toExponential(14).split('e')[1]) + shift : 0;
    // 9.99 may round up to 10.
    const rounded = toDigits(value, shift - exponent, decimal.length);
    if (rounded && rounded.length > decimal.length + 1) exponent += 1;
    shift -= exponent;
  }
  const digits = toDigits(value, shift, decimal.length)?.padStart(decimal.length + 1, '0');
  if (!digits) return undefined;
  const wholeDigits = digits.slice(0, digits.length - decimal.length).replace(/^0+/, '');
  const decimals = digits.slice(digits.length - decimal.length);

  const written = new Map<number, string>();
  let left = wholeDigits;
  let count = 0;
  const group = (digit: string) => {
    const text = isGrouped && count && count % 3 === 0 ? `${digit},` : digit;
    count += 1;
    return text;
  };
  for (const [back, at] of [...whole].reverse().entries()) {
    const part = parts[at];
    const mark = part.kind === 'digit' ? part.text : '0';
    let text = '';
    if (left) {
      text = group(left.slice(-1));
      left = left.slice(0, -1);
    } else if (mark === '0') text = group('0');
    else if (mark === '?') text = ' ';
    // The first place takes all that is left.
    if (back === whole.length - 1) {
      while (left) {
        text = group(left.slice(-1)) + text;
        left = left.slice(0, -1);
      }
    }
    written.set(at, text);
  }
  let isTail = true;
  for (let place = decimal.length - 1; place >= 0; place -= 1) {
    const part = parts[decimal[place]];
    const mark = part.kind === 'digit' ? part.text : '0';
    if (decimals[place] !== '0' || mark === '0') isTail = false;
    written.set(decimal[place], isTail ? (mark === '?' ? ' ' : '') : decimals[place]);
  }
  const exponentDigits = digitsAt.filter((at) => !isBefore(at));
  const lead = String(Math.abs(exponent)).padStart(exponentDigits.length, '0');

  return parts
    .map((part, at) => {
      if (part.kind === 'literal') return part.text;
      if (part.kind === 'percent') return '%';
      if (part.kind === 'point') return whole.length ? '.' : `${left}.`;
      if (part.kind === 'exponent') return `E${exponent < 0 ? '-' : part.plus ? '+' : ''}${lead}`;
      return written.get(at) ?? '';
    })
    .join('');
};

const months =
  'January February March April May June July August September October November December'.split(
    ' '
  );
const days = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const MAX_DATE = 2_958_466;

const writeDate = (value: number, parts: readonly Part[], is1904: boolean) => {
  if (value < 0 || value >= MAX_DATE) return undefined;
  // Digits here would be parts of a second written in a way not known.
  if (parts.some(({ kind }) => !['literal', 'date', 'elapsed', 'comma', 'point'].includes(kind)))
    return undefined;
  const dates = parts.flatMap((part, at) =>
    part.kind === 'date' || part.kind === 'elapsed' ? [{ ...part, at }] : []
  );
  // Before its first day, and around the 29 February 1900 that never was.
  if (!is1904 && value < 61 && dates.some(({ text }) => /^[yd]|^mmm/.test(text))) return undefined;

  const isMinute = new Set<number>();
  for (const [place, { text, at, kind }] of dates.entries()) {
    if (kind !== 'date' || !/^mm?$/.test(text)) continue;
    const before = dates[place - 1]?.text ?? '';
    const after = dates[place + 1]?.text ?? '';
    if (/^h/.test(before) || /^s/.test(after)) isMinute.add(at);
  }
  const decimals = Math.max(0, ...dates.map(({ text }) => text.split('.')[1]?.length ?? 0));
  const scale = 10 ** decimals;
  // Seconds round, but never into the next day: a month's end must not read as the next month. Less
  // than a ten-thousandth of a second short of it is only how the number is stored.
  const day = Math.floor(value + 1e-9);
  const ticks = Math.min(
    86_400 * scale - 1,
    Math.max(0, Math.round((value - day) * 86_400 * scale))
  );
  // From the same ticks as the parts after it, or the two could round to different minutes.
  const elapsed = day * 86_400 + Math.floor(ticks / scale);
  const epoch = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + (day * 86_400 + Math.floor(ticks / scale)) * 1000);
  const hour = date.getUTCHours();
  const isHalfDay = dates.some(({ text }) => /^a/i.test(text));
  const pad = (part: number, text: string) => String(part).padStart(Math.min(text.length, 2), '0');

  return parts
    .map((part, at) => {
      if (part.kind === 'literal') return part.text;
      if (part.kind === 'comma') return ',';
      if (part.kind === 'point') return '.';
      if (part.kind === 'elapsed') {
        const unit = { h: 3600, m: 60, s: 1 }[part.text[0]] ?? 1;
        return String(Math.floor(elapsed / unit)).padStart(part.text.length, '0');
      }
      if (part.kind !== 'date') return '';
      const { text } = part;
      if (text === 'AM/PM' || /^am/i.test(text)) return hour < 12 ? 'AM' : 'PM';
      if (/^a/i.test(text)) return hour < 12 ? 'A' : 'P';
      if (text[0] === 'y')
        return text.length < 3
          ? String(date.getUTCFullYear() % 100).padStart(2, '0')
          : String(date.getUTCFullYear());
      if (text[0] === 'd') {
        const weekday = days[date.getUTCDay()];
        if (text.length < 3) return pad(date.getUTCDate(), text);
        return text.length === 3 ? weekday.slice(0, 3) : weekday;
      }
      if (text[0] === 'h') return pad(isHalfDay ? hour % 12 || 12 : hour, text);
      if (text[0] === 's') {
        const [whole, rest] = text.split('.');
        const part = String(ticks % scale).padStart(decimals, '0');
        return pad(date.getUTCSeconds(), whole) + (rest ? `.${part.slice(0, rest.length)}` : '');
      }
      if (isMinute.has(at)) return pad(date.getUTCMinutes(), text);
      const month = months[date.getUTCMonth()];
      if (text.length < 3) return pad(date.getUTCMonth() + 1, text);
      return text.length === 3 ? month.slice(0, 3) : text.length === 5 ? month[0] : month;
    })
    .join('');
};

export interface NumberFormat {
  isGeneral: boolean;
  /** Nothing when the plain value has to do. */
  number: (value: number, is1904: boolean) => Formatted | undefined;
  /** At most `maxChars` of it, since a format can repeat the text many times. */
  text: (text: string, maxChars: number) => Formatted | undefined;
}

const plain: NumberFormat = {
  isGeneral: true,
  number: () => undefined,
  text: () => undefined,
};

export const readFormat = (code: string | undefined): NumberFormat => {
  if (!code || code.length > MAX_CODE_CHARS || /^general$/i.test(code)) {
    return { ...plain, isGeneral: Boolean(code) && code!.length <= MAX_CODE_CHARS };
  }
  const codes = splitSections(code);
  // A condition such as [>=100], or more parts than there can be.
  if (codes.length > 4 || /\[[<>=]/.test(code)) return { ...plain, isGeneral: false };
  const sections = codes.map(readSection);
  const isForText = (section?: Section) => section?.parts.some(({ kind }) => kind === 'text');
  // The last part may be for text, whatever its place.
  const textAt = codes.length === 4 ? 3 : isForText(sections.at(-1)) ? codes.length - 1 : -1;
  const numbers = textAt > 0 ? sections.slice(0, textAt) : sections;

  return {
    isGeneral: false,
    number: (value, is1904) => {
      if (textAt === 0) return undefined;
      const at = value < 0 && numbers.length > 1 ? 1 : value === 0 && numbers.length > 2 ? 2 : 0;
      const section = numbers[at];
      if (!section) return undefined;
      const { parts, color, isDate } = section;
      // Nothing at all, as ;;; hides a value.
      if (!parts.length) return codes.length > 1 ? { text: '', color } : undefined;
      if (isDate) {
        const text = writeDate(value, parts, is1904);
        return text === undefined ? undefined : { text, color };
      }
      if (parts.some(({ kind }) => kind === 'general' || kind === 'text')) return undefined;
      if (section.hasSlash) return undefined;
      const text = writeNumber(Math.abs(value), parts);
      if (text === undefined) return undefined;
      return { text: value < 0 && at === 0 ? `-${text}` : text, color };
    },
    text: (text, maxChars) => {
      const section = sections[textAt];
      if (!section) return undefined;
      if (section.parts.some(({ kind }) => kind !== 'literal' && kind !== 'text')) return undefined;
      let written = '';
      for (const part of section.parts) {
        written += part.kind === 'literal' ? part.text : text;
        if (written.length >= maxChars) break;
      }
      return { text: written.slice(0, maxChars), color: section.color };
    },
  };
};
