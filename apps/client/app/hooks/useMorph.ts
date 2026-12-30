import { useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

import type { SLIDE } from '@/utils/swap-motion';

/**
 * Has a shell follow the width of what is in it, smoothly when that changes with `figures`. The
 * content has its new width at once and is cut to the shell on the way.
 */
export const useMorph = (
  figures: string,
  { duration, ease }: typeof SLIDE,
  /** Where the shell grows from. */
  from: 'center' | 'left' = 'center'
) => {
  const shellRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const isStill = useReducedMotion();
  const lastRef = useRef(figures);
  const easing = `cubic-bezier(${ease.join()})`;

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const content = contentRef.current;
    if (!shell || !content) return;
    const isChange = lastRef.current !== figures;
    lastRef.current = figures;
    const before = shell.offsetWidth;
    const fit = () => {
      shell.style.width = `${content.offsetWidth}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(content);

    const cut = content.offsetWidth - before;
    if (isChange && !isStill && cut) {
      for (const element of [shell, content]) {
        element.getAnimations().forEach((each) => each.id === 'morph' && each.cancel());
      }
      const timing = { id: 'morph', duration: duration * 1000, easing };
      // Without an end it goes to the width above, also when that changes on the way.
      shell.animate([{ width: `${before}px`, offset: 0 }], timing);
      const sides = from === 'center' ? `0 ${cut / 2}px` : `0 ${cut}px 0 0`;
      content.animate({ clipPath: [`inset(${sides} round 99px)`, 'inset(0 round 99px)'] }, timing);
    }
    return () => observer.disconnect();
  }, [figures, duration, easing, from, isStill]);

  return { shellRef, contentRef };
};
