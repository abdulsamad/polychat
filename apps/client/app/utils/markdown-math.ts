/**
 * Models write math with several delimiters, and remark-math (run with single dollars off) reads
 * only `$$`. This rewrites, outside code:
 * - `\[ ... \]` into `$$` math, a display block when the delimiters stand on their own lines;
 * - a line that is only `$$ ... $$` into a display block, which remark-math would read as inline;
 * - `\( ... \)` into inline `$$...$$`;
 * - `$...$` into inline `$$...$$`, but only under Pandoc's rule: the opening `$` is followed by a
 *   non-space, the closing `$` follows a non-space and is not followed by a digit. So prices such as
 *   "$5 and $10" or "$5-$10" stay text.
 */
export const normalizeMath = (markdown: string) => {
  if (!/[$\\]/.test(markdown)) return markdown;

  return splitFencedCode(markdown)
    .map(({ text, isCode }) => (isCode ? text : normalizeProse(text)))
    .join('');
};

/** Splits off fenced code blocks, including one still open at the end while it streams in. */
const splitFencedCode = (markdown: string) => {
  const parts: { text: string; isCode: boolean }[] = [];
  let fence: string | undefined;
  let current = '';

  const flush = (isCode: boolean) => {
    if (current) parts.push({ text: current, isCode });
    current = '';
  };

  for (const line of markdown.split(/(?<=\n)/)) {
    if (!fence) {
      const opening = /^[ \t]*(?:>[ \t]?)*(`{3,}|~{3,})/.exec(line)?.[1];
      if (opening) {
        flush(false);
        fence = opening;
      }
      current += line;
      continue;
    }

    current += line;
    const closing = /^[ \t]*(?:>[ \t]?)*(`{3,}|~{3,})[ \t]*\r?\n?$/.exec(line)?.[1];
    if (closing && closing[0] === fence[0] && closing.length >= fence.length) {
      flush(true);
      fence = undefined;
    }
  }

  flush(Boolean(fence));
  return parts;
};

// A code span never crosses a blank line, so a stray backtick cannot hide later paragraphs.
const inlineCode = /(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\1(?!`)/g;
const placeholder = (index: number) => `\u0000${index}\u0000`;

const normalizeProse = (text: string) => {
  // Keep inline code spans as they are.
  const spans: string[] = [];
  const masked = text.replace(inlineCode, (span) => placeholder(spans.push(span) - 1));

  const converted = masked
    // $$ x $$ alone on its line becomes a display block too. The formula may not hold $$ itself, so
    // "$$a$$ and $$b$$" stays two inline formulas.
    .replace(
      /^([ \t]*)\$\$[ \t]*((?:(?!\$\$)[^\n])*?\S)[ \t]*\$\$[ \t]*$/gm,
      '$1$$$$\n$1$2\n$1$$$$'
    )
    // \[ x \] alone on its line becomes a display block, keeping the line's indent.
    .replace(/^([ \t]*)\\\[[ \t]*(\S[^\n]*?)[ \t]*\\\][ \t]*$/gm, '$1$$$$\n$1$2\n$1$$$$')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, math: string) => `$$${math}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, math: string) => `$$${math.trim()}$$`)
    .replace(
      /(?<![\\$])\$(?![\s$])([^$\n]*?[^\s\\$])\$(?![$\d])/g,
      (_, math: string) => `$$${math}$$`
    );

  return converted.replace(/\u0000(\d+)\u0000/g, (_, index: string) => spans[Number(index)]);
};
