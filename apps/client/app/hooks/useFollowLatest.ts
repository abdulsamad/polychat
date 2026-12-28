import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import type { Landing } from '@/utils/message-landing';
import { glideStep, startGlide } from '@/utils/scroll-glide';
import { trackPress } from '@/utils/track-press';

const NEAR_END_PX = 24;
/** Lets the scroll a wheel or key press causes show its direction before the glide resumes. */
const INPUT_HOLD_MS = 150;
/** A reply's actions and final code block can land just after it ends. */
const REPLY_END_GRACE_MS = 1000;
/** Where in the view a jump lands: with its message's start showing, or this far down. */
const LANDING_GAP_PX = 24;
const LANDING_SHARE = 0.3;

const STOP_FOLLOWING_EVENT = 'thread:stop-following';
const MOVED_EVENT = 'thread:moved';

/** For something the reader opens to read, which following would leave. */
export const stopFollowing = (viewport: Element) =>
  viewport.dispatchEvent(new Event(STOP_FOLLOWING_EVENT));

/** Makes up for content changing size, without it passing for the reader scrolling. */
export const moveThread = (viewport: Element, position: number) => {
  viewport.scrollTop = position;
  viewport.dispatchEvent(new Event(MOVED_EVENT));
};

/** Shows one message instead of the thread's end. */
export interface ThreadJump {
  /** Asked again when what it found leaves the page. Only the first time does it uncover words. */
  find: (uncovers?: boolean) => Landing | null;
  /** Gets null when the message isn't in the chat, and nothing has moved for it. */
  onLanded: (landing: Landing | null) => void;
}

interface Anchor {
  find: ThreadJump['find'];
  place: Landing['place'];
  /** From the top of the view. */
  offset: number;
}

const getOffset = (viewport: Element, place: Landing['place']) =>
  place.getBoundingClientRect().top - viewport.getBoundingClientRect().top;

/** A range whose text was drawn anew collapses. */
const isGone = (place: Landing['place']) =>
  place instanceof Range ? place.collapsed : !place.isConnected;

interface FollowLatestOptions {
  rootRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  threadId?: string;
  hasMessages: boolean;
  isDemo: boolean;
  isCovered: boolean;
  isReplying: boolean;
  queuedCount: number;
  jump: ThreadJump | null;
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
  jump,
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
  /** Where the view starts on the page, which bars above it move. */
  const topRef = useRef(0);
  const isPressedRef = useRef(false);
  const heldUntilRef = useRef(0);
  const jumpRef = useRef(jump);
  /** What a jump landed on. It stays where it is until the reader acts. */
  const anchorRef = useRef<Anchor | null>(null);

  useLayoutEffect(() => {
    reducedMotionRef.current = reducedMotion;
    hasMessagesRef.current = hasMessages;
    jumpRef.current = jump;
    if (isReplyingRef.current && !isReplying) {
      repliedAtRef.current = document.hidden ? Infinity : performance.now();
    }
    isReplyingRef.current = isReplying;
  }, [hasMessages, isReplying, jump, reducedMotion]);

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

  const land = useCallback(
    (viewport: HTMLElement, { find, onLanded }: ThreadJump) => {
      const landing = find(true);
      if (landing) {
        const { message, place } = landing;
        stopGlide();
        // A message slides in as its chat opens, and has to be measured where it ends up.
        message.getAnimations().forEach((animation) => animation.finish());
        measure(viewport);
        const top = getOffset(viewport, place);
        const offset = Math.min(
          top - getOffset(viewport, message) + LANDING_GAP_PX,
          heightRef.current * LANDING_SHARE
        );
        moveTo(viewport, viewport.scrollTop + top - offset);
        positionRef.current = viewport.scrollTop;
        // Not `offset`, which is out of reach near the thread's start and end.
        anchorRef.current = { find, place, offset: getOffset(viewport, place) };
        setFollowing(false);
      }
      onLanded(landing);
      return landing !== null;
    },
    [measure, moveTo, setFollowing, stopGlide]
  );

  const keepAnchor = useCallback(
    (viewport: HTMLElement, anchor: Anchor) => {
      if (isGone(anchor.place)) {
        const place = anchor.find()?.place;
        if (!place) {
          anchorRef.current = null;
          return;
        }
        // The words themselves and the block around them are in different places.
        if (place instanceof Range !== anchor.place instanceof Range) {
          anchor.offset = getOffset(viewport, place);
        }
        anchor.place = place;
      }
      moveTo(viewport, viewport.scrollTop + getOffset(viewport, anchor.place) - anchor.offset);
      positionRef.current = viewport.scrollTop;
      setFollowing(false);
    },
    [moveTo, setFollowing]
  );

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
    anchorRef.current = null;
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
      anchorRef.current = null;
      readerChangedContentRef.current = true;
      heldUntilRef.current = performance.now() + INPUT_HOLD_MS;
      if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    };
    const handleWheel = ({ deltaY }: WheelEvent) => {
      anchorRef.current = null;
      if (deltaY < 0) hold();
      else readerChangedContentRef.current = true;
    };

    const handleStopFollowing = () => {
      anchorRef.current = null;
      setFollowing(false);
    };
    const handleMoved = () => {
      anchorRef.current = null;
      positionRef.current = viewport.scrollTop;
    };

    const handleScroll = () => {
      if (!isPlacedRef.current) return;
      // Shorter content pulls the scroll back with it, before the resize callback runs.
      endRef.current = viewport.scrollHeight - viewport.clientHeight;
      // iOS bounces past the end and back up.
      const position = Math.min(viewport.scrollTop, endRef.current);
      const moved = position - positionRef.current;
      if (Math.abs(moved) <= 1) return;

      positionRef.current = position;
      // Find in page and the like. Content that got shorter pulls the view up, to the end.
      if (moved > 0 || endRef.current - position > 1) anchorRef.current = null;
      if (anchorRef.current) return;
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
      const previousEnd = endRef.current;
      const { top } = viewport.getBoundingClientRect();
      const movedDown = top - topRef.current;
      topRef.current = top;
      measure(viewport);
      if (!isPlacedRef.current) return;
      if (!hasMessagesRef.current) {
        positionRef.current = viewport.scrollTop;
        return;
      }
      if (anchorRef.current) {
        const { offset } = anchorRef.current;
        anchorRef.current.offset = Math.max(offset - movedDown, Math.min(offset, LANDING_GAP_PX));
        keepAnchor(viewport, anchorRef.current);
        return;
      }

      const isReplyGrowth =
        isReplyingRef.current || performance.now() - repliedAtRef.current < REPLY_END_GRACE_MS;
      const isReaderGrowth =
        shrunkBy === 0 && !isRewrapped && readerChangedContentRef.current && !isReplyGrowth;

      if (!isFollowingRef.current || isReaderGrowth) {
        // A bar that comes or goes above the thread leaves what is being read where it is.
        if (movedDown !== 0) moveTo(viewport, viewport.scrollTop + movedDown);
        positionRef.current = viewport.scrollTop;
        // Only content getting shorter brings a reader who left back to the end. Code that opens
        // has not grown by a whole pixel yet in its first frame.
        const canFollow = isFollowingRef.current || endRef.current < previousEnd;
        setFollowing(canFollow && endRef.current - positionRef.current <= 1);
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

    const stopTrackingPress = trackPress(root, (isPressed) => {
      isPressedRef.current = isPressed;
    });
    root.addEventListener('pointerdown', hold);
    root.addEventListener('touchstart', hold, { passive: true });
    root.addEventListener('wheel', handleWheel, { passive: true });
    root.addEventListener('keydown', hold);
    viewport.addEventListener(STOP_FOLLOWING_EVENT, handleStopFollowing);
    viewport.addEventListener(MOVED_EVENT, handleMoved);
    viewport.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    resizeObserver.observe(content);
    resizeObserver.observe(viewport);

    return () => {
      stopGlide();
      resizeObserver.disconnect();
      stopTrackingPress();
      root.removeEventListener('pointerdown', hold);
      root.removeEventListener('touchstart', hold);
      root.removeEventListener('wheel', handleWheel);
      root.removeEventListener('keydown', hold);
      viewport.removeEventListener(STOP_FOLLOWING_EVENT, handleStopFollowing);
      viewport.removeEventListener(MOVED_EVENT, handleMoved);
      viewport.removeEventListener('scroll', handleScroll);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    contentRef,
    getViewport,
    glideToEnd,
    isEditingPrompt,
    isHeld,
    keepAnchor,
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
    anchorRef.current = null;
    readerChangedContentRef.current = false;
    if (!isReplyingRef.current) repliedAtRef.current = -Infinity;
    stopGlide();

    const timer = setTimeout(() => {
      const viewport = getViewport();
      if (!viewport) return;
      placedThreadIdRef.current = threadId;
      isPlacedRef.current = true;
      topRef.current = viewport.getBoundingClientRect().top;
      measure(viewport);
      if (jumpRef.current && land(viewport, jumpRef.current)) return;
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
    land,
    measure,
    moveTo,
    placeAtEnd,
    setFollowing,
    stopGlide,
  ]);

  // In the chat that is already open. One being opened is placed above.
  useEffect(() => {
    if (!jump || isCovered || placedThreadIdRef.current !== threadId) return;
    // Not within the effect, where code that is cut short can't open at once.
    const timer = setTimeout(() => {
      const viewport = getViewport();
      if (viewport) land(viewport, jump);
    }, 0);
    return () => clearTimeout(timer);
  }, [getViewport, isCovered, jump, land, threadId]);

  const queuedCountRef = useRef(queuedCount);
  useEffect(() => {
    if (!isReplying) return;
    // A prompt that waited goes out by itself, which is no reason to leave what was jumped to.
    const isFromQueue = queuedCount < queuedCountRef.current;
    if (!anchorRef.current || !isFromQueue) followAgain();
    // Only as a reply starts, before the effect below replaces the count there was.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReplying, followAgain]);

  useEffect(() => {
    if (queuedCount > queuedCountRef.current) followAgain();
    queuedCountRef.current = queuedCount;
  }, [queuedCount, followAgain]);

  return { isDetached, jumpToLatest };
};

export default useFollowLatest;
