/** What search needs from a thread. */
export interface SearchableThread {
  id: string;
  name: string;
  /** The last message a fork copied. Its own messages, after it, tell it from its family. */
  copiedUpTo?: string;
}

/** What search needs from a message: its text. */
export interface SearchableMessage {
  id?: string;
  content?: string;
}

export interface SearchSnippet {
  before: string;
  match: string;
  after: string;
}

export interface ThreadSearchResult {
  id: string;
  /** The message text that shows the most of the query; absent when only the title matched. */
  snippet?: SearchSnippet;
}

const SNIPPET_BEFORE = 24;
const SNIPPET_AFTER = 72;

const isWordCharacter = (character: string | undefined) => /[\p{L}\p{N}]/u.test(character ?? '');

/** Drops marks at the edge of a word and keeps those inside one. */
const stripMarks = (marks: string, at: number, text: string) => {
  // A letter outside the basic plane is two code units, so read the whole one before the marks.
  const before = [...text.slice(Math.max(0, at - 2), at)].at(-1);
  const next = text.codePointAt(at + marks.length);
  const after = next === undefined ? undefined : String.fromCodePoint(next);
  return isWordCharacter(before) && isWordCharacter(after) ? marks : '';
};

/**
 * Markdown marks and line breaks would clutter a one-line snippet. Marks inside a word, as in
 * user_id or 2*3, are part of the text and stay. The query goes through the same steps, so
 * whatever someone types matches the text the way it is shown.
 */
const toPlainText = (text: string) =>
  text
    .normalize('NFC')
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]+/gm, '')
    .replace(/[*_~`]+/g, stripMarks)
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Text as it is compared: any case, with Turkish dotted I as a plain one and both Greek small
 * sigmas alike. It never changes the length, so positions also hold in the original text.
 */
const fold = (text: string) =>
  text
    .replace(/\u0130/g, 'I')
    .toLowerCase()
    .replace(/\u03c2/g, '\u03c3');

/** The query's words, folded; every one must appear for a thread to match. */
export const toSearchTerms = (query: string) => fold(toPlainText(query)).split(' ').filter(Boolean);

interface PlainMessage {
  content: string;
  text: string;
  folded: string;
}

// A streaming reply changes many times a second; every other message keeps its plain text.
const plainTextCache = new WeakMap<SearchableMessage, PlainMessage>();

const toPlainMessage = (message: SearchableMessage): PlainMessage => {
  const content = message.content || '';
  const cached = plainTextCache.get(message);
  if (cached?.content === content) return cached;
  const text = toPlainText(content);
  const plain = { content, text, folded: fold(text) };
  plainTextCache.set(message, plain);
  return plain;
};

/** `text` cut into pieces, marking the ones that are a query word. */
export const splitByTerms = (text: string, terms: string[]) => {
  const folded = fold(text);
  const ranges: [number, number][] = [];
  terms.forEach((term) => {
    if (!term) return;
    for (let at = folded.indexOf(term); at !== -1;) {
      ranges.push([at, at + term.length]);
      at = folded.indexOf(term, at + term.length);
    }
  });
  ranges.sort((a, b) => a[0] - b[0]);

  const parts: { text: string; isMatch: boolean }[] = [];
  let done = 0;
  ranges.forEach(([start, end]) => {
    if (end <= done) return;
    // Words can overlap: what is already marked is not repeated.
    const from = Math.max(start, done);
    if (from > done) parts.push({ text: text.slice(done, from), isMatch: false });
    parts.push({ text: text.slice(from, end), isMatch: true });
    done = end;
  });
  if (done < text.length) parts.push({ text: text.slice(done), isMatch: false });
  return parts;
};

/** Whether a cut here would split an emoji, or another character of two code units. */
const isMidCharacter = (text: string, at: number) => /[\udc00-\udfff]/.test(text.charAt(at));

const snippetAround = ({ text, folded }: PlainMessage, term: string): SearchSnippet | undefined => {
  const index = folded.indexOf(term);
  if (index === -1) return undefined;
  const matchEnd = index + term.length;

  // Cut on word boundaries, so the snippet never opens or closes mid-word.
  let start = Math.max(0, index - SNIPPET_BEFORE);
  const nextSpace = text.indexOf(' ', start);
  if (start > 0 && nextSpace !== -1 && nextSpace < index) start = nextSpace + 1;
  if (isMidCharacter(text, start)) start += 1;
  let end = Math.min(text.length, matchEnd + SNIPPET_AFTER);
  const lastSpace = text.lastIndexOf(' ', end);
  if (end < text.length && lastSpace > matchEnd) end = lastSpace;
  if (isMidCharacter(text, end)) end -= 1;
  return {
    before: (start > 0 ? '...' : '') + text.slice(start, index),
    match: text.slice(index, matchEnd),
    after: text.slice(matchEnd, end) + (end < text.length ? '...' : ''),
  };
};

const countTerms = (folded: string, terms: string[]) =>
  terms.filter((term) => folded.includes(term)).length;

/** The first item with the highest score, or undefined when none scores. */
const pickBest = <T>(items: T[], getScore: (item: T) => number) => {
  let best: T | undefined;
  let bestScore = 0;
  items.forEach((item) => {
    const score = getScore(item);
    if (score > bestScore) [best, bestScore] = [item, score];
  });
  return best;
};

/**
 * Threads whose title and messages together contain every word of the query, in the order
 * given, each with a snippet that shows as many of the words its title lacks as it can.
 */
export const searchThreads = (
  threads: SearchableThread[],
  messagesByThread: Record<string, SearchableMessage[] | undefined>,
  query: string
): ThreadSearchResult[] => {
  const terms = toSearchTerms(query);
  if (!terms.length) return threads.map(({ id }) => ({ id }));

  return threads.flatMap(({ id, name, copiedUpTo }) => {
    // As shown, and as the query is cleaned, so `my_func_()` is found by its own name.
    const titles = [fold(name.normalize('NFC')), fold(toPlainText(name))];
    const messages = messagesByThread[id] || [];
    const ownStart = copiedUpTo
      ? messages.findIndex((message) => message.id === copiedUpTo) + 1
      : 0;
    const texts = [...messages.slice(ownStart), ...messages.slice(0, ownStart)]
      .map(toPlainMessage)
      .filter(({ text }) => text);
    const inTitle = (term: string) => titles.some((title) => title.includes(term));
    const found = (term: string) =>
      inTitle(term) || texts.some(({ folded }) => folded.includes(term));
    if (!terms.every(found)) return [];

    const missing = terms.filter((term) => !inTitle(term));
    const wanted = missing.length ? missing : terms;
    const message = pickBest(texts, ({ folded }) => countTerms(folded, wanted));
    const snippets = message ? wanted.flatMap((term) => snippetAround(message, term) ?? []) : [];
    const snippet = pickBest(snippets, ({ before, match, after }) =>
      countTerms(fold(before + match + after), wanted)
    );
    return [{ id, snippet }];
  });
};
