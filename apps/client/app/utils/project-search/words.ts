/*
 * How the words of a query and of a text are compared: any case, with or without accents, and in
 * the common forms of an English word. Relative imports only, for the search worker.
 */
import { fold } from '../thread-search';

/** Letters with an accent, or written in parts as macOS does. Made plain, their length can change. */
const MARKED =
  /[\u1100-\u11ff]+|[\u3040-\u30ff][\u3099\u309a]|[\u0600-\u06ff][\u0653-\u0655]|[A-Za-z][\u0300-\u036f]+|[\u00c0-\u052f\u1e00-\u1fff][\u0300-\u036f]*/g;
const HAS_ACCENTS = /^[A-Za-z\u00c0-\u052f\u1e00-\u1fff]/;
const SPELLED: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd' };

const plainLetters = new Map<string, string>();

const toPlainLetters = (letters: string) => {
  const known = plainLetters.get(letters);
  if (known !== undefined) return known;
  const whole = fold(letters.normalize('NFC'));
  const plain = HAS_ACCENTS.test(whole)
    ? whole
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[ßæœøłđ]/g, (letter) => SPELLED[letter])
    : whole;
  if (letters.length < 3) plainLetters.set(letters, plain);
  return plain;
};

/** The text to look in, and where a place in it is in the text as it was written. */
export const toPlainText = (text: string) => {
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7f]/.test(text)) return { plain: fold(text), toPlace: (at: number) => at };
  const shifts: { at: number; by: number }[] = [];
  let plain = '';
  let last = 0;
  let by = 0;
  for (const { 0: letters, index } of text.matchAll(MARKED)) {
    const made = toPlainLetters(letters);
    plain += text.slice(last, index) + made;
    last = index + letters.length;
    if (made.length !== letters.length) {
      by += letters.length - made.length;
      shifts.push({ at: plain.length, by });
    }
  }
  plain += text.slice(last);
  const toPlace = (at: number) => {
    let [low, high] = [0, shifts.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (shifts[middle].at <= at) low = middle + 1;
      else high = middle;
    }
    return at + (shifts[low - 1]?.by ?? 0);
  };
  return { plain: fold(plain), toPlace };
};

const VOWEL = /[aeiouy]/;
/** Such as "hir" and "pric": one syllable that a silent e ends, or whose last letter is doubled. */
const SHORT = /^[^aeiouy]*[aeiouy][^aeiouywx]$/;

const withoutPlural = (word: string) => {
  if (!word.endsWith('s') || /(?:[sui]s|^news)$/.test(word)) return word;
  if (/(?:[sxz]|[cs]h)es$/.test(word) && word.length > 4) return word.slice(0, -2);
  return word.slice(0, -1);
};

const withoutTense = (word: string) => {
  const base = /^(.{2,}?)(?:ing|ed)$/.exec(word)?.[1];
  if (!base || word.endsWith('eed') || !VOWEL.test(base)) return word;
  if (/([^aeiouylsz])\1$/.test(base)) return base.slice(0, -1);
  return SHORT.test(base) ? `${base}e` : base;
};

/**
 * One form for all forms of an English word: fee and fees, company and companies, hire, hired and
 * hiring. It needn't be a word itself. Others come back as they are, or as wrong as their like.
 */
export const toBaseWord = (word: string) => {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return word;
  const one = withoutPlural(word);
  if (one.length < 4) return one;
  if (/i(?:e|ed)$/.test(one) && one.length > 4) return one.replace(/ied?$/, 'y');
  const base = withoutTense(one);
  if (base.length < 4 || !base.endsWith('e') || base.endsWith('ee')) return base;
  const cut = base.slice(0, -1);
  return SHORT.test(cut) && !/[sz]$/.test(cut) ? base : cut;
};
