import type { Transaction } from '@tiptap/pm/state';

type EditorNode = Transaction['doc'];

/** The first line, if it is plain text: a slash in code or in a list isn't a command. */
export const readFirstLine = (doc: EditorNode) => {
  const block = doc.firstChild;
  const start = block?.firstChild;
  if (block?.type.name !== 'paragraph' || !start?.isText) return null;
  if (start.marks.some(({ type }) => type.name === 'code')) return null;
  const text = block.textBetween(0, block.content.size, undefined, '\n');
  const [line] = text.split('\n');
  return { line, isWhole: doc.childCount === 1 && line === text };
};

/** What a change did to the first character of the message. */
const readStartChange = ({ mapping }: Transaction) => {
  let isInserted = false;
  let isRemoved = false;
  for (const map of mapping.maps) {
    map.forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (oldStart > 1) return;
      // Up to 1 is the start of the block, which a change of its type replaces.
      if (newEnd > 1 && newEnd > newStart) isInserted = true;
      if (oldEnd > 1) isRemoved = true;
    });
  }
  return { isInserted, isRemoved };
};

/**
 * Whether the message starts with a slash the person typed there, after a change. One that was
 * pasted, put there by the app, or came to the start as the text before it went, isn't.
 */
export const isSlashTyped = (wasTyped: boolean, transaction: Transaction) => {
  if (!transaction.docChanged) return wasTyped;
  const first = readFirstLine(transaction.doc);
  if (!first?.line.startsWith('/')) return false;
  const { isInserted, isRemoved } = readStartChange(transaction);
  // `preventUpdate` marks what the app put there.
  const isTyping = !['paste', 'uiEvent', 'preventUpdate'].some((key) => transaction.getMeta(key));
  if (isInserted) return isTyping;
  // A slash typed over a selected command can look like the rest of it being deleted.
  if (isTyping && first.isWhole && first.line === '/') return true;
  return wasTyped && !isRemoved;
};
