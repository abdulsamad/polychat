import { useRef } from 'react';

/**
 * Sends focus back to what had it before a dialog opened. For dialogs opened from state: with no
 * trigger of their own, closing them would leave focus on the page body. The fallback, a text
 * field, is for devices with a mouse: on touch screens it would open the keyboard unasked.
 */
export const useReturnFocus = (getFallback?: () => HTMLElement | null | undefined) => {
  const opener = useRef<Element | null>(null);

  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const target = opener.current;
      opener.current = null;
      // The dialog's action can remove or disable what opened it.
      const canReturn =
        target instanceof HTMLElement &&
        target !== document.body &&
        target.isConnected &&
        !target.matches(':disabled');
      if (canReturn) target.focus({ preventScroll: true });
      else if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        getFallback?.()?.focus({ preventScroll: true });
      }
    },
  };
};
