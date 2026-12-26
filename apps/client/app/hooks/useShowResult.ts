import { useEffect, useRef, type RefObject } from 'react';

import { moveThread, stopFollowing } from '@/hooks/useFollowLatest';

const ACTS = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
const GAP_PX = 24;
const TIME_CONSTANT_MS = 90;
/** Charts load after the rest of a result, and make it taller. */
const WATCH_MS = 5000;

/** How far the thread has to move down to show the result, or its start when it is too tall. */
const getDistance = (result: Element, viewport: Element) => {
  const { top, bottom } = result.getBoundingClientRect();
  const view = viewport.getBoundingClientRect();
  return Math.max(0, Math.min(top - GAP_PX - view.top, bottom + GAP_PX - view.bottom));
};

/**
 * Brings what Run shows into view once it is there. It gives up at the first press, key or scroll
 * after the press on Run, so it never moves the page under someone. Call what it returns on that press.
 */
const useShowResult = (
  blockRef: RefObject<HTMLElement | null>,
  resultRef: RefObject<HTMLElement | null>,
  hasResult: boolean
) => {
  const pressRef = useRef<{ viewport: Element; position: number; acted: AbortController }>(null);
  useEffect(() => () => pressRef.current?.acted.abort(), []);

  useEffect(() => {
    const press = pressRef.current;
    if (!hasResult || !press) return;
    const { viewport, acted } = press;
    const isInstant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let { position } = press;
    let hasMoved = false;
    let frame = 0;
    let startedAt: number | undefined;
    let last = 0;
    let height = viewport.scrollHeight;

    const step = (now: number) => {
      const result = resultRef.current;
      startedAt ??= now;
      // A chart taking its placeholder's place makes the page shorter for a moment, and the browser
      // then pulls the scroll back. That isn't someone scrolling.
      if (viewport.scrollHeight !== height) position = viewport.scrollTop;
      height = viewport.scrollHeight;
      const hasScrolled = Math.abs(viewport.scrollTop - position) > 1;
      if (!result || acted.signal.aborted || hasScrolled || now - startedAt > WATCH_MS) {
        acted.abort();
        return;
      }
      const distance = getDistance(result, viewport);
      if (distance >= 1) {
        if (!hasMoved) stopFollowing(viewport);
        hasMoved = true;
        const share = isInstant ? 1 : 1 - Math.exp(-(now - (last || now - 16)) / TIME_CONSTANT_MS);
        moveThread(viewport, position + Math.ceil(distance * share));
        // Browsers round it, and stop at the end.
        position = viewport.scrollTop;
      } else if (hasMoved) {
        hasMoved = false;
        // Again, so the button that jumps to the end knows where the view is now.
        stopFollowing(viewport);
      }
      last = now;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [hasResult, resultRef]);

  return () => {
    pressRef.current?.acted.abort();
    const viewport = blockRef.current?.closest('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;
    const acted = new AbortController();
    for (const act of ACTS) {
      window.addEventListener(act, () => acted.abort(), {
        capture: true,
        passive: true,
        signal: acted.signal,
      });
    }
    pressRef.current = { viewport, position: viewport.scrollTop, acted };
  };
};

export default useShowResult;
