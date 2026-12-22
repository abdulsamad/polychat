import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import { glideStep, startGlide } from '@/utils/scroll-glide';

const NEAR_END_PX = 24;
/** Lets the scroll a wheel or key press causes show its direction before the glide resumes. */
const INPUT_HOLD_MS = 150;
/** A reply's actions and final code block can land just after it ends. */
const REPLY_END_GRACE_MS = 1000;

interface FollowLatestOptions {
  rootRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  threadId?: string;
  hasMessages: boolean;
  isDemo: boolean;
  isCovered: boolean;
  isReplying: boolean;
  queuedCount: number;
}

/** Keeps the newest message in view, until the reader scrolls up. */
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
  const [isDetached, setIsDetached] = useState(false);
  const isFollowingRef = useRef(true);
  // Until the next reply, growth is the reader's (a preview opening), so the view stays put.
  const readerChangedContentRef = useRef(false);
  const placedThreadIdRef = useRef<string | null>(null);
  const isPlacedRef = useRef(false);
  /** `Infinity` when it ended in a hidden tab, until the tab is shown. */
  const repliedAtRef = useRef(-Infinity);
  const isReplyingRef = useRef(false);
  const hasMessagesRef = useRef(hasMessages);
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);

  const frameRef = useRef<number | null>(null);
  const frameTimeRef = useRef(0);
  /** Kept here, as browsers may round `scrollTop`. */
  const positionRef = useRef(0);
  const glideRef = useRef(startGlide(0, 0));
  const endRef = useRef(0);
  const heightRef = useRef(0);
  const widthRef = useRef(0);
  const isPressedRef = useRef(false);
  const heldUntilRef = useRef(0);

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

  // Following would take the field being typed in out of view.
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

  const isHeld = useCallback(
    () => isPressedRef.current || performance.now() < heldUntilRef.current,
    []
  );

  const glideToEnd = useCallback(() => {
    if (reducedMotionRef.current && !isHeld()) {
      placeAtEnd();
      return;
    }
    if (frameRef.current !== null) return;
    const viewport = getViewport();
    if (!viewport) return;

    positionRef.current = viewport.scrollTop;
    glideRef.current = startGlide(viewport.scrollTop, endRef.current);
    frameTimeRef.current = performance.now() - 16;

    const step = (now: number) => {
      frameRef.current = null;
      if (!isFollowingRef.current || isEditingPrompt()) return;

      const elapsed = Math.max(0, now - frameTimeRef.current);
      frameTimeRef.current = now;
      if (isHeld()) {
        glideRef.current = startGlide(positionRef.current, endRef.current);
      } else if (reducedMotionRef.current) {
        placeAtEnd();
        return;
      } else {
        const from = { ...glideRef.current, position: positionRef.current };
        glideRef.current = glideStep(from, endRef.current, elapsed, heightRef.current);
        moveTo(viewport, glideRef.current.position);
        if (positionRef.current === endRef.current) return;
      }
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, [getViewport, isEditingPrompt, isHeld, moveTo, placeAtEnd]);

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
      if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    };
    const handleWheel = ({ deltaY }: WheelEvent) => {
      if (deltaY < 0) hold();
      else readerChangedContentRef.current = true;
    };
    const release = () => {
      isPressedRef.current = false;
    };
    // A touch's pointer is cancelled as soon as it scrolls, with the finger still down.
    const handlePointerEnd = ({ pointerType }: PointerEvent) => {
      if (pointerType !== 'touch') release();
    };
    const handlePointerDown = ({ pointerType, button, ctrlKey }: PointerEvent) => {
      hold();
      // Other buttons may open the browser's menu, which can swallow the release.
      if (pointerType !== 'touch' && button === 0 && !ctrlKey) isPressedRef.current = true;
    };
    const handleTouchEnd = ({ touches }: TouchEvent) => {
      if (!touches.length) release();
    };
    const handleTouchStart = ({ target }: TouchEvent) => {
      hold();
      isPressedRef.current = true;
      // Not on the window: a streaming reply may replace the element, and its events stop there.
      target?.addEventListener('touchend', handleTouchEnd as EventListener, { once: true });
      target?.addEventListener('touchcancel', handleTouchEnd as EventListener, { once: true });
    };

    const handleScroll = () => {
      if (!isPlacedRef.current) return;
      // iOS bounces past the end and back up.
      const position = Math.min(viewport.scrollTop, endRef.current);
      const moved = position - positionRef.current;
      if (Math.abs(moved) <= 1) return;

      positionRef.current = position;
      const isNearEnd = endRef.current - position <= NEAR_END_PX;
      if (moved < 0 && endRef.current - position > 1) setFollowing(false);
      else setFollowing(isFollowingRef.current || isNearEnd);
    };

    // Resize callbacks and frames pause while hidden.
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
        // Not from `scrollTop`: the browser may have already pulled it back to the end.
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

  useEffect(() => {
    if (!threadId || isCovered || placedThreadIdRef.current === threadId) return;

    isPlacedRef.current = false;
    readerChangedContentRef.current = false;
    if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    stopGlide();

    const timer = setTimeout(() => {
      const viewport = getViewport();
      if (!viewport) return;
      placedThreadIdRef.current = threadId;
      isPlacedRef.current = true;
      measure(viewport);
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

  useEffect(() => {
    if (isReplying) followAgain();
  }, [isReplying, followAgain]);

  const queuedCountRef = useRef(queuedCount);
  useEffect(() => {
    if (queuedCount > queuedCountRef.current) followAgain();
    queuedCountRef.current = queuedCount;
  }, [queuedCount, followAgain]);

  return { isDetached, jumpToLatest };
};

export default useFollowLatest;
