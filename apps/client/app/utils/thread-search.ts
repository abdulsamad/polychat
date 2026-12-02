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

/** Markdown marks and line breaks would clutter a one-line snippet. */
const toPlainText = (text: string) =>
  text
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/[*_`#>|~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The query's words, lowercased; every one must appear for a thread to match. */
export const toSearchTerms = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

const snippetAround = (text: string, term: string): SearchSnippet | undefined => {
  const index = text.toLowerCase().indexOf(term);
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
    const texts = (messagesByThread[id] || [])
      .map(({ content }) => toPlainText(content || ''))
      .filter(Boolean);
    const haystack = [name, ...texts].join('\n').toLowerCase();
    if (!terms.every((term) => haystack.includes(term))) return [];

    const snippet = texts
      .map((text) => snippetAround(text, terms[0]))
      .find((found): found is SearchSnippet => Boolean(found));
    return [{ id, snippet }];
  });
};
