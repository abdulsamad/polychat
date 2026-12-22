import { useCallback, useEffect, useRef, type Ref } from 'react';

import { addBackLayer } from '@/utils/back-dismiss';

/**
 * Lets the phone's back button close something of our own, such as message selection. `isPage` is
 * for a part of the page that dialogs open over.
 */
export const useBackDismiss = (onDismiss: () => void, isOpen: boolean, isPage = false) => {
  const dismissRef = useRef(onDismiss);

  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (isOpen) return addBackLayer(() => dismissRef.current(), isPage);
  }, [isOpen, isPage]);
};

/**
 * Radix and vaul close their top layer on Escape, through every rule it has (cancel the crop
 * first, ask before discarding). Sent to the document, so no field under it reacts as well.
 */
const pressEscape = () => {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  );
};

/**
 * The same for Radix and vaul content: put the returned ref on it. A ref, not an effect, because
 * it is attached exactly while the content is on the page (a closed Select still runs the effects
 * of its children). It ends both ways a ref can: vaul only ever passes null, and Radix drops the
 * null when a Select closes but keeps to the returned cleanup.
 */
export const useBackDismissRef = <T extends HTMLElement>(ref?: Ref<T>) => {
  const removeLayer = useRef<(() => void) | null>(null);

  return useCallback(
    (node: T | null) => {
      const attach = (value: T | null) => {
        if (typeof ref === 'function') ref(value);
        else if (ref) ref.current = value;

        removeLayer.current?.();
        removeLayer.current = value ? addBackLayer(pressEscape) : null;
      };

      attach(node);
      if (node) return () => attach(null);
    },
    [ref]
  );
};
