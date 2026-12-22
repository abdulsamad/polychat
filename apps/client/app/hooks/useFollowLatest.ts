import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import { glideStep, startGlide } from '@/utils/scroll-glide';

/** This close to the end counts as being there. */
const NEAR_END_PX = 24;
/** After a wheel or key press, time for the scroll it causes to show which way it went. */
const INPUT_HOLD_MS = 150;
/** A reply's last pieces (its actions, a final code block) can land just after it ends. */
const REPLY_END_GRACE_MS = 1000;

interface FollowLatestOptions {
  rootRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  threadId?: string;
  /** An empty chat stays at its top, where its greeting is. */
  hasMessages: boolean;
  /** Opens at its top and stays there. */
  isDemo: boolean;
  /** The thread is behind the mobile sidebar: it is placed once that closes. */
  isCovered: boolean;
  isReplying: boolean;
  queuedCount: number;
}

/**
 * Keeps the newest message in view. While a reply arrives, one animation loop glides the view to
 * the end of the thread: new content only moves the end, so the movement never restarts. Anything
 * else that changes the height (opening a chat, a late image, the composer or keyboard resizing
 * the thread) keeps the end in place at once, before it is painted.
 *
 * The reader always wins: any scroll up stops following until they come back to the end, press
 * the jump button, or start a reply.
 */
const useFollowLatest = ({
  rootRef,
  contentRef,
  threadId,
  hasMessages,
  isDemo,
  isCovered,
  isReplying,
  queuedCount,
}: FollowLatestOptions) => {
  // True once the reader has scrolled away from the newest message.
  const [isDetached, setIsDetached] = useState(false);
  const isFollowingRef = useRef(true);
  // Once the reader clicks, taps, scrolls or types in the thread, and until the next reply,
  // growth is theirs (a preview opening, thinking expanding), so the view stays where it is.
  const readerChangedContentRef = useRef(false);
  const placedThreadIdRef = useRef<string | null>(null);
  const isPlacedRef = useRef(false);
  /** `Infinity` while the page is hidden: the grace then starts once it is shown again. */
  const repliedAtRef = useRef(-Infinity);
  const isReplyingRef = useRef(false);
  const hasMessagesRef = useRef(hasMessages);
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);

  const frameRef = useRef<number | null>(null);
  const frameTimeRef = useRef(0);
  /** Where the view was last known to be. Kept here, as browsers may round `scrollTop`. */
  const positionRef = useRef(0);
  const glideRef = useRef(startGlide(0, 0));
  const endRef = useRef(0);
  const heightRef = useRef(0);
  const widthRef = useRef(0);
  const isPressedRef = useRef(false);
  const heldUntilRef = useRef(0);

  // Before resize callbacks, which decide by these whether to glide.
  useLayoutEffect(() => {
    reducedMotionRef.current = reducedMotion;
    hasMessagesRef.current = hasMessages;
    if (isReplyingRef.current && !isReplying) {
      repliedAtRef.current = document.hidden ? Infinity : performance.now();
    }
    isReplyingRef.current = isReplying;
  }, [hasMessages, isReplying, reducedMotion]);

  const getViewport = useCallback(
    () => rootRef.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]'),
    [rootRef]
  );

  const setFollowing = useCallback((isFollowing: boolean) => {
    isFollowingRef.current = isFollowing;
    setIsDetached(!isFollowing && endRef.current - positionRef.current > NEAR_END_PX);
  }, []);

  const stopGlide = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }, []);

  // While an earlier prompt is edited, a phone's keyboard shrinks the thread and a reply may
  // stream: following the end would take the field being typed in out of view.
  const isEditingPrompt = useCallback(
    () =>
      document.activeElement instanceof HTMLTextAreaElement &&
      Boolean(contentRef.current?.contains(document.activeElement)),
    [contentRef]
  );

  const measure = useCallback((viewport: HTMLElement) => {
    heightRef.current = viewport.clientHeight;
    widthRef.current = viewport.clientWidth;
    endRef.current = viewport.scrollHeight - viewport.clientHeight;
  }, []);

  const moveTo = useCallback((viewport: HTMLElement, position: number) => {
    positionRef.current = position;
    viewport.scrollTop = position;
  }, []);

  const placeAtEnd = useCallback(() => {
    const viewport = getViewport();
    if (!viewport || isEditingPrompt()) return;
    stopGlide();
    measure(viewport);
    moveTo(viewport, endRef.current);
  }, [getViewport, isEditingPrompt, measure, moveTo, stopGlide]);

  /** Never moved under a finger, or before a scroll just asked for has shown its direction. */
  const isHeld = useCallback(
    () => isPressedRef.current || performance.now() < heldUntilRef.current,
    []
  );

  const glideToEnd = useCallback(() => {
    if (reducedMotionRef.current && !isHeld()) {
      placeAtEnd();
      return;
    }
    // Already gliding: it is on its way to the new end.
    if (frameRef.current !== null) return;
    const viewport = getViewport();
    if (!viewport) return;

    positionRef.current = viewport.scrollTop;
    glideRef.current = startGlide(viewport.scrollTop, endRef.current);
    // One frame back, so the first step already moves.
    frameTimeRef.current = performance.now() - 16;

    const step = (now: number) => {
      frameRef.current = null;
      if (!isFollowingRef.current || isEditingPrompt()) return;

      const elapsed = Math.max(0, now - frameTimeRef.current);
      frameTimeRef.current = now;
      if (isHeld()) {
        // The reader has the view: carry on softly from where they leave it.
        glideRef.current = startGlide(positionRef.current, endRef.current);
      } else if (reducedMotionRef.current) {
        placeAtEnd();
        return;
      } else {
        // Its own steps keep `positionRef`; a scroll or a resize since may have moved it.
        const from = { ...glideRef.current, position: positionRef.current };
        glideRef.current = glideStep(from, endRef.current, elapsed, heightRef.current);
        moveTo(viewport, glideRef.current.position);
        if (positionRef.current === endRef.current) return;
      }
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, [getViewport, isEditingPrompt, isHeld, moveTo, placeAtEnd]);

  /** Back to the newest message, and following it from there. */
  const followAgain = useCallback(() => {
    readerChangedContentRef.current = false;
    isPressedRef.current = false;
    heldUntilRef.current = 0;
    setFollowing(true);
    if (!isPlacedRef.current) return;
    const viewport = getViewport();
    if (viewport) measure(viewport);
    glideToEnd();
  }, [getViewport, glideToEnd, measure, setFollowing]);

  /** The jump button: asked for outright, so it takes the view off a prompt being edited. */
  const jumpToLatest = useCallback(() => {
    if (isEditingPrompt()) (document.activeElement as HTMLElement).blur();
    followAgain();
  }, [followAgain, isEditingPrompt]);

  useEffect(() => {
    const root = rootRef.current;
    const viewport = getViewport();
    const content = contentRef.current;
    if (!root || !viewport || !content) return;

    const hold = () => {
      readerChangedContentRef.current = true;
      heldUntilRef.current = performance.now() + INPUT_HOLD_MS;
      // What opens next is theirs, not the last of the reply.
      if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    };
    const handleWheel = ({ deltaY }: WheelEvent) => {
      // Scrolling down goes where the glide is going; sideways is a table or code block.
      if (deltaY < 0) hold();
      else readerChangedContentRef.current = true;
    };
    const release = () => {
      isPressedRef.current = false;
    };
    // Touches have their own events below: their pointer is cancelled as soon as they scroll,
    // with the finger still down.
    const handlePointerEnd = ({ pointerType }: PointerEvent) => {
      if (pointerType !== 'touch') release();
    };
    const handlePointerDown = ({ pointerType, button, ctrlKey }: PointerEvent) => {
      hold();
      // Any other button may open the browser's menu, which can swallow the release.
      if (pointerType !== 'touch' && button === 0 && !ctrlKey) isPressedRef.current = true;
    };
    const handleTouchEnd = ({ touches }: TouchEvent) => {
      if (!touches.length) release();
    };
    const handleTouchStart = ({ target }: TouchEvent) => {
      hold();
      isPressedRef.current = true;
      // On the touched element itself: a streaming reply may replace it, and the end of the touch
      // would then never reach the window.
      target?.addEventListener('touchend', handleTouchEnd as EventListener, { once: true });
      target?.addEventListener('touchcancel', handleTouchEnd as EventListener, { once: true });
    };

    const handleScroll = () => {
      if (!isPlacedRef.current) return;
      // Clamped, as iOS bounces past the end and back up.
      const position = Math.min(viewport.scrollTop, endRef.current);
      const moved = position - positionRef.current;
      // Our own write, give or take rounding.
      if (Math.abs(moved) <= 1) return;

      positionRef.current = position;
      const isNearEnd = endRef.current - position <= NEAR_END_PX;
      if (moved < 0 && endRef.current - position > 1) setFollowing(false);
      else setFollowing(isFollowingRef.current || isNearEnd);
    };

    // Nothing is measured or drawn while hidden, so all that arrived shows up on return.
    const handleVisibility = () => {
      if (document.hidden) return;
      if (repliedAtRef.current === Infinity) repliedAtRef.current = performance.now();
      else if (!isReplyingRef.current) return;
      if (isPlacedRef.current && isFollowingRef.current) placeAtEnd();
    };

    const resizeObserver = new ResizeObserver(() => {
      const shrunkBy = heightRef.current - viewport.clientHeight;
      const isRewrapped = widthRef.current !== viewport.clientWidth;
      measure(viewport);
      if (!isPlacedRef.current) return;
      if (!hasMessagesRef.current) {
        positionRef.current = viewport.scrollTop;
        return;
      }

      const isReplyGrowth =
        isReplyingRef.current || performance.now() - repliedAtRef.current < REPLY_END_GRACE_MS;
      const isReaderGrowth =
        shrunkBy === 0 && !isRewrapped && readerChangedContentRef.current && !isReplyGrowth;

      if (!isFollowingRef.current || isReaderGrowth) {
        positionRef.current = viewport.scrollTop;
        setFollowing(endRef.current - positionRef.current <= 1);
        return;
      }
      if (!isReplyGrowth || (isRewrapped && !isHeld())) {
        placeAtEnd();
        return;
      }
      if (shrunkBy !== 0 && !isEditingPrompt()) {
        // The composer or keyboard moved the thread's edge: keep the text level with it. From the
        // last known position, as the browser may have already pulled `scrollTop` back to the end.
        const position = Math.max(0, positionRef.current + shrunkBy);
        moveTo(viewport, Math.min(position, endRef.current));
      }
      glideToEnd();
    });

    root.addEventListener('pointerdown', handlePointerDown);
    root.addEventListener('touchstart', handleTouchStart, { passive: true });
    root.addEventListener('wheel', handleWheel, { passive: true });
    root.addEventListener('keydown', hold);
    viewport.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', handleVisibility);
    resizeObserver.observe(content);
    resizeObserver.observe(viewport);

    return () => {
      stopGlide();
      resizeObserver.disconnect();
      root.removeEventListener('pointerdown', handlePointerDown);
      root.removeEventListener('touchstart', handleTouchStart);
      root.removeEventListener('wheel', handleWheel);
      root.removeEventListener('keydown', hold);
      viewport.removeEventListener('scroll', handleScroll);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    contentRef,
    getViewport,
    glideToEnd,
    isEditingPrompt,
    isHeld,
    measure,
    moveTo,
    placeAtEnd,
    rootRef,
    setFollowing,
    stopGlide,
  ]);

  // A chat opens at its end, at once.
  useEffect(() => {
    if (!threadId || isCovered || placedThreadIdRef.current === threadId) return;

    isPlacedRef.current = false;
    readerChangedContentRef.current = false;
    // The chat left behind may have just had a reply; this one's late content isn't one.
    if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    stopGlide();

    const timer = setTimeout(() => {
      const viewport = getViewport();
      if (!viewport) return;
      placedThreadIdRef.current = threadId;
      isPlacedRef.current = true;
      measure(viewport);
      // An example chat is read from its question down, and nothing streams into it, so it opens
      // at the top and a late preview or image doesn't pull it to the bottom.
      if (isDemo) {
        readerChangedContentRef.current = true;
        moveTo(viewport, 0);
        setFollowing(endRef.current <= 1);
        return;
      }
      if (hasMessagesRef.current) placeAtEnd();
      else moveTo(viewport, 0);
      setFollowing(true);
    }, 0);

    return () => clearTimeout(timer);
  }, [
    threadId,
    isDemo,
    isCovered,
    getViewport,
    measure,
    moveTo,
    placeAtEnd,
    setFollowing,
    stopGlide,
  ]);

  // Starting a request (send, retry or a queued message) brings the reader back to the newest
  // message, even from far up the thread.
  useEffect(() => {
    if (isReplying) followAgain();
  }, [isReplying, followAgain]);

  // Queuing a prompt is consent to follow too: it lands at the bottom, maybe out of view.
  const queuedCountRef = useRef(queuedCount);
  useEffect(() => {
    if (queuedCount > queuedCountRef.current) followAgain();
    queuedCountRef.current = queuedCount;
  }, [queuedCount, followAgain]);

  return { isDetached, jumpToLatest };
};

export default useFollowLatest;
