import type { PythonRun } from 'utils';
// Relative: the project search reads this in a worker, whose bundle has no aliases.
import { getReplyAnswer } from './reply-steps';

/** What search needs from a thread. */
export interface SearchableThread {
  id: string;
  name: string;
  /** The name of the project it is in. */
  project?: string;
  /** The last message a fork copied. Its own messages, after it, tell it from its family. */
  copiedUpTo?: string;
}

/** What search needs from a message: its text. */
export interface SearchableMessage {
  id?: string;
  content?: string;
  pythonRuns?: readonly PythonRun[];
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
  /** The message to open the chat at: the snippet's, unless the title says more than it does. */
  messageId?: string;
  /** Nothing matched as typed; this title only comes close. */
  isSimilar?: boolean;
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
export const fold = (text: string) =>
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
  const text = toPlainText(getReplyAnswer({ content, pythonRuns: message.pythonRuns }).text);
  const plain = { content, text, folded: fold(text) };
  plainTextCache.set(message, plain);
  return plain;
};

/** Where the query's words are in `text`, in order. They can overlap. */
export const findTerms = (text: string, terms: string[]) => {
  const folded = fold(text);
  const ranges: [number, number][] = [];
  terms.forEach((term) => {
    if (!term) return;
    for (let at = folded.indexOf(term); at !== -1;) {
      ranges.push([at, at + term.length]);
      at = folded.indexOf(term, at + term.length);
    }
  });
  return ranges.sort((a, b) => a[0] - b[0]);
};

/** `text` cut into pieces, marking the ones that are a query word. */
export const splitByTerms = (text: string, terms: string[]) => {
  const parts: { text: string; isMatch: boolean }[] = [];
  let done = 0;
  findTerms(text, terms).forEach(([start, end]) => {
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

/** Letters and digits alone, which rendering markdown leaves as they are. */
const toLetters = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, '');

const countShared = (a: string, b: string) => {
  let count = 0;
  while (count < a.length && a[count] === b[count]) count += 1;
  return count;
};

const reverse = (text: string) => [...text].reverse().join('');

const findSnippet = (text: string, { before, match, after }: SearchSnippet) => {
  const folded = fold(text);
  const wantedBefore = reverse(toLetters(before));
  const wantedAfter = toLetters(after);
  let best: [number, number] | undefined;
  let score = -1;
  // The rendered text keeps the accents as they were written.
  for (const term of new Set([fold(match), fold(match).normalize('NFD')])) {
    if (!term) continue;
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + 1)) {
      const end = at + term.length;
      const shared =
        countShared(wantedBefore, reverse(toLetters(text.slice(Math.max(0, at - 80), at)))) +
        countShared(wantedAfter, toLetters(text.slice(end, end + 200)));
      if (shared > score) [best, score] = [[at, end], shared];
    }
  }
  return best && { place: best, score };
};

/**
 * Where a snippet's match is in its message as rendered, which has no markdown marks and can lack
 * parts, such as a link's address. Of several, the one whose surroundings are most like the snippet's.
 */
export const locateSnippet = (text: string, snippet: SearchSnippet) =>
  findSnippet(text, snippet)?.place;

/** Which of a message's links has a snippet's match in its address, or -1. */
export const locateInLinks = (links: { text: string; url: string }[], snippet: SearchSnippet) => {
  const scores = links.map(({ text, url }) => findSnippet(`${text} ${url}`, snippet)?.score ?? -1);
  const best = Math.max(-1, ...scores);
  return best === -1 ? -1 : scores.indexOf(best);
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

/** Typos forgiven in a word. Short words, numbers and code are too easily another one. */
const getTypoLimit = (term: string) => {
  if (term.length < 4 || !/^[\p{L}\p{M}]+$/u.test(term)) return 0;
  return term.length < 8 ? 1 : 2;
};

/**
 * Whether `term` is `word`, or from 5 letters its start, give or take its typos: a letter
 * missing, added or wrong, or two swapped. The first letter must be right, which keeps unrelated
 * words out.
 */
const isTypoOf = (term: string, word: string) => {
  const limit = getTypoLimit(term);
  if (!limit || term[0] !== word[0] || term.length > word.length + limit) return false;
  let beforeLast: number[] = [];
  let last = Array.from({ length: word.length + 1 }, (_, index) => index);
  for (let i = 1; i <= term.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      const isSame = term[i - 1] === word[j - 1];
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (isSame ? 0 : 1));
      if (i > 1 && j > 1 && term[i - 1] === word[j - 2] && term[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
    }
    [beforeLast, last] = [last, row];
  }
  return (term.length < 5 ? last[word.length] : Math.min(...last)) <= limit;
};

const findSimilarTitles = (threads: SearchableThread[], terms: string[]): ThreadSearchResult[] =>
  threads.flatMap(({ id, name }) => {
    const title = fold(toPlainText(name));
    const words = title.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    const isSimilar = terms.every(
      (term) => title.includes(term) || words.some((word) => isTypoOf(term, word))
    );
    return isSimilar ? [{ id, isSimilar }] : [];
  });

/**
 * Threads whose title and messages together contain every word of the query, each with a snippet
 * that shows as many of the words its title lacks as it can. Those whose title has every word come
 * first, and those that need their project's name for one come last; otherwise the order given is
 * kept. With no match at all, titles that come close.
 */
export const searchThreads = (
  threads: SearchableThread[],
  messagesByThread: Record<string, SearchableMessage[] | undefined>,
  query: string
): ThreadSearchResult[] => {
  const terms = toSearchTerms(query);
  if (!terms.length) return threads.map(({ id }) => ({ id }));

  // Many chats share a project.
  const projectNames = new Map<string, string>();
  const inProject = (project: string, term: string) => {
    const known = projectNames.get(project) ?? fold(toPlainText(project));
    projectNames.set(project, known);
    return known.includes(term);
  };
  const titleMatches: ThreadSearchResult[] = [];
  const otherMatches: ThreadSearchResult[] = [];
  const projectMatches: ThreadSearchResult[] = [];
  threads.forEach(({ id, name, project, copiedUpTo }) => {
    // As shown, and as the query is cleaned, so `my_func_()` is found by its own name.
    const titles = [fold(name.normalize('NFC')), fold(toPlainText(name))];
    const messages = messagesByThread[id] || [];
    const ownStart = copiedUpTo
      ? messages.findIndex((message) => message.id === copiedUpTo) + 1
      : 0;
    const texts = [...messages.slice(ownStart), ...messages.slice(0, ownStart)]
      .map((message) => ({ ...toPlainMessage(message), id: message.id }))
      .filter(({ text }) => text);
    const inTitle = (term: string) => titles.some((title) => title.includes(term));
    const found = (term: string) =>
      inTitle(term) || texts.some(({ folded }) => folded.includes(term));
    const isFound = terms.every(found);
    if (!isFound && !(project && terms.every((term) => found(term) || inProject(project, term)))) {
      return;
    }

    const missing = terms.filter((term) => !inTitle(term));
    const wanted = missing.length ? missing : terms;
    // Most chats are named by their first prompt, which would only repeat the title.
    const untitled = texts.filter(({ folded }) => !titles.includes(folded));
    const message = pickBest(untitled, ({ folded }) => countTerms(folded, wanted));
    const snippets = message ? wanted.flatMap((term) => snippetAround(message, term) ?? []) : [];
    const snippet = pickBest(snippets, ({ before, match, after }) =>
      countTerms(fold(before + match + after), wanted)
    );
    // The title is the match, and a message that repeats part of it isn't where to go.
    const isPlace = missing.length || terms.every((term) => message?.folded.includes(term));
    (!isFound ? projectMatches : missing.length ? otherMatches : titleMatches).push({
      id,
      snippet,
      messageId: snippet && isPlace ? message?.id : undefined,
    });
  });
  const matches = [...titleMatches, ...otherMatches, ...projectMatches];
  return matches.length ? matches : findSimilarTitles(threads, terms);
};
