import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { toast } from 'sonner';

import { isPaletteShortcut } from '@/utils/palette-shortcut';

const loadPalette = () => import('./Palette');
const Palette = lazy(loadPalette);

interface PaletteFailedProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Stays in the palette's place once it has failed, so each press that would open it says why not. */
const PaletteFailed = ({ isOpen, onClose }: PaletteFailedProps) => {
  useEffect(() => {
    if (!isOpen) return;
    onClose();
    toast.error("Commands couldn't be shown", { description: 'Reload the page and try again.' });
  }, [isOpen, onClose]);
  return null;
};

/** A dialog, sheet or menu hides the page behind it from assistive technology while it is open. */
const isPageCovered = () =>
  Boolean(document.querySelector('main')?.closest('[aria-hidden="true"], [inert]'));

/** Cmd+K on a Mac and Ctrl+K elsewhere. What it opens loads once the page has settled. */
const CommandPalette = () => {
  const [isOpen, setIsOpen] = useState(false);
  const wasOpen = useRef(false);
  if (isOpen) wasOpen.current = true;
  const [close] = useState(() => () => setIsOpen(false));

  // Ahead of the first press: what is typed while it loads would go into the message.
  useEffect(() => {
    const timer = setTimeout(() => void loadPalette().catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      // Even where it does nothing, or the browser's own search would take the focus.
      event.preventDefault();
      if (event.repeat) return;
      setIsOpen((current) => !current && !isPageCovered());
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!wasOpen.current) return null;
  return (
    <ErrorBoundary fallback={<PaletteFailed isOpen={isOpen} onClose={close} />}>
      <Suspense fallback={null}>
        <Palette isOpen={isOpen} onClose={close} />
      </Suspense>
    </ErrorBoundary>
  );
};

// The layout is drawn again on every streamed word.
export default memo(CommandPalette);
