import type { FoundText } from '@/utils/message-link';
import {
  findTerms,
  locateInLinks,
  locateSnippet,
  toSearchTerms,
  type SearchSnippet,
} from '@/utils/thread-search';

export interface Landing {
  message: HTMLElement;
  /** What to bring into view: the words, or what holds them when they don't show. */
  place: Range | HTMLElement;
  /** Empty when they aren't known or don't show. */
  words: Range[];
  /** What to mark when there are no words to. */
  block: HTMLElement;
}

const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, figcaption, figure, .katex';
/** Labels of ours among the message's own text. */
const LABELS = 'button, .sr-only, [role="status"]';

/** Asks code that is cut short to open, sent from inside it. It says that it did by canceling this. */
export const UNCOVER_EVENT = 'message:uncover';

/** The text of a message as rendered, and ranges into it. */
const readText = (root: HTMLElement) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) =>
      node instanceof Element
        ? node.matches(LABELS)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: { node: Text; start: number }[] = [];
  let text = '';
  let block: Element | null | undefined;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const nodeBlock = node.parentElement?.closest(BLOCKS);
    // Or the last word of a paragraph and the first of the next would read as one.
    if (nodeBlock !== block && text) text += '\n';
    block = nodeBlock;
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  const toRange = ([start, end]: [number, number]) => {
    const range = document.createRange();
    const first = nodes.findLast((item) => item.start <= start)!;
    const last = nodes.findLast((item) => item.start < end)!;
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, Math.min(end - last.start, last.node.length));
    return range;
  };
  return { text, toRange };
};

/** Where a snippet is in a text shown whole, such as a file's. */
export const findInText = (root: HTMLElement, snippet: SearchSnippet): Landing | null => {
  const { text, toRange } = readText(root);
  const match = locateSnippet(text, snippet);
  if (!match) return null;
  const place = toRange(match);
  const block = place.startContainer.parentElement?.closest<HTMLElement>(BLOCKS) ?? root;
  return { message: root, place, words: [place], block };
};

/** What cuts the words off: a long code block, a wide table, or the box around a formula's source. */
const findCover = (range: Range, message: HTMLElement) => {
  const words = range.getBoundingClientRect();
  // Not drawn at all, so it says nothing about where it is.
  const parent = range.startContainer.parentElement;
  if (parent && !words.height) return { element: parent, hidesPlace: true };
  for (let element = parent; element && element !== message; element = element.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(element);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const box = element.getBoundingClientRect();
    const hidesPlace = words.bottom > box.bottom + 1;
    if (hidesPlace || words.left >= box.right || words.right <= box.left) {
      return { element, hidesPlace };
    }
  }
  return null;
};

const readUrl = ({ href }: HTMLAnchorElement) => {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
};

/** The link whose address has the match, which doesn't show anywhere. */
const findLink = (body: HTMLElement, { snippet }: FoundText) => {
  const links = [...body.querySelectorAll<HTMLAnchorElement>('a[href]')];
  const index = locateInLinks(
    links.map((link) => ({ text: link.textContent, url: readUrl(link) })),
    snippet
  );
  if (index === -1) return null;
  const range = document.createRange();
  range.selectNodeContents(links[index]);
  return range;
};

/** Opens cut code the words are in. Says whether it did, which may have drawn the message anew. */
const openCutCode = (range: Range, message: HTMLElement) => {
  const cover = findCover(range, message);
  if (!cover?.hidesPlace) return false;
  const event = new Event(UNCOVER_EVENT, { bubbles: true, cancelable: true });
  return !cover.element.dispatchEvent(event);
};

/** Scrolls wide tables and code sideways to where the words are. */
const scrollSideways = (range: Range, message: HTMLElement) => {
  for (
    let element = range.startContainer.parentElement;
    element && element !== message;
    element = element.parentElement
  ) {
    if (element.scrollWidth <= element.clientWidth) continue;
    if (!/auto|scroll/.test(getComputedStyle(element).overflowX)) continue;
    const words = range.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (!words.height || (words.left >= box.left && words.right <= box.right)) continue;
    element.scrollLeft += words.left - box.left - Math.max(0, (box.width - words.width) / 2);
  }
};

/** Where in the thread a link to a message leads, or null when the message isn't there. */
export const findLanding = (
  content: HTMLElement,
  messageId: string,
  found?: FoundText,
  uncovers = false
): Landing | null => {
  const message = content.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`
  );
  if (!message) return null;
  const start: Landing = { message, place: message, words: [], block: message };
  const body = message.querySelector<HTMLElement>('.message');
  if (!found || !body) return start;

  const { text, toRange } = readText(body);
  const match = locateSnippet(text, found.snippet);
  const place = match ? toRange(match) : findLink(body, found);
  if (!place) return start;

  if (uncovers) {
    if (openCutCode(place, message)) return findLanding(content, messageId, found, true);
    scrollSideways(place, message);
  }
  const cover = findCover(place, message);
  if (cover) {
    const block = cover.element.closest<HTMLElement>(BLOCKS) ?? cover.element;
    return { message, place: cover.hidesPlace ? block : place, words: [], block };
  }
  const block = place.startContainer.parentElement?.closest<HTMLElement>(BLOCKS) ?? message;
  if (!match) return { message, place, words: [], block };
  // The query's other words too, as far as the snippet reaches.
  const from = Math.max(0, match[0] - found.snippet.before.length);
  const words = findTerms(
    text.slice(from, match[1] + found.snippet.after.length),
    toSearchTerms(found.query)
  ).map(([wordStart, wordEnd]) => toRange([from + wordStart, from + wordEnd]));
  return { message, place, words: words.length ? words : [place], block };
};
