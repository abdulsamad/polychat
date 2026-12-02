/** What search needs from a thread: its id and title. */
export interface SearchableThread {
  id: string;
  name: string;
}

/** What search needs from a message: its text. */
export interface SearchableMessage {
  content?: string;
}

export interface SearchSnippet {
  before: string;
  match: string;
  after: string;
}

export interface ThreadSearchResult {
  id: string;
  /** Where the first word was found in a message; absent when only the title matched. */
  snippet?: SearchSnippet;
}

const SNIPPET_BEFORE = 24;
const SNIPPET_AFTER = 72;

/**
 * Markdown marks and line breaks would clutter a one-line snippet. Marks inside a word, as in
 * user_id or 2*3, are part of the text and stay. The query goes through the same steps, so
 * whatever someone types matches the text the way it is shown.
 */
const toPlainText = (text: string) =>
  text
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]+/gm, '')
    .replace(/(^|[^\p{L}\p{N}*_~`])[*_~`]+|[*_~`]+(?=[^\p{L}\p{N}]|$)/gu, '$1')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The query's words, lowercased; every one must appear for a thread to match. */
export const toSearchTerms = (query: string) =>
  toPlainText(query).toLowerCase().split(' ').filter(Boolean);

interface PlainMessage {
  content: string;
  text: string;
  lower: string;
}

// A streaming reply changes many times a second; every other message keeps its plain text.
const plainTextCache = new WeakMap<SearchableMessage, PlainMessage>();

const toPlainMessage = (message: SearchableMessage): PlainMessage => {
  const content = message.content || '';
  const cached = plainTextCache.get(message);
  if (cached?.content === content) return cached;
  const text = toPlainText(content);
  const plain = { content, text, lower: text.toLowerCase() };
  plainTextCache.set(message, plain);
  return plain;
};

const snippetAround = ({ text, lower }: PlainMessage, term: string): SearchSnippet | undefined => {
  const index = lower.indexOf(term);
  if (index === -1) return undefined;

  // Cut on word boundaries, so the snippet never opens or closes mid-word.
  let start = Math.max(0, index - SNIPPET_BEFORE);
  const nextSpace = text.indexOf(' ', start);
  if (start > 0 && nextSpace !== -1 && nextSpace < index) start = nextSpace + 1;
  let end = Math.min(text.length, index + term.length + SNIPPET_AFTER);
  const lastSpace = text.lastIndexOf(' ', end);
  if (end < text.length && lastSpace > index + term.length) end = lastSpace;
  return {
    before: (start > 0 ? '...' : '') + text.slice(start, index),
    match: text.slice(index, index + term.length),
    after: text.slice(index + term.length, end) + (end < text.length ? '...' : ''),
  };
};

/**
 * Threads whose title and messages together contain every word of the query, in the order
 * given, each with a snippet from the first message that contains the first word.
 */
export const searchThreads = (
  threads: SearchableThread[],
  messagesByThread: Record<string, SearchableMessage[] | undefined>,
  query: string
): ThreadSearchResult[] => {
  const terms = toSearchTerms(query);
  if (!terms.length) return threads.map(({ id }) => ({ id }));

  return threads.flatMap(({ id, name }) => {
    const title = name.toLowerCase();
    const texts = (messagesByThread[id] || []).map(toPlainMessage).filter(({ text }) => text);
    const found = (term: string) =>
      title.includes(term) || texts.some(({ lower }) => lower.includes(term));
    if (!terms.every(found)) return [];

    const first = texts.find(({ lower }) => lower.includes(terms[0]));
    return [{ id, snippet: first && snippetAround(first, terms[0]) }];
  });
};
