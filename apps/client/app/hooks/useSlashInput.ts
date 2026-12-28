import { useCallback, useEffect, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';

import { readSlashInput, type SlashInput } from '@/utils/slash-commands';

type EditorNode = Editor['state']['doc'];

/** The first line, if it is plain text: a slash in code or in a list isn't a command. */
const readFirstLine = (doc: EditorNode) => {
  const block = doc.firstChild;
  const start = block?.firstChild;
  if (block?.type.name !== 'paragraph' || !start?.isText) return null;
  if (start.marks.some(({ type }) => type.name === 'code')) return null;
  const text = block.textBetween(0, block.content.size, undefined, '\n');
  const [line] = text.split('\n');
  return { line, isWhole: doc.childCount === 1 && line === text };
};

const startsWithSlash = (doc: EditorNode) => Boolean(readFirstLine(doc)?.line.startsWith('/'));

/**
 * The command being typed at the start of the composer, or null. Only a slash the person typed
 * starts one: text that was pasted, restored or put there by the app stays text.
 */
export const useSlashInput = (editor: Editor | null) => {
  const [isTyped, setIsTyped] = useState(false);

  useEffect(() => {
    if (!editor) return;
    const onTransaction = ({ transaction }: { transaction: Editor['state']['tr'] }) => {
      if (!transaction.docChanged) return;
      if (!startsWithSlash(transaction.doc)) setIsTyped(false);
      else if (!startsWithSlash(transaction.before)) {
        // `preventUpdate` marks what the app put there.
        setIsTyped(
          !transaction.getMeta('paste') &&
            !transaction.getMeta('uiEvent') &&
            !transaction.getMeta('preventUpdate')
        );
      }
    };
    editor.on('transaction', onTransaction);
    return () => {
      editor.off('transaction', onTransaction);
    };
  }, [editor]);

  const input = useEditorState({
    editor,
    selector: ({ editor: current }): SlashInput | null => {
      if (!isTyped || !current || current.isDestroyed || !current.isFocused) return null;
      const first = readFirstLine(current.state.doc);
      return first && readSlashInput(first.line, first.isWhole);
    },
  });

  /** Leaves what is typed as text, until another slash starts a command. */
  const dismiss = useCallback(() => setIsTyped(false), []);
  return { input: input ?? null, dismiss };
};
