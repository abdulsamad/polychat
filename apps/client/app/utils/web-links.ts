/**
 * A web link written in a message: http or https and a dotted host. Chat reads these when the
 * model's provider can fetch pages, and shows the same ones as links in the user's message.
 */
const webLinkSource = String.raw`\bhttps?:\/\/[^\s<>"']+\.[^\s<>"']+`;
const wholeWebLink = new RegExp(`^${webLinkSource}$`, 'i');

export const hasWebLink = (text: string) => new RegExp(webLinkSource, 'i').test(text);

/** Closing brackets kept only when the link opened them, as in a Wikipedia URL. */
const brackets: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };
const count = (text: string, char: string) => text.split(char).length - 1;

/** `URL.canParse` is missing before Safari 17, so this parses instead. */
const parses = (link: string) => {
  try {
    new URL(link);
    return true;
  } catch {
    return false;
  }
};

/**
 * Drops what usually belongs to the sentence around a link rather than to it: a final period,
 * comma or other punctuation, and a closing bracket the link never opened.
 */
const trimLinkEnd = (link: string) => {
  // Closing brackets without an opening one, counted once: a long row of them would take seconds.
  const extra: Record<string, number> = {};
  let end = link.length;
  for (; end > 0; end -= 1) {
    const last = link[end - 1];
    const opening = brackets[last];
    if (opening) {
      extra[last] ??= count(link, last) - count(link, opening);
      if (extra[last] <= 0) break;
      extra[last] -= 1;
    } else if (!/[.,;:!?]/.test(last)) break;
  }
  return link.slice(0, end);
};

export interface TextPart {
  text: string;
  /** Set on a web link; its text is the link itself. */
  href?: string;
}

/** Splits text into plain runs and web links, in order. Joined, the parts give back the text. */
export const splitWebLinks = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  let plainFrom = 0;
  for (const match of text.matchAll(new RegExp(webLinkSource, 'gi'))) {
    const link = trimLinkEnd(match[0]);
    if (!wholeWebLink.test(link) || !parses(link)) continue;
    if (match.index > plainFrom) parts.push({ text: text.slice(plainFrom, match.index) });
    parts.push({ text: link, href: link });
    plainFrom = match.index + link.length;
  }
  if (plainFrom < text.length) parts.push({ text: text.slice(plainFrom) });
  return parts;
};
