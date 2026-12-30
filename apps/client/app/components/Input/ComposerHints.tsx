import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { useAtomValue } from 'jotai';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import { assistantsAtom, hasMessagesAtom, threadAtom } from '@/store';
import { getActiveProfile } from '@/utils/assistants';
import {
  getComposerHints,
  getHintLine,
  getHintWait,
  haveHintsShown,
  HINT_ROLL,
  noteHintsShown,
} from '@/utils/composer-hints';
import { isPageCovered } from '@/utils/page-covered';
import { getPaletteShortcut } from '@/utils/palette-shortcut';
import { keepInScript } from '@/utils/swap-motion';

interface ComposerHintsProps {
  editor: Editor | null;
  /** Whether the composer has its plain placeholder and is not in use. */
  isIdle: boolean;
  searchesWeb: boolean;
  children: ReactNode;
}

/**
 * Rolls the placeholder of a new chat through a few hints, once per tab. They are drawn over the editor's
 * own placeholder, which stays as it is under them, for screen readers too.
 */
const ComposerHints = ({ editor, isIdle, searchesWeb, children }: ComposerHintsProps) => {
  const thread = useAtomValue(threadAtom);
  const assistants = useAtomValue(assistantsAtom);
  const hasMessages = useAtomValue(hasMessagesAtom);
  const isStill = useReducedMotion();
  const [paletteShortcut] = useState(() =>
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
      ? getPaletteShortcut()
      : undefined
  );
  const isBlank = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      if (!current || current.isDestroyed) return false;
      const { childCount, firstChild } = current.state.doc;
      return childCount === 1 && firstChild?.type.name === 'paragraph' && !firstChild.childCount;
    },
  });

  const isOn = Boolean(thread && isIdle && isBlank && !hasMessages);
  const hints = thread
    ? getComposerHints({
        paletteShortcut,
        profile: getActiveProfile(assistants, thread.settings),
        searchesWeb,
      })
    : [];
  const boxRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(() => (haveHintsShown() ? Infinity : 0));
  const wait = getHintWait(hints, step);
  const line = getHintLine(hints, step);

  useEffect(() => {
    const box = boxRef.current;
    if (!isOn || wait === undefined || !box) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      timer = setTimeout(() => {
        // Nobody would see it behind a dialog, or it would move at the edge of their view.
        if (isPageCovered()) return start();
        if (step === 0) noteHintsShown();
        setStep(step + 1);
      }, wait);
    };
    // Not on focus alone, which the box has from the start on a desktop.
    const onUse = () => (step === 0 ? start() : setStep(Infinity));
    start();
    document.addEventListener('visibilitychange', start);
    box.addEventListener('pointerdown', onUse);
    box.addEventListener('keydown', onUse);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', start);
      box.removeEventListener('pointerdown', onUse);
      box.removeEventListener('keydown', onUse);
    };
  }, [isOn, step, wait]);

  // Used once a hint has shown, the box has no more of them.
  useEffect(() => {
    if (!isOn) setStep((current) => (current ? Infinity : current));
  }, [isOn]);

  const away = (y: number) => ({ opacity: 0, y: isStill ? 0 : y });

  return (
    <div ref={boxRef} className="composer-hints relative min-w-0" data-hinting={isOn || undefined}>
      {children}
      {isOn && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-2.5 h-6 leading-6 text-muted-foreground select-none">
          <AnimatePresence initial={false}>
            <motion.span
              key={line}
              className="absolute inset-0 truncate"
              initial={away(8)}
              animate={{ opacity: 1, y: 0, transition: HINT_ROLL.enter }}
              exit={{ ...away(-8), transition: HINT_ROLL.leave }}
              onUpdate={keepInScript}>
              {line}
            </motion.span>
          </AnimatePresence>
        </div>
      )}
    </div>
  );
};

export default ComposerHints;
