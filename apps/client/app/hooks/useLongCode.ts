import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { moveThread, stopFollowing } from '@/hooks/useFollowLatest';
import { UNCOVER_EVENT } from '@/utils/message-landing';

/** A longer block is cut to `CAPPED_LINES` and a half, whose cut line shows there is more. */
const MAX_FULL_LINES = 25;
const CAPPED_LINES = 15;
/** The top padding, then 25px a line as rendered. */
export const CAPPED_CODE_HEIGHT = `${1 + ((CAPPED_LINES + 0.5) * 25) / 16}rem`;
// On the code rather than over the panel, so it never covers the horizontal scrollbar.
export const CAPPED_CODE_MASK = `linear-gradient(#000 calc(${CAPPED_CODE_HEIGHT} - 3rem), rgb(0 0 0 / var(--code-rest)) ${CAPPED_CODE_HEIGHT})`;

/** Brings the first lines in where the last ones were. Fading the block itself is slow in Safari. */
const ENTER_MASK = `linear-gradient(rgb(0 0 0 / var(--code-rest)) calc(${CAPPED_CODE_HEIGHT} - 3rem), transparent ${CAPPED_CODE_HEIGHT})`;

// As `.collapse-content` in app.css.
const OPEN_MS = 200;
const CLOSE_MS = 160;

/** Cuts long code short until the reader asks for all of it. `panelRef` is the box that is cut. */
const useLongCode = (lineCount: number, isWriting: boolean) => {
  // While the code is being written it stops growing at the capped height, so it never has to shrink.
  const isLong = lineCount > (isWriting ? CAPPED_LINES : MAX_FULL_LINES);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isGliding, setIsGliding] = useState(false);
  const isCapped = isLong && !isExpanded;
  const panelRef = useRef<HTMLDivElement>(null);
  const stopGlideRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopGlideRef.current?.(), []);

  const getViewport = () => panelRef.current?.closest('[data-slot="scroll-area-viewport"]');

  const toggle = () => {
    const panel = panelRef.current;
    const block = panel?.closest('figure');
    if (!panel || !block) return;
    const opens = !isExpanded;
    const viewport = getViewport();
    // Code still being written is followed as it grows; finished code is there to be read.
    if (viewport && opens && !isWriting) stopFollowing(viewport);

    const view = viewport?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const { top, bottom, height: from } = panel.getBoundingClientRect();
    const scrolledTo = viewport?.scrollTop ?? 0;
    const blockTop = block.getBoundingClientRect().top;
    // With the block's top out of view, closing keeps the button and the text after it in place.
    const isPinned = !opens && blockTop < view.top;

    const isInstant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stopGlideRef.current?.();
    flushSync(() => {
      setIsExpanded(opens);
      setIsGliding(!isInstant);
    });
    const to = panel.getBoundingClientRect().height;

    // Only what is on screen glides. The rest changes at once, out of sight.
    let start = from;
    let end = to;
    if (opens) {
      end = Math.min(to, Math.max(from, view.bottom - top));
    } else {
      const visible = isPinned ? bottom - view.top - (top - blockTop) : view.bottom - top;
      start = Math.max(to, Math.min(from, visible));
    }

    // From where it was, as the browser may have pulled the scroll back when the code got shorter.
    const keepButtonInPlace = () => {
      if (!isPinned || !viewport) return;
      const shrunkBy = Math.round(from - panel.getBoundingClientRect().height);
      moveThread(viewport, scrolledTo - shrunkBy);
    };

    if (isInstant) {
      keepButtonInPlace();
      return;
    }

    const easing = getComputedStyle(panel).getPropertyValue('--ease-out').trim() || 'ease-out';
    const timing = { duration: opens ? OPEN_MS : CLOSE_MS, easing };
    const glide = panel.animate({ height: [`${start}px`, `${end}px`] }, timing);
    const mask = isPinned ? ENTER_MASK : CAPPED_CODE_MASK;
    const fade = panel.firstElementChild?.animate(
      { '--code-rest': opens || isPinned ? [0, 1] : [1, 0], maskImage: [mask, mask] },
      timing
    );
    let frame = 0;
    const step = () => {
      keepButtonInPlace();
      frame = requestAnimationFrame(step);
    };
    step();
    const stop = () => {
      cancelAnimationFrame(frame);
      glide.cancel();
      fade?.cancel();
      stopGlideRef.current = null;
    };
    stopGlideRef.current = stop;
    glide.onfinish = () => {
      stop();
      keepButtonInPlace();
      setIsGliding(false);
    };
  };

  const openAtOnce = () => {
    stopGlideRef.current?.();
    flushSync(() => {
      setIsExpanded(true);
      setIsGliding(false);
    });
  };

  /** Opens the code at once, moving the thread so what was found stays in view. */
  const reveal = (distance: number) => {
    const viewport = getViewport();
    if (viewport) stopFollowing(viewport);
    openAtOnce();
    if (viewport) moveThread(viewport, viewport.scrollTop + distance);
  };

  // Find in page and dragging a selection can scroll the cut code, which nothing else can.
  const revealScrolled = () => {
    const distance = panelRef.current?.scrollTop ?? 0;
    if (isCapped && distance > 0) reveal(distance);
  };

  // Firefox selects what it finds without scrolling the cut code to it.
  useEffect(() => {
    if (!isCapped) return;
    const revealSelected = () => {
      const panel = panelRef.current;
      const selection = document.getSelection();
      if (!panel || !selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!panel.contains(range.commonAncestorContainer)) return;
      const { top } = range.getBoundingClientRect();
      if (top < panel.getBoundingClientRect().bottom) return;
      const view = getViewport()?.getBoundingClientRect();
      reveal(view ? top - (view.top + view.height / 2) : 0);
    };
    document.addEventListener('selectionchange', revealSelected);
    return () => document.removeEventListener('selectionchange', revealSelected);
  }, [isCapped]);

  // A chat opened at a line that is cut off, which then brings the line into view itself. It can ask
  // as soon as the code is drawn, before an effect would listen.
  useLayoutEffect(() => {
    if (!isCapped) return;
    const uncover = (event: Event) => {
      if (!(event.target instanceof Node) || !panelRef.current?.contains(event.target)) return;
      event.preventDefault();
      openAtOnce();
    };
    document.addEventListener(UNCOVER_EVENT, uncover);
    return () => document.removeEventListener(UNCOVER_EVENT, uncover);
  }, [isCapped]);

  return { panelRef, isLong, isExpanded, isCapped, isGliding, toggle, revealScrolled };
};

export default useLongCode;
