import type { ChatCitation, ProjectSource } from 'utils';

/**
 * Citation markers travel through the markdown as private-use characters around the source's
 * number. They never appear in a reply, so the parser treats them as plain text, and
 * `remarkCitations` turns them into marker elements wherever they end up.
 */
const MARK_OPEN = '\uE000';
const MARK_CLOSE = '\uE001';
const markPattern = /\uE000(\d+)\uE001/g;
const strayMarks = /\uE000\d*\uE001?|\uE001/g;

const markFor = (number: number) => `${MARK_OPEN}${number}${MARK_CLOSE}`;

/** A provider's own citation written into the text as a link, like ([react.dev](https://...)). */
const inlineCitationLink = /^\s*\(?\s*\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?\s*\)\s*\)?\s*$/;

/** Two addresses for the same page, ignoring the query (OpenAI adds utm_source) and hash. */
const isSamePage = (a: string, b: string) => {
  try {
    const first = new URL(a);
    const second = new URL(b);
    const path = (url: URL) => url.pathname.replace(/\/+$/, '');
    return (
      first.hostname.replace(/^www\./, '') === second.hostname.replace(/^www\./, '') &&
      path(first) === path(second)
    );
  } catch {
    return a === b;
  }
};

interface MarkEdit {
  start: number;
  end: number;
  numbers: Set<number>;
}

/**
 * The reply with a mark where each citation ends, numbered by its source. A citation whose text is
 * the provider's own inline link to that page is replaced by the mark, so the reply shows one
 * citation, not two. A citation that does not fit the text, or whose source is not shown, is left
 * out.
 */
export const placeCitationMarks = (
  content: string,
  citations: ChatCitation[],
  numberOf: ReadonlyMap<string, number>,
  /** Where the model itself put a mark, for a source of the project. */
  placed: readonly { at: number; number: number }[] = []
) => {
  const edits = new Map<string, MarkEdit>();
  for (const { url, start, end } of citations) {
    const number = numberOf.get(url);
    if (!number || !(start >= 0 && end > start && end <= content.length)) continue;

    let editStart: number;
    let editEnd: number;
    const link = inlineCitationLink.exec(content.slice(start, end));
    if (link && isSamePage(link[1], url)) {
      // Take the space before it too, so "text ([site](url))." reads "text 1.".
      editStart = start;
      while (editStart > 0 && content[editStart - 1] === ' ') editStart -= 1;
      editEnd = end;
    } else {
      // After the cited text, before any space or line break that ends it.
      editStart = end;
      while (editStart > start && /\s/.test(content[editStart - 1])) editStart -= 1;
      editEnd = editStart;
    }

    const key = `${editStart}:${editEnd}`;
    const edit = edits.get(key) ?? { start: editStart, end: editEnd, numbers: new Set() };
    edit.numbers.add(number);
    edits.set(key, edit);
  }
  for (const { at, number } of placed) {
    if (!(at >= 0 && at <= content.length)) continue;
    const edit = edits.get(`${at}:${at}`) ?? { start: at, end: at, numbers: new Set() };
    edit.numbers.add(number);
    edits.set(`${at}:${at}`, edit);
  }
  if (!edits.size) return content;

  // From the end, so earlier positions stay valid. A replacement that overlaps one already made
  // becomes a mark at its start instead.
  let result = content;
  let floor = content.length;
  const ordered = [...edits.values()].sort((a, b) => b.start - a.start || b.end - a.end);
  for (const edit of ordered) {
    const marks = [...edit.numbers]
      .sort((a, b) => a - b)
      .map(markFor)
      .join('');
    const end = edit.end > floor ? edit.start : edit.end;
    // Right after them, a mark would keep the asterisks that end bold text from ending it.
    const gap = /[^\s*_~][*_~]+$/.test(content.slice(Math.max(0, edit.start - 8), edit.start));
    result = result.slice(0, edit.start) + (gap ? ' ' : '') + marks + result.slice(end);
    floor = Math.min(floor, edit.start);
  }
  return result;
};

interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  children?: MarkdownNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
    /** What the node renders as, which remark-math fills in with the formula's text. */
    hChildren?: MarkdownNode[];
  };
  position?: { start: Point; end: Point };
}

interface Point {
  line: number;
  column: number;
  offset?: number;
}

/**
 * A piece of a text node, from `start` to `end` in its value, with its own source offsets (the
 * streaming fade reads them). Line and column stay the node's, which nothing reads.
 */
const textPiece = (node: MarkdownNode, value: string, start: number, end: number): MarkdownNode => {
  const at = (index: number): Point | undefined => {
    const point = node.position?.start;
    if (point?.offset === undefined) return undefined;
    return { ...point, offset: point.offset + index };
  };
  const from = at(start);
  const to = at(end);
  return { ...node, value, position: from && to ? { start: from, end: to } : undefined };
};

const stripMarks = (value: string) => value.replace(strayMarks, '');

/** Every mark in a node's text, removed from it. */
const takeMarks = (node: MarkdownNode, numbers: number[]) => {
  if (typeof node.value === 'string') {
    for (const [, number] of node.value.matchAll(markPattern)) numbers.push(Number(number));
    node.value = stripMarks(node.value);
  }
  for (const field of ['url', 'title', 'alt'] as const) {
    const value = node[field];
    if (typeof value === 'string') node[field] = stripMarks(value);
  }
  node.children?.forEach((child) => takeMarks(child, numbers));
  node.data?.hChildren?.forEach((child) => takeMarks(child, []));
  return numbers;
};

/** What a marker needs to show and open its source. */
export type CitationTarget =
  | { href: string; label: string; host?: string }
  // Never a link: its title and what it opens come from a file or a chat.
  | { source: ProjectSource };

const isLink = (node: MarkdownNode) => node.type === 'link' || node.type === 'linkReference';

/** Text that is shown as written, where a marker cannot go. */
const isLiteral = (node: MarkdownNode) =>
  ['code', 'inlineCode', 'math', 'inlineMath', 'html'].includes(node.type);

/**
 * Turns the marks into marker elements. Markers render as links, so a mark inside a link moves to
 * just after it, and one inside code, math or HTML is dropped (it would show as stray text).
 */
export const remarkCitations =
  ({ targets }: { targets: ReadonlyMap<number, CitationTarget> }) =>
  (tree: MarkdownNode) => {
    const marker = (number: number): MarkdownNode[] => {
      const target = targets.get(number);
      if (!target) return [];
      return [
        {
          type: 'citationMarker',
          data:
            'source' in target
              ? {
                  hName: 'button',
                  hProperties: { dataCitation: number, dataSource: target.source },
                }
              : {
                  hName: 'a',
                  hProperties: {
                    href: target.href,
                    dataCitation: number,
                    dataLabel: target.label,
                    ...(target.host && { dataHost: target.host }),
                  },
                },
          children: [{ type: 'text', value: String(number) }],
        },
      ];
    };

    const transform = (parent: MarkdownNode) => {
      if (!parent.children) return;
      const children: MarkdownNode[] = [];
      for (const child of parent.children) {
        if (child.type === 'text' && child.value) {
          let last = 0;
          for (const match of child.value.matchAll(markPattern)) {
            const text = stripMarks(child.value.slice(last, match.index));
            if (text) children.push(textPiece(child, text, last, match.index));
            children.push(...marker(Number(match[1])));
            last = match.index + match[0].length;
          }
          const rest = stripMarks(child.value.slice(last));
          if (rest) children.push(textPiece(child, rest, last, child.value.length));
        } else if (isLink(child)) {
          children.push(child, ...takeMarks(child, []).flatMap(marker));
        } else if (isLiteral(child)) {
          takeMarks(child, []);
          children.push(child);
        } else {
          for (const field of ['url', 'title', 'alt'] as const) {
            const value = child[field];
            if (typeof value === 'string') child[field] = stripMarks(value);
          }
          transform(child);
          children.push(child);
        }
      }
      parent.children = children;
    };

    transform(tree);
  };
