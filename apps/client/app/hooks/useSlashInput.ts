import { useCallback, useEffect, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';

import { readSlashInput, type SlashInput } from '@/utils/slash-commands';
import { isSlashTyped, readFirstLine } from '@/utils/typed-slash';

/**
 * The command being typed at the start of the composer, or null. Only a slash the person typed
 * starts one: text that was pasted, restored or put there by the app stays text.
 */
export const useSlashInput = (editor: Editor | null) => {
  const [isTyped, setIsTyped] = useState(false);

  useEffect(() => {
    if (!editor) return;
    const onTransaction = ({ transaction }: { transaction: Editor['state']['tr'] }) => {
      setIsTyped((wasTyped) => isSlashTyped(wasTyped, transaction));
    };
    editor.on('transaction', onTransaction);
    return () => {
      editor.off('transaction', onTransaction);
    };
  }, [editor]);

  const input = useEditorState({
    editor,
    selector: ({ editor: current }): SlashInput | null => {
      if (!isTyped || !current || current.isDestroyed) return null;
      const first = readFirstLine(current.state.doc);
      return first && readSlashInput(first.line, first.isWhole);
    },
  });

  const isFocused = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      Boolean(current && !current.isDestroyed && current.isFocused),
  });

  /** Leaves what is typed as text, until another slash starts a command. */
  const dismiss = useCallback(() => setIsTyped(false), []);
  return { input: input ?? null, isFocused: Boolean(isFocused), dismiss };
};
