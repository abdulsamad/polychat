import { getFenceFilename } from '@/utils/code-filename';
import { splitWebLinks } from '@/utils/web-links';

export type TextMark = 'bold' | 'italic' | 'strike' | 'code';

/** A stretch of a message that looks the same throughout. */
export interface FormattedPart {
  text: string;
  marks: TextMark[];
  /** Set on a web link; its text is the link itself. */
  href?: string;
}

export type FormattedBlock =
  | { type: 'text'; parts: FormattedPart[] }
  | { type: 'code'; code: string; language: string; filename?: string };

interface Change {
  at: number;
  /** Where the characters that make the mark end. They aren't shown. */
  to: number;
  mark: TextMark;
  isStart: boolean;
}

/** Stars or tildes that may still begin a mark. */
interface Opener {
  char: string;
  from: number;
  /** Moves back as the inner ones find their other half. */
  to: number;
  quotes: number;
}

/** Scripts written without spaces, or with endings right at a word, so marks sit between letters. */
const spaceless =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const isWord = (char: string) => /[\p{L}\p{N}_]/u.test(char) && !spaceless.test(char);

// Narrower than Markdown, so that sums, file patterns and code keep their stars.
const canStart = (before: string, after: string) =>
  (!before || /[\s([{<"'`*~,;:!?-]/.test(before) || (before > '\x7f' && !isWord(before))) &&
  /[^\s.,/)]/.test(after);
const canEnd = (before: string, after: string) =>
  /[^\s\\]/.test(before) && (!after || !(isWord(after) || /[\\/]/.test(after)));

/** Where the code that starts at each run of backticks ends: the next run as long, on its line. */
const pairTicks = (text: string) => {
  const runs: { at: number; length: number; line: number }[] = [];
  let line = 0;
  for (const { 0: match, index } of text.matchAll(/\n|`+/g)) {
    if (match === '\n') line += 1;
    else runs.push({ at: index, length: match.length, line });
  }
  const ends = new Map<number, number>();
  const next = new Map<number, (typeof runs)[number]>();
  for (const run of runs.reverse()) {
    const other = next.get(run.length);
    if (other?.line === run.line) ends.set(run.at, other.at);
    next.set(run.length, run);
  }
  return ends;
};

const findMarks = (text: string) => {
  const changes: Change[] = [];
  const tickEnds = pairTicks(text);
  // A star inside an address belongs to it, except where a mark around the address ends.
  const links: { from: number; to: number }[] = [];
  let linkAt = 0;
  for (const { text: part, href } of splitWebLinks(text)) {
    if (href) links.push({ from: linkAt, to: linkAt + part.length });
    linkAt += part.length;
  }

  // A command's stars are file patterns, as in: find . -name *test*
  const commands: { from: number; to: number }[] = [];
  let lineAt = 0;
  for (const line of text.split('\n')) {
    if (/\s--?[a-z]/i.test(line)) commands.push({ from: lineAt, to: lineAt + line.length });
    lineAt += line.length + 1;
  }

  let openers: Opener[] = [];
  // How far down the openers were searched in vain, so each is looked at once.
  let searched = new Map<string, number>();
  let quotes = 0;
  let countedTo = 0;
  const token = /`+|\*+|~+|\n[ \t]*(?=\n)/g;

  for (let match = token.exec(text); match; match = token.exec(text)) {
    const run = match[0];
    const at = match.index;
    const end = at + run.length;
    for (; countedTo < at; countedTo += 1) if (text[countedTo] === '"') quotes += 1;

    if (run[0] === '\n') {
      openers = [];
      searched = new Map();
      continue;
    }
    const before = text[at - 1] ?? '';
    const after = text[end] ?? '';

    if (run[0] === '`') {
      const close = tickEnds.get(at);
      if (close === undefined || before === '\\') continue;
      const code = text.slice(end, close);
      // Markdown's own rule: one space on each side only keeps ticks in the code apart.
      const pad = /^ .*\S.* $/.test(code) ? 1 : 0;
      changes.push({ at, to: end + pad, mark: 'code', isStart: true });
      changes.push({ at: close - pad, to: close + run.length, mark: 'code', isStart: false });
      token.lastIndex = close + run.length;
      countedTo = token.lastIndex;
      continue;
    }

    if (run[0] === '~' ? run.length !== 2 : run.length > 3) continue;
    while (commands.length && commands[0].to < end) commands.shift();
    if (run === '*' && commands.length && commands[0].from <= at) continue;
    while (links.length && links[0].to < end) links.shift();
    const isInLink = links.length > 0 && links[0].from <= at;
    if (isInLink && links[0].to !== end) continue;

    let from = at;
    while (from < end && canEnd(before, after)) {
      const left = end - from;
      const key = `${run[0]}${left}`;
      let index = openers.length - 1;
      const stop = searched.get(key) ?? 0;
      const fits = ({ char, from: start, to }: Opener) =>
        char === run[0] && (to - start === left || to - start === 3 || left === 3);
      while (index >= stop && !fits(openers[index])) index -= 1;
      if (index < stop) {
        searched.set(key, openers.length);
        break;
      }
      const opener = openers[index];
      // Half a quote inside is code, as in print(*rows, sep="*").
      if ((quotes - opener.quotes) % 2) break;
      const used = Math.min(2, left, opener.to - opener.from);
      const mark = run[0] === '~' ? 'strike' : used === 2 ? 'bold' : 'italic';
      changes.push({ at: opener.to - used, to: opener.to, mark, isStart: true });
      changes.push({ at: from, to: from + used, mark, isStart: false });
      opener.to -= used;
      from += used;
      openers.length = opener.to > opener.from ? index + 1 : index;
      for (const [name, height] of searched) if (height > index) searched.set(name, index);
    }
    if (from < end && !isInLink && canStart(before, after))
      openers.push({ char: run[0], from, to: end, quotes });
  }
  return changes.sort((a, b) => a.at - b.at);
};

const markOrder: TextMark[] = ['bold', 'italic', 'strike', 'code'];

const formatText = (text: string): FormattedPart[] => {
  const parts: FormattedPart[] = [];
  const open = new Map<TextMark, number>();
  let shownTo = 0;
  const show = (to: number) => {
    if (to <= shownTo) return;
    const marks = markOrder.filter((mark) => open.get(mark));
    const piece = text.slice(shownTo, to);
    if (marks.includes('code')) parts.push({ text: piece, marks });
    else for (const part of splitWebLinks(piece)) parts.push({ ...part, marks });
  };
  for (const { at, to, mark, isStart } of findMarks(text)) {
    show(at);
    open.set(mark, (open.get(mark) ?? 0) + (isStart ? 1 : -1));
    shownTo = to;
  }
  show(text.length);
  return parts;
};

/**
 * A person's message as their bubble shows it: the bold, italic, strikethrough and code that the
 * composer sends (`composer-markdown.ts`), and everything else as it was typed. Lists, headings,
 * underscores and marks without their other half stay text. Never throws, whatever it is given.
 */
export const formatUserText = (message: string): FormattedBlock[] => {
  const blocks: FormattedBlock[] = [];
  const lines = message.split('\n');
  let textFrom = 0;
  const pushText = (to: number, isLast: boolean) => {
    let text = lines.slice(textFrom, to).join('\n');
    // A code block has its own space around it.
    if (blocks.length) text = text.replace(/^(?:[ \t]*\n)+/, '');
    if (!isLast) text = text.trimEnd();
    if (text.trim() || (isLast && !blocks.length)) {
      blocks.push({ type: 'text', parts: formatText(text) });
    }
  };

  // Shortest fence of each kind known to have no end, so long text is searched only once.
  const endless: Record<string, number> = {};
  for (let line = 0; line < lines.length; line += 1) {
    const [, fence, info] = /^ {0,3}(`{3,}|~{3,})([^`]*)$/.exec(lines[line]) ?? [];
    if (!fence || fence.length >= (endless[fence[0]] ?? Infinity)) continue;
    const closing = new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}\\s*$`);
    let end = line + 1;
    while (end < lines.length && !closing.test(lines[end])) end += 1;
    if (end === lines.length) {
      endless[fence[0]] = fence.length;
      continue;
    }
    pushText(line, false);
    const [, language, meta] = /^\s*(\S*)(.*)$/.exec(info) ?? [];
    blocks.push({
      type: 'code',
      code: lines.slice(line + 1, end).join('\n'),
      language: language || 'text',
      filename: getFenceFilename(meta),
    });
    textFrom = end + 1;
    line = end;
  }
  pushText(lines.length, true);
  return blocks;
};
