import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import type { ThreadJump } from '@/hooks/useFollowLatest';
import { getCurrentLocation } from '@/hooks/useUrlPanel';
import { markLanding } from '@/utils/landing-mark';
import { findLanding, type Landing } from '@/utils/message-landing';
import { findOpenedSource, forgetOpenedSource, getOpenedSource } from '@/utils/opened-sources';
import { readLinkedMessage, withoutLinkedMessage, type FoundText } from '@/utils/message-link';

// The phone's sidebar is a dialog too, which is closing by now.
const hasOpenDialog = () =>
  Boolean(document.activeElement?.closest('[role$="dialog"][data-state="open"]'));

/** So reading aloud and Tab go on from the message. It takes focus only for as long as it has it. */
const focusMessage = (message: HTMLElement) => {
  if (hasOpenDialog()) return;
  message.tabIndex = -1;
  message.focus({ preventScroll: true });
  message.addEventListener('blur', () => message.removeAttribute('tabindex'), { once: true });
};

/**
 * The message the address asks for (`?m=`), once its chat is the open one. Going back to a chat asks
 * for the source that led away from it.
 */
const useMessageJump = (
  contentRef: RefObject<HTMLElement | null>,
  threadId?: string
): ThreadJump | null => {
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  // While a chat loads, the thread still shows the one before it.
  const messageId = params.threadId === threadId ? readLinkedMessage(location.search) : null;
  const found: FoundText | undefined = location.state?.found;

  const endMarkRef = useRef<(() => void) | null>(null);
  // A fork's copied messages stay on the page when another chat of its family opens.
  useEffect(() => () => endMarkRef.current?.(), [threadId]);

  return useMemo(() => {
    const source = params.threadId === threadId ? getOpenedSource(location.key) : undefined;
    if (messageId === null && source) {
      const find = (): Landing | null => {
        const place = contentRef.current && findOpenedSource(contentRef.current, source);
        return (
          place && { message: place.message, place: place.button, words: [], block: place.button }
        );
      };
      return {
        find,
        onLanded: (landing) => {
          forgetOpenedSource(location.key);
          if (!landing) return;
          if (landing.block === landing.message) focusMessage(landing.message);
          else if (!hasOpenDialog()) landing.block.focus({ preventScroll: true });
        },
      };
    }
    if (messageId === null) return null;
    const find = (uncovers?: boolean) =>
      contentRef.current && findLanding(contentRef.current, messageId, found, uncovers);
    return {
      find,
      onLanded: (landing) => {
        const current = getCurrentLocation();
        // Not if another link was pressed meanwhile, whose message is still to be shown.
        if (
          current.pathname === location.pathname &&
          readLinkedMessage(current.search) === messageId
        ) {
          const { to, options } = withoutLinkedMessage(current);
          void navigate(to, options);
        }
        if (!landing) return;
        endMarkRef.current?.();
        endMarkRef.current = markLanding(landing, find);
        focusMessage(landing.message);
      },
    };
    // The key too: the same link can be pressed again.
  }, [
    contentRef,
    found,
    location.key,
    location.pathname,
    messageId,
    navigate,
    params.threadId,
    threadId,
  ]);
};

export default useMessageJump;
