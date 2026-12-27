import { useCallback, useEffect, useRef, useState } from 'react';

const leaveFullScreen = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
};

/**
 * Open state for a viewer that takes the browser full screen while it is open. Leaving full screen
 * by the browser's own means (Escape, the phone's back button) closes the viewer too. The whole
 * page goes full screen, not the viewer, so dialogs and toasts still show above it. Where the
 * browser has no full screen for pages, or refuses, the viewer just opens over the page.
 */
export const useFullScreen = () => {
  const [isOpen, setIsOpen] = useState(false);
  const isWanted = useRef(false);

  /** Call it straight from a tap or key press: browsers refuse full screen otherwise. */
  const open = useCallback(() => {
    isWanted.current = true;
    setIsOpen(true);
    document.documentElement
      .requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => {
        // Closed again before the browser got there.
        if (!isWanted.current) leaveFullScreen();
      })
      .catch(() => undefined);
  }, []);

  const close = useCallback(() => {
    isWanted.current = false;
    setIsOpen(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const onChange = () => {
      if (!document.fullscreenElement) close();
    };
    document.addEventListener('fullscreenchange', onChange);

    return () => {
      isWanted.current = false;
      document.removeEventListener('fullscreenchange', onChange);
      leaveFullScreen();
    };
  }, [isOpen, close]);

  return { isOpen, open, close };
};
