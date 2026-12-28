import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import type { Editor } from '@tiptap/react';
import { ErrorBoundary } from 'react-error-boundary';
import { toast } from 'sonner';

import { useBackDismiss } from '@/hooks/useBackDismiss';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useSlashInput } from '@/hooks/useSlashInput';
import { readFirstLine } from '@/utils/typed-slash';

const SlashMenu = lazy(() => import('./SlashMenu'));

/** How the composer's keys work the open menu. */
export interface SlashMenuKeys {
  move: (step: 1 | -1) => boolean;
  /** Runs the highlighted row. False where there is none, so the key does what it usually does. */
  choose: () => boolean;
}

export type HandleKey = (event: KeyboardEvent) => boolean;

/** What the composer's Send button asks before it sends. */
export interface SlashSend {
  isOpen: boolean;
  /** Runs the command as Enter does. False where the text goes out as a message. */
  run: () => boolean;
}

const MenuFailed = ({ onFail }: { onFail: () => void }) => {
  useEffect(() => {
    onFail();
    toast.error("Commands couldn't be shown", { description: 'Reload the page and try again.' });
  }, [onFail]);
  return null;
};

interface SlashCommandsProps {
  editor: Editor | null;
  models: readonly ModelOption[];
  isListing: boolean;
  isListIncomplete: boolean;
  selectedModel?: ModelOption;
  /** Gets the composer's keys before it does. True means the key was used. */
  handleKeyRef: RefObject<HandleKey>;
  sendRef: RefObject<SlashSend>;
}

/** The commands a slash at the start of the composer offers. Focus stays in the message. */
const SlashCommands = ({
  editor,
  models,
  isListing,
  isListIncomplete,
  selectedModel,
  handleKeyRef,
  sendRef,
}: SlashCommandsProps) => {
  const { input, isFocused, dismiss } = useSlashInput(editor);
  const [hasFailed, setHasFailed] = useState(false);
  const [status, setStatus] = useState('');
  const [fail] = useState(() => () => setHasFailed(true));
  const keysRef = useRef<SlashMenuKeys | null>(null);
  const isCommand = Boolean(input) && !hasFailed;
  // A press elsewhere closes the menu, and the command stays one.
  const isOpen = isCommand && isFocused;
  useBackDismiss(dismiss, isOpen);

  // The color and the menu go, which a screen reader wouldn't know.
  const wasOpen = useRef(false);
  useEffect(() => {
    const hasClosed = wasOpen.current && !isOpen;
    wasOpen.current = isOpen;
    if (!hasClosed) {
      // The same words are only announced again if they had gone.
      setStatus('');
      return;
    }
    const line = editor && !editor.isDestroyed && readFirstLine(editor.state.doc)?.line;
    setStatus(isFocused && line && line.startsWith('/') ? 'This is text now. Enter sends it.' : '');
    const timer = setTimeout(() => setStatus(''), 5000);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    // Still loading, it waits: the command must not go out as a message.
    const run = () => {
      if (isOpen) return keysRef.current?.choose() ?? true;
      // Shows what it would do first, as nothing on the page says it is a command.
      if (isCommand) editor?.commands.focus('end');
      return isCommand;
    };
    sendRef.current = { isOpen, run };
    handleKeyRef.current = (event) => {
      const { key, shiftKey, ctrlKey, altKey, metaKey, isComposing, keyCode } = event;
      // 229 is a key an input method takes.
      if (!isOpen || isComposing || keyCode === 229) return false;
      if (shiftKey || ctrlKey || altKey || metaKey) return false;

      const keys = keysRef.current;
      const isUsed =
        key === 'Escape'
          ? (dismiss(), true)
          : key === 'ArrowDown' || key === 'ArrowUp'
            ? Boolean(keys?.move(key === 'ArrowDown' ? 1 : -1))
            : key === 'Enter'
              ? run()
              : key === 'Tab' && Boolean(keys?.choose());
      if (isUsed) event.preventDefault();
      return isUsed;
    };
    return () => {
      handleKeyRef.current = () => false;
      sendRef.current = { isOpen: false, run: () => false };
    };
  }, [dismiss, editor, handleKeyRef, isCommand, isOpen, sendRef]);

  return (
    <>
      {/* Always mounted, so what it says is announced. */}
      <p role="status" className="sr-only">
        {status}
      </p>
      {isOpen && input && editor && (
        <ErrorBoundary fallback={<MenuFailed onFail={fail} />}>
          <Suspense fallback={null}>
            <SlashMenu
              editor={editor}
              input={input}
              models={models}
              isListing={isListing}
              isListIncomplete={isListIncomplete}
              selectedModel={selectedModel}
              keysRef={keysRef}
              onStatus={setStatus}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  );
};

export default SlashCommands;
