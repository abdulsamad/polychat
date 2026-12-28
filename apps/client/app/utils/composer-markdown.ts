import type { Mark, Node } from '@tiptap/pm/model';

/** From the outside in. Underline has no Markdown, so only its text is sent. */
const markOrder = ['link', 'bold', 'italic', 'strike', 'code'];
const delimiters: Record<string, string> = { bold: '**', italic: '*', strike: '~~' };

interface Run {
  text: string;
  marks: Mark[];
}

const isBlank = ({ text }: Run) => !text.trim();
const has = ({ marks }: Run, mark: Mark) => marks.some((other) => other.eq(mark));

/** A fence or delimiter no run of backticks inside can close. */
const getTicks = (text: string, least: number) => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(({ length }) => length));
  return '`'.repeat(Math.max(least, longest + 1));
};

const toCode = (text: string) => {
  const ticks = getTicks(text, 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
};

/** Whether the link is only its own address, which goes out as it was typed. */
const isAddress = (text: string, href: string) =>
  [href, href.replace(/^(?:https?:\/\/|mailto:)/, '')].some(
    (address) => address === text || address === `${text}/`
  );

const getRuns = (block: Node) => {
  const runs: Run[] = [];
  block.forEach((child) => {
    const text = child.isText ? (child.text ?? '') : child.type.name === 'hardBreak' ? '\n' : '';
    const marks = child.marks
      .filter(({ type }) => markOrder.includes(type.name))
      .sort((a, b) => markOrder.indexOf(a.type.name) - markOrder.indexOf(b.type.name));
    const isCode = marks.some(({ type }) => type.name === 'code');
    // Spaces on their own, to move them out of the marks around them.
    for (const part of isCode ? [text] : text.split(/(\s+)/))
      if (part) runs.push({ text: part, marks });
  });

  const everyMark = [...new Set(runs.flatMap(({ marks }) => marks))];
  for (const mark of everyMark) {
    for (let start = 0; start < runs.length; start += 1) {
      if (!has(runs[start], mark)) continue;
      let end = start;
      while (end + 1 < runs.length && has(runs[end + 1], mark)) end += 1;
      const stretch = runs.slice(start, end + 1);
      const drop = (run: Run) => (run.marks = run.marks.filter((other) => !other.eq(mark)));
      if (mark.type.name === 'link') {
        const text = stretch.map((run) => run.text).join('');
        if (isAddress(text, String(mark.attrs.href ?? ''))) stretch.forEach(drop);
      } else if (mark.type.name !== 'code') {
        // "**word **" isn't bold in Markdown.
        const first = stretch.findIndex((run) => !isBlank(run));
        const last = stretch.findLastIndex((run) => !isBlank(run));
        stretch.forEach(
          (run, index) => (first === -1 || index < first || index > last) && drop(run)
        );
      }
      start = end;
    }
  }
  return runs;
};

const inlineToMarkdown = (block: Node) => {
  let hasMarks = false;
  block.forEach(({ marks }) => (hasMarks ||= marks.length > 0));
  if (!hasMarks) return block.textBetween(0, block.content.size, undefined, '\n');

  let result = '';
  let open: Mark[] = [];
  const closeTo = (depth: number) => {
    for (const { type, attrs } of open.slice(depth).reverse()) {
      result += type.name === 'link' ? `](${attrs.href})` : delimiters[type.name];
    }
    open = open.slice(0, depth);
  };
  for (const { text, marks } of getRuns(block)) {
    const wrapping = marks.filter(({ type }) => type.name !== 'code');
    const shared = wrapping.findIndex((mark, index) => !open[index]?.eq(mark));
    closeTo(shared === -1 ? wrapping.length : shared);
    for (const mark of wrapping.slice(open.length)) {
      result += mark.type.name === 'link' ? '[' : delimiters[mark.type.name];
      open.push(mark);
    }
    result += wrapping.length < marks.length ? toCode(text) : text;
  }
  closeTo(0);
  return result;
};

const isList = ({ type }: Node) => type.name === 'bulletList' || type.name === 'orderedList';

const blockToMarkdown = (block: Node): string => {
  switch (block.type.name) {
    case 'heading':
      return `${'#'.repeat(block.attrs.level)} ${inlineToMarkdown(block)}`;
    case 'codeBlock': {
      const fence = getTicks(block.textContent, 3);
      return `${fence}${block.attrs.language ?? ''}\n${block.textContent}\n${fence}`;
    }
    case 'blockquote':
      return blocksToMarkdown(block)
        .split('\n')
        .map((line) => `> ${line}`.trimEnd())
        .join('\n');
    case 'horizontalRule':
      return '---';
    case 'bulletList':
    case 'orderedList': {
      const items: string[] = [];
      block.forEach((item, _offset, index) => {
        const isNumbered = block.type.name === 'orderedList';
        const marker = isNumbered ? `${(block.attrs.start ?? 1) + index}. ` : '- ';
        const [first, ...rest] = blocksToMarkdown(item).split('\n');
        const indent = ' '.repeat(marker.length);
        items.push([marker + first, ...rest.map((line) => line && indent + line)].join('\n'));
      });
      return items.join('\n');
    }
    default:
      return block.isTextblock ? inlineToMarkdown(block) : blocksToMarkdown(block);
  }
};

/** A line for each block, as the message box shows them. */
const blocksToMarkdown = (parent: Node) => {
  let result = '';
  let previous: Node | undefined;
  parent.forEach((block) => {
    // Right after a list or a quote, a line would be read as more of it.
    const needsGap =
      previous &&
      (isList(previous) || previous.type.name === 'blockquote') &&
      block.type.name === 'paragraph' &&
      block.content.size > 0;
    if (previous) result += needsGap ? '\n\n' : '\n';
    result += blockToMarkdown(block);
    previous = block;
  });
  return result;
};

/**
 * What the message box holds, as it is sent. Its formatting becomes the Markdown for it, or it would
 * be lost, with the characters typed to make it. Text goes out as it is, never escaped.
 */
export const toMarkdown = (doc: Node) => blocksToMarkdown(doc);
