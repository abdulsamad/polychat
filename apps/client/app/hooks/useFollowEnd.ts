import { useEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import { glideStep, startGlide } from '@/utils/scroll-glide';
import { trackPress } from '@/utils/track-press';

/** This close to the end counts as being there. */
const NEAR_END_PX = 24;

/**
 * Glides a small scroll box to the end of its growing content, until the reader scrolls up. The
 * thread has its own (`useFollowLatest`).
 */
const useFollowEnd = (
  boxRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  startsAtEnd: boolean
) => {
  const reducedMotion = useReducedMotion();
  const startsAtEndRef = useRef(startsAtEnd);

  useEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;

    let isFollowing = startsAtEndRef.current;
    let isPressed = false;
    let frame: number | null = null;
    let frameTime = 0;
    const getEnd = () => box.scrollHeight - box.clientHeight;
    let end = getEnd();
    if (isFollowing) box.scrollTop = end;
    // Kept here, as browsers may round `scrollTop`.
    let glide = startGlide(box.scrollTop, end);

    const step = (now: number) => {
      frame = null;
      if (!isFollowing || isPressed) return;
      const elapsed = Math.max(0, now - frameTime);
      frameTime = now;
      glide = reducedMotion
        ? startGlide(end, end)
        : glideStep(glide, end, elapsed, box.clientHeight);
      box.scrollTop = glide.position;
      if (glide.position !== end) frame = requestAnimationFrame(step);
    };
    const follow = () => {
      if (frame !== null || !isFollowing || isPressed || glide.position === end) return;
      glide = startGlide(box.scrollTop, end);
      frameTime = performance.now() - 16;
      frame = requestAnimationFrame(step);
    };

    const handleScroll = () => {
      // Rewrapped text can shorten the box, and the browser then scrolls it back to its new end.
      end = getEnd();
      // iOS bounces past the end and back up.
      const position = Math.min(box.scrollTop, end);
      const moved = position - glide.position;
      if (Math.abs(moved) <= 1) return;
      glide = { ...glide, position };
      if (moved < 0 && end - position > 1) isFollowing = false;
      else if (end - position <= NEAR_END_PX) isFollowing = true;
    };
    const stop = () => {
      if (box.scrollTop > 0) isFollowing = false;
    };
    const handleWheel = ({ deltaY }: WheelEvent) => {
      if (deltaY < 0) stop();
    };
    const handleKeyDown = ({ key }: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(key)) stop();
    };

    const observer = new ResizeObserver(() => {
      end = getEnd();
      follow();
    });
    observer.observe(content);
    observer.observe(box);
    const listeners = new AbortController();
    const options = { signal: listeners.signal, passive: true };
    box.addEventListener('scroll', handleScroll, options);
    box.addEventListener('wheel', handleWheel, options);
    box.addEventListener('keydown', handleKeyDown, options);
    const stopTrackingPress = trackPress(box, (pressed) => {
      isPressed = pressed;
      if (!pressed) follow();
    });

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      listeners.abort();
      stopTrackingPress();
    };
  }, [boxRef, contentRef, reducedMotion]);
};

export default useFollowEnd;
