const PART_CHARS = 4_000;

/** Splits a long text at line ends, for the browser to skip the parts off screen. */
export const toTextParts = (text: string) => {
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > PART_CHARS) {
    const lineEnd = text.lastIndexOf('\n', start + PART_CHARS);
    if (lineEnd > start) {
      parts.push(text.slice(start, lineEnd));
      start = lineEnd + 1;
      continue;
    }
    // Never through a character that takes two, such as an emoji.
    const end = start + PART_CHARS - (/[\ud800-\udbff]/.test(text[start + PART_CHARS - 1]) ? 1 : 0);
    parts.push(text.slice(start, end));
    start = end;
  }
  parts.push(text.slice(start));
  // A paragraph without anything in it has no height.
  return parts.map((part) => (/^\n*$/.test(part) ? `${part}\n` : part));
};
