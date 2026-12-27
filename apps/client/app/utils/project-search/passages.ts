/*
 * Cuts texts into passages and finds the ones that say most about a query. It runs in a worker, so
 * its imports are relative.
 */
import { fitWeight } from '../text-weight';
import { fold } from '../thread-search';
import { toBaseWord, toPlainText } from './words';

export interface SearchedPart {
  text: string;
  /** Said around it, such as its chat's name. It counts for the ranking and isn't shown. */
  about?: string;
  /** Which chat or file it is of. */
  document?: number;
}

export interface SearchRequest {
  /** Messages and pages. */
  parts: readonly SearchedPart[];
  queries: readonly string[];
}

export interface FoundPassage {
  /** The place of its part in the request. */
  part: number;
  start: number;
  end: number;
  /** Where in the part the word is that says most about it. Missing when only `about` has any. */
  word?: [start: number, end: number];
}

export const MAX_PASSAGE_CHARS = 1_600;
export const MAX_PASSAGES = 8;
const MAX_FROM_GROUP = 2;
/** No passage ends before this, unless its text does. */
const MIN_PASSAGE_SHARE = 0.4;
const MAX_TERMS = 40;

/** The best places to end a passage first. Each is tried on one passage's text only. */
const BREAKS = [/\n(?=#{1,6} )/g, /\n\s*\n/g, /\n/g, /[.!?\u3002\uff01\uff1f]+\s*/g, /\s/g];

const findBreak = (text: string) => {
  const min = text.length * MIN_PASSAGE_SHARE;
  for (const pattern of BREAKS) {
    let last = 0;
    for (const match of text.matchAll(pattern)) last = match.index + match[0].length;
    if (last >= min) return last;
  }
  return /[\ud800-\udbff]$/.test(text) ? text.length - 1 : text.length;
};

/** Where each passage starts and ends. Together they have all of the text. */
export const cutPassages = (text: string) => {
  const passages: { start: number; end: number }[] = [];
  for (let start = 0; start < text.length;) {
    const room = fitWeight(text, MAX_PASSAGE_CHARS, start);
    const end =
      start + room >= text.length
        ? text.length
        : start + findBreak(text.slice(start, start + room));
    if (text.slice(start, end).trim()) passages.push({ start, end });
    start = end;
  }
  return passages;
};

/** Written without spaces, so a query is looked for by its pairs of characters. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;
const WORDS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}\p{M}]+|[\p{L}\p{M}\p{N}]+/gu;

interface Term {
  /** What every form of the word starts with. */
  root: string;
  /** Not in one of the scripts without spaces, where the root may be anywhere. */
  word?: {
    base: string;
    /** Longer words that start with this count too. A short one is the start of too many. */
    start?: string;
    /** As the query has it, with its accents. */
    written: Set<string>;
  };
  /** The number with or without marks between its groups. */
  number?: RegExp;
}

const isNumber = (word: string) => /^[1-9]\d{3,14}$/.test(word);

/** 12000 as 12,000, 12.000 or 12 000, and 120000 as 1,20,000 too, but not as part of another. */
const toNumberPattern = (digits: string) => {
  const grouped = [...digits]
    .map((digit, at) => {
      const left = digits.length - at;
      const isGroupStart = at > 0 && left >= 3 && (left % 3 === 0 || left % 2 === 1);
      return isGroupStart ? `[,.'\\u2019 \\u00a0\\u202f]?${digit}` : digit;
    })
    .join('');
  return new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}]|\\d[,.])${grouped}(?![\\p{L}\\p{M}\\p{N}]|,\\d)`,
    'gu'
  );
};

const toTerm = (written: string): Term => {
  if (isNumber(written)) return { root: written, number: toNumberPattern(written) };
  const { plain } = toPlainText(written);
  const base = toBaseWord(plain);
  // In scripts such as Devanagari, three characters are a word of two syllables.
  const isLong = base.length > 3 || (base.length === 3 && /\p{M}/u.test(base));
  return {
    root: /^[a-z]{3,}[ey]$/.test(base) ? base.slice(0, -1) : base,
    word: {
      base,
      ...(isLong && !/\p{N}/u.test(base) && { start: base }),
      written: new Set([written]),
    },
  };
};

export const toTerms = (queries: readonly string[]) => {
  const terms = new Map<string, Term>();
  for (const [word] of queries.flatMap((query) => [
    ...fold(query.normalize('NFC'))
      .replace(/(?<![\d,.])\d{1,3}(?:,\d{2,3})*,\d{3}(?![\d,])/g, (number) =>
        number.replaceAll(',', '')
      )
      .matchAll(WORDS),
  ])) {
    if (!UNSPACED.test(word)) {
      const term = toTerm(word);
      const key = `${term.word?.base ?? term.root} `;
      const known = terms.get(key);
      if (known) known.word?.written.add(word);
      else terms.set(key, term);
    } else {
      const letters = [...word];
      if (letters.length === 1) terms.set(word, { root: word });
      for (let at = 1; at < letters.length; at += 1) {
        const root = letters[at - 1] + letters[at];
        terms.set(root, { root });
      }
    }
  }
  return [...terms.values()].slice(0, MAX_TERMS);
};

const LETTER = /[\p{L}\p{M}\p{N}]/u;
const isLetter = (text: string, at: number) => {
  const code = text.charCodeAt(at);
  // Nearly always so, and much quicker than the pattern.
  if (code < 0x80) return (code > 96 && code < 123) || (code > 47 && code < 58);
  return LETTER.test(String.fromCodePoint(text.codePointAt(at) ?? 0));
};

/** Another form of the word, or one with other accents, against the word as the query has it. */
const FORM_WEIGHT = 0.6;

/** Where the term is in the text, in order, and how much each place counts. */
const findTerm = (
  text: string,
  { plain, toPlace }: ReturnType<typeof toPlainText>,
  { root, word, number }: Term
) => {
  const places: { start: number; end: number; weight: number }[] = [];
  if (number) {
    for (const { 0: found, index } of plain.matchAll(number)) {
      places.push({ start: toPlace(index), end: toPlace(index + found.length), weight: 1 });
    }
    return places;
  }
  const nextWord = /[\p{L}\p{M}\p{N}]{1,60}/uy;
  for (let at = plain.indexOf(root); at !== -1; at = plain.indexOf(root, at + root.length)) {
    if (!word) {
      places.push({ start: toPlace(at), end: toPlace(at + root.length), weight: 1 });
      continue;
    }
    if (at > 0 && isLetter(plain, at - 1)) continue;
    nextWord.lastIndex = at;
    const [found] = nextWord.exec(plain) ?? [root];
    if (toBaseWord(found) !== word.base && !(word.start && found.startsWith(word.start))) continue;
    const [start, end] = [toPlace(at), toPlace(at + found.length)];
    const isSame = word.written.has(fold(text.slice(start, end).normalize('NFC')));
    places.push({ start, end, weight: isSame ? 1 : FORM_WEIGHT });
  }
  return places;
};

// As is usual for BM25.
const K1 = 1.2;
const B = 0.75;
/** A word in what is said around a passage, against one in it. */
const ABOUT_WEIGHT = 0.5;

/**
 * The best passages first, no more than two of one part. Those with none of the words, where the name
 * of the chat or file has some, come last, and no more than two of each: they would crowd out others.
 */
export const findPassages = ({ parts, queries }: SearchRequest): FoundPassage[] => {
  const terms = toTerms(queries);
  if (!terms.length) return [];
  const passages: (FoundPassage & { counts: number[]; words: ([number, number] | undefined)[] })[] =
    [];
  let chars = 0;
  const abouts = new Map<string, boolean[]>();
  parts.forEach(({ text, about = '' }, part) => {
    const plainText = toPlainText(text);
    let isAbout = abouts.get(about);
    if (!isAbout) {
      const plainAbout = toPlainText(about);
      isAbout = terms.map((term) => findTerm(about, plainAbout, term).length > 0);
      abouts.set(about, isAbout);
    }
    const cut = cutPassages(text).map(({ start, end }) => {
      chars += end - start;
      const counts = isAbout!.map((is) => (is ? ABOUT_WEIGHT : 0));
      const words: ([number, number] | undefined)[] = terms.map(() => undefined);
      return { part, start, end, counts, words };
    });
    terms.forEach((term, index) => {
      let passage = 0;
      for (const { start, end, weight } of findTerm(text, plainText, term)) {
        while (passage < cut.length && cut[passage].end <= start) passage += 1;
        if (passage === cut.length) break;
        cut[passage].counts[index] += weight;
        cut[passage].words[index] ??= [start, end];
      }
    });
    for (const passage of cut) passages.push(passage);
  });

  const averageChars = chars / passages.length;
  const rarity = terms.map((_, index) => {
    const having = passages.filter(({ counts }) => counts[index] > 0).length;
    return Math.log(1 + (passages.length - having + 0.5) / (having + 0.5));
  });
  const ranked = passages
    .map((passage) => {
      const size = K1 * (1 - B + (B * (passage.end - passage.start)) / averageChars);
      const score = passage.counts.reduce(
        (sum, count, index) => sum + (rarity[index] * count * (K1 + 1)) / (count + size),
        0
      );
      return { passage, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.passage.part - b.passage.part);

  const hasWord = ({ passage }: (typeof ranked)[number]) => passage.words.some(Boolean);
  const taken = new Map<number | string, number>();
  const best: FoundPassage[] = [];
  for (const found of [...ranked.filter(hasWord), ...ranked.filter((one) => !hasWord(one))]) {
    const { part, start, end, words } = found.passage;
    const group = hasWord(found) ? part : `document ${parts[part].document}`;
    const count = taken.get(group) ?? 0;
    if (count >= MAX_FROM_GROUP) continue;
    taken.set(group, count + 1);
    const rarest = words.reduce(
      (top, word, index) => (word && (top === -1 || rarity[index] > rarity[top]) ? index : top),
      -1
    );
    best.push({ part, start, end, ...(rarest !== -1 && { word: words[rarest] }) });
    if (best.length === MAX_PASSAGES) break;
  }
  return best;
};
