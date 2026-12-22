import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import { glideStep } from '@/utils/scroll-glide';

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
  const repliedAtRef = useRef(-Infinity);
  const isReplyingRef = useRef(false);
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);

  const frameRef = useRef<number | null>(null);
  const frameTimeRef = useRef(0);
  /** Where the view was last known to be. Kept here, as browsers may round `scrollTop`. */
  const positionRef = useRef(0);
  const velocityRef = useRef(0);
  const endRef = useRef(0);
  const heightRef = useRef(0);
  const isPressedRef = useRef(false);
  const heldUntilRef = useRef(0);

  // Before resize callbacks, which decide by these whether to glide.
  useLayoutEffect(() => {
    reducedMotionRef.current = reducedMotion;
    if (isReplyingRef.current && !isReplying) repliedAtRef.current = performance.now();
    isReplyingRef.current = isReplying;
  }, [isReplying, reducedMotion]);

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

  const glideToEnd = useCallback(() => {
    if (reducedMotionRef.current) {
      placeAtEnd();
      return;
    }
    // Already gliding: it is on its way to the new end.
    if (frameRef.current !== null) return;
    const viewport = getViewport();
    if (!viewport) return;

    positionRef.current = viewport.scrollTop;
    velocityRef.current = 0;
    // One frame back, so the first step already moves.
    frameTimeRef.current = performance.now() - 16;

    const step = (now: number) => {
      frameRef.current = null;
      if (!isFollowingRef.current || isEditingPrompt()) return;

      const elapsed = Math.max(0, now - frameTimeRef.current);
      frameTimeRef.current = now;
      // Never moved under a finger, or before a scroll just asked for has shown its direction.
      if (!isPressedRef.current && now >= heldUntilRef.current) {
        const { position, velocity } = glideStep(
          { position: positionRef.current, velocity: velocityRef.current },
          endRef.current,
          elapsed,
          heightRef.current
        );
        velocityRef.current = velocity;
        moveTo(viewport, position);
        if (position === endRef.current) return;
      } else {
        // The reader has the view: carry on softly from where they leave it.
        velocityRef.current = 0;
      }
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, [getViewport, isEditingPrompt, moveTo, placeAtEnd]);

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

  useEffect(() => {
    const root = rootRef.current;
    const viewport = getViewport();
    const content = contentRef.current;
    if (!root || !viewport || !content) return;

    const hold = () => {
      readerChangedContentRef.current = true;
      heldUntilRef.current = performance.now() + INPUT_HOLD_MS;
    };
    const handleWheel = ({ deltaY }: WheelEvent) => {
      // Scrolling down goes where the glide is going; sideways is a table or code block.
      if (deltaY < 0) hold();
      else readerChangedContentRef.current = true;
    };
    const release = () => {
      isPressedRef.current = false;
    };
    const handlePointerDown = ({ pointerType }: PointerEvent) => {
      hold();
      // Touches are handled below: their pointer is cancelled as soon as they scroll.
      if (pointerType !== 'touch') isPressedRef.current = true;
    };
    const handleTouchStart = ({ target }: TouchEvent) => {
      hold();
      isPressedRef.current = true;
      // On the touched element itself: a streaming reply may replace it, and the end of the touch
      // would then never reach the window.
      target?.addEventListener('touchend', release, { once: true });
      target?.addEventListener('touchcancel', release, { once: true });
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

    const resizeObserver = new ResizeObserver(() => {
      const shrunkBy = heightRef.current - viewport.clientHeight;
      measure(viewport);
      if (!isPlacedRef.current) return;

      const isReplyGrowth =
        isReplyingRef.current || performance.now() - repliedAtRef.current < REPLY_END_GRACE_MS;
      const isReaderGrowth = shrunkBy === 0 && readerChangedContentRef.current && !isReplyGrowth;

      if (!isFollowingRef.current || isReaderGrowth) {
        positionRef.current = viewport.scrollTop;
        setFollowing(endRef.current - positionRef.current <= 1);
        return;
      }
      if (!isReplyGrowth) {
        placeAtEnd();
        return;
      }
      if (shrunkBy !== 0 && !isEditingPrompt()) {
        // The composer or keyboard moved the thread's edge: keep the text level with it.
        const position = Math.max(0, viewport.scrollTop + shrunkBy);
        moveTo(viewport, Math.min(position, endRef.current));
      }
      glideToEnd();
    });

    root.addEventListener('pointerdown', handlePointerDown);
    root.addEventListener('touchstart', handleTouchStart, { passive: true });
    root.addEventListener('wheel', handleWheel, { passive: true });
    root.addEventListener('keydown', hold);
    viewport.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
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
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [
    contentRef,
    getViewport,
    glideToEnd,
    isEditingPrompt,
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
      placeAtEnd();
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

  return { isDetached, jumpToLatest: followAgain };
};

export default useFollowLatest;
