import { useEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';

import { glideStep, startGlide } from '@/utils/scroll-glide';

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
      // iOS bounces past the end and back up.
      const position = Math.min(box.scrollTop, end);
      const moved = position - glide.position;
      if (Math.abs(moved) <= 1) return;
      glide = { ...glide, position };
      if (moved < 0) isFollowing = false;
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
    const release = () => {
      isPressed = false;
      follow();
    };
    const handlePointerDown = ({ pointerType, button, ctrlKey, target }: PointerEvent) => {
      // On the box itself it is the scrollbar, whose release may never be reported.
      if (pointerType !== 'touch' && button === 0 && !ctrlKey && target !== box) isPressed = true;
    };
    const handlePointerEnd = ({ pointerType }: PointerEvent) => {
      // A touch's pointer is cancelled as soon as it scrolls, with the finger still down.
      if (pointerType !== 'touch') release();
    };
    const handleTouchEnd = ({ touches }: TouchEvent) => {
      if (!touches.length) release();
    };
    const handleTouchStart = ({ target }: TouchEvent) => {
      isPressed = true;
      // Not on the box: a streamed word may be replaced, and its events stop there.
      target?.addEventListener('touchend', handleTouchEnd as EventListener, { once: true });
      target?.addEventListener('touchcancel', handleTouchEnd as EventListener, { once: true });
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
    box.addEventListener('pointerdown', handlePointerDown, options);
    box.addEventListener('touchstart', handleTouchStart, options);
    window.addEventListener('pointerup', handlePointerEnd, options);
    window.addEventListener('pointercancel', handlePointerEnd, options);
    window.addEventListener('blur', release, options);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      listeners.abort();
    };
  }, [boxRef, contentRef, reducedMotion]);
};

export default useFollowEnd;
