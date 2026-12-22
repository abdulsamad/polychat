/**
 * Soft fade-in for text arriving in a streaming reply. In each block that still has text fading,
 * every word is wrapped in a span (every word, so the block keeps its shape as text grows and
 * React never moves a running fade onto other words), and only words that arrived within the last
 * `STREAM_FADE_MS` carry the fade class. A block whose text has all settled goes back to plain
 * text, so a long reply never carries a span per word, and a finished one carries none. Arrival is decided by a word's offset in the markdown source, so a paragraph that is
 * rebuilt (a list starting, bold closing) never fades in again. The words of one arrival are
 * spread over up to `STREAM_FADE_SPREAD_MS`, so a provider that sends a sentence at a time still
 * reads word by word.
 */

/** `.stream-fade` in app.css runs 450ms. */
const FADE_DURATION_MS = 450;
export const STREAM_FADE_SPREAD_MS = 180;
/** How long a word keeps its fade class: its delay, its fade, and some slack. */
export const STREAM_FADE_MS = FADE_DURATION_MS + STREAM_FADE_SPREAD_MS + 40;
export const STREAM_FADE_CLASS = 'stream-fade';

/** The text reached `length` at `time`. */
export interface FadeEntry {
  length: number;
  time: number;
}

/**
 * Remembers when the text reached each length. `record` is called once the text is on screen
 * (so a render that never commits records nothing), and `read` gives the entries a render uses:
 * the first is settled (shown for a full fade), and text past the last recorded length counts as
 * arriving now. Text up to `initialLength` counts as settled.
 */
export const createFadeTracker = (initialLength: number) => {
  let entries: FadeEntry[] = [{ length: initialLength, time: -Infinity }];

  /** Drops the entries before the newest one that has finished its fade. */
  const prune = (now: number) => {
    for (let index = entries.length - 1; index > 0; index -= 1) {
      if (entries[index].time <= now - STREAM_FADE_MS) {
        entries = entries.slice(index);
        return;
      }
    }
  };

  return {
    record(length: number, now: number) {
      const last = entries[entries.length - 1];
      // Replaced, not extended: start over, with nothing fading.
      if (length < last.length) entries = [{ length, time: -Infinity }];
      else if (length > last.length) entries.push({ length, time: now });
      prune(now);
    },
    read(length: number, now: number): FadeEntry[] {
      prune(now);
      const last = entries[entries.length - 1];
      if (length < last.length) return [{ length, time: -Infinity }];
      return length > last.length ? [...entries, { length, time: now }] : entries;
    },
  };
};

/** When the word at `offset` starts to fade, in ms from `now`. */
const getFadeStart = (entries: FadeEntry[], offset: number, now: number) => {
  for (let index = 1; index < entries.length; index += 1) {
    const start = entries[index - 1].length;
    const end = entries[index].length;
    if (offset < end) {
      const size = end - start;
      // Longer than the gap before it, and a fast reply's words would appear out of order.
      const gap = entries[index].time - entries[index - 1].time;
      const spread = Math.min(size * 4, gap, STREAM_FADE_SPREAD_MS);
      return Math.round(entries[index].time - now + ((offset - start) / size) * spread);
    }
  }
  return 0;
};

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** Code (inline, fenced, and math, which remark-math writes as code) is never split. */
const SKIP_TAGS = new Set(['code', 'pre', 'svg', 'math']);
// Scripts written without spaces are split into runs of up to 4 characters, each with the marks
// that follow it (Thai vowels and tones, variation selectors), so a mark never leaves its letter.
// Each piece only grows at its end as text arrives, so a span never changes how it starts.
const UNSPACED = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}';
const WORD = new RegExp(
  `(?:(?!\\p{M})[${UNSPACED}]\\p{M}*){1,4}\\s*|(?:(?![${UNSPACED}])\\S)+\\s*|\\s+`,
  'gu'
);

/** Rehype plugin: wraps each word of the blocks still fading in a span. */
export const rehypeStreamFade =
  ({ entries, now }: { entries: FadeEntry[]; now: number }) =>
  (tree: HastNode) => {
    if (!entries.length) return;
    const from = entries[0].length;
    const split = (node: HastNode) => {
      if (!node.children || SKIP_TAGS.has(node.tagName ?? '')) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== 'text') {
          split(child);
          return [child];
        }
        // Whitespace between blocks (inside a list or a table row) stays as it is: a span there
        // would be invalid markup.
        if (!child.value?.trim()) return [child];
        const { value } = child;
        const end = child.position?.end.offset;
        return Array.from(value.matchAll(WORD), (match): HastNode => {
          // Measured back from the node's end, which is exact where text is arriving; earlier in
          // a node, escapes and a quote's or a list's markers make it close rather than exact,
          // which only decides whether and when a settled word would fade. Text the parser made
          // up has no offset and never fades.
          const offset = end === undefined ? -1 : end - (value.length - match.index);
          return {
            type: 'element',
            tagName: 'span',
            properties:
              offset >= from
                ? {
                    className: [STREAM_FADE_CLASS],
                    dataStart: getFadeStart(entries, offset, now),
                  }
                : {},
            children: [{ type: 'text', value: match[0] }],
          };
        });
      });
    };
    // Blocks that ended before the settled offset have nothing fading and stay plain.
    for (const block of tree.children ?? []) {
      const blockEnd = block.position?.end.offset;
      if (block.type === 'element' && blockEnd !== undefined && blockEnd > from) split(block);
    }
  };

/** Plain text split into what has settled and the words still fading, for text without markdown. */
export const splitFadingText = (text: string, entries: FadeEntry[], now: number) => {
  const from = entries[0].length;
  if (from >= text.length) return { settled: text, words: [] };
  // Back to the start of a word cut by an update, so it settles as a whole.
  let begin = from;
  while (begin > 0 && !/\s/.test(text[begin - 1])) begin -= 1;

  const words = Array.from(text.slice(begin).matchAll(WORD), (match) => ({
    word: match[0],
    offset: begin + match.index,
  }));
  const first = words.findIndex(({ offset }) => offset >= from);
  if (first === -1) return { settled: text, words: [] };
  return {
    settled: text.slice(0, words[first].offset),
    words: words
      .slice(first)
      .map((word) => ({ ...word, start: getFadeStart(entries, word.offset, now) })),
  };
};
