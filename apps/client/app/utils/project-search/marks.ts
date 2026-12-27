/*
 * A model cites a passage by writing its mark, as in [S1]. The marks this reply was given come out
 * of the text as it streams, so what is saved, copied, read aloud and sent again never has one, and
 * become positions in it. Any other stays: "S3" is also a service, a season and a car.
 */
const PAGE = String.raw`(?:,? ?(?:pages?|pp?\.) ?\d{1,5}(?: ?- ?\d{1,5})?)?`;
/** What is in the brackets: S1, or S1, S2, or S1, page 3. */
const MARKS = new RegExp(`^S\\d{1,3}${PAGE}(?:[ ,;]{1,3}S\\d{1,3}${PAGE})*$`);
const MAX_MARKS_CHARS = 80;
const OPENING = /^( {0,8})(\*{1,3}|_{1,3}|\(|)([[\u3010])/;
/** What may still become that with the next part of the text. */
const START_OF_OPENING = /^ {0,8}(?:\*{1,3}|_{1,3}|\()?$/;
/** Up to here a line has only what makes it a list, a heading, a quote or a table's cell. */
const LINE_START = /^[\s>]*(?:(?:[-*+]|#{1,6}|\d+[.)])[ \t]*)?$/;
/** Longer than this, a line is text. */
const MAX_LINE_CHARS = 400;

const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})([^\n]*)$/;

/** Text of the project, so nothing in it can be taken for a mark. As long as before. */
export const withoutMarks = (text: string) =>
  text.replace(/[[\u3010](?=[\s\p{Cf}]*[Ss][\s\p{Cf}]*\d)/gu, '(');

export interface CleanText {
  text: string;
  /** Where in all the text so far each mark was. */
  marks: { mark: string; at: number }[];
}

interface FoundMarks {
  spaces: number;
  length: number;
  marks: string[];
}

/**
 * The marks that a text opens with, and what belongs to them alone: spaces before, and bold or
 * brackets around. "more" when only the text after this can tell.
 */
const readMarks = (
  text: string,
  isEnd: boolean,
  isLineStart: boolean
): FoundMarks | 'more' | undefined => {
  const [opening, spaces, around, bracket] = OPENING.exec(text) ?? [];
  if (opening === undefined) return !isEnd && START_OF_OPENING.test(text) ? 'more' : undefined;
  const inside = text.slice(opening.length, opening.length + MAX_MARKS_CHARS);
  const length = inside.indexOf(bracket === '[' ? ']' : '\u3011');
  if (length === -1) {
    const isOpen = inside.length < MAX_MARKS_CHARS && /^(?:S[\w .,;-]*)?$/.test(inside);
    return !isEnd && isOpen ? 'more' : undefined;
  }
  const written = inside.slice(0, length);
  if (!MARKS.test(written)) return undefined;

  const closing = around === '(' ? ')' : around;
  let end = opening.length + length + 1;
  const after = text.slice(end, end + closing.length + 1);
  if (!isEnd && after.length <= closing.length && closing.startsWith(after)) return 'more';
  if (!after.startsWith(closing)) return undefined;
  end += closing.length;
  // A link's text, or the name of one that is given further on.
  if (text[end] === '(' || (isLineStart && text[end] === ':')) return undefined;
  return { spaces: spaces.length, length: end, marks: written.match(/S\d{1,3}/g) ?? [] };
};

/** Code is left as it is, marks too: they can be part of it. */
export const createMarkReader = (isGiven: (mark: string) => boolean) => {
  /** Read, but not yet known to be text. */
  let held = '';
  /** The start of the line, and the last of it that isn't a space. */
  let line = '';
  let lastInLine = '';
  let sent = 0;
  let read = 0;
  let fence: string | undefined;
  /** How many backticks opened the code that the text is in. */
  let ticks = 0;
  /** What was taken out: from where in the text as it was written, and how much. */
  const cuts: { at: number; length: number }[] = [];

  const isInCode = () => Boolean(fence) || ticks > 0;

  const endLine = () => {
    const [, opened, rest] = FENCE.exec(line) ?? [];
    if (fence) {
      if (opened?.startsWith(fence) && !rest.trim()) fence = undefined;
    } else if (opened && !(opened[0] === '`' && rest.includes('`'))) {
      fence = opened;
      ticks = 0;
    }
    // Backticks that a paragraph leaves open are only backticks.
    if (!line.trim()) ticks = 0;
    line = '';
    lastInLine = '';
  };

  const isLineStart = () =>
    lastInLine === '|' || (line.length < MAX_LINE_CHARS && LINE_START.test(line));

  const take = (isEnd: boolean): CleanText => {
    const marks: CleanText['marks'] = [];
    let text = '';
    const keep = (length: number) => {
      const kept = held.slice(0, length);
      held = held.slice(length);
      text += kept;
      read += length;
      return kept;
    };
    const keepInLine = (length: number) => {
      const kept = keep(length);
      if (line.length < MAX_LINE_CHARS) line += kept;
      lastInLine = kept.trimEnd().at(-1) ?? lastInLine;
    };
    while (held) {
      if (held[0] === '\n') {
        endLine();
        keep(1);
      } else if (held[0] === '`') {
        const run = /^`+/.exec(held)![0];
        // More of them may follow, but not without end.
        if (run.length === held.length && run.length < 100 && !isEnd) break;
        if (!fence && !(run.length > 2 && isLineStart())) {
          if (!ticks) ticks = run.length;
          else if (ticks === run.length) ticks = 0;
        }
        keepInLine(run.length);
      } else if (!isInCode() && /^[[\u3010 *_(]/.test(held)) {
        const [run] = /^ +|^\*+|^_+|^./.exec(held)!;
        // Marks have no more than this before them, and the end of a long run may be before one.
        if (run[0] === ' ' && run.length > 8) {
          keepInLine(run.length - 8);
          continue;
        }
        const found = readMarks(held, isEnd, isLineStart());
        if (found === 'more') break;
        if (!found?.marks.some(isGiven)) {
          keepInLine(run.length);
          continue;
        }
        // The spaces before it go too, as in "30 days [S1].", but not those that Markdown needs.
        const spaces = isLineStart() ? found.spaces : 0;
        if (spaces) keepInLine(spaces);
        const length = found.length - spaces;
        for (const mark of found.marks) {
          if (isGiven(mark)) marks.push({ mark, at: sent + text.length });
        }
        cuts.push({ at: read, length });
        held = held.slice(length);
        read += length;
      } else {
        keepInLine(/^[^\n`[\u3010 *_(]+|^./s.exec(held)![0].length);
      }
    }
    sent += text.length;
    return { text, marks };
  };

  return {
    push: (text: string) => {
      held += text;
      return take(false);
    },
    /** Gives what was still held back. */
    end: () => take(true),
    /** Where a place in the text as it was written is in the text without its marks. */
    toClean: (place: number) =>
      cuts.reduce(
        (clean, { at, length }) => clean - Math.min(length, Math.max(0, place - at)),
        place
      ),
  };
};
