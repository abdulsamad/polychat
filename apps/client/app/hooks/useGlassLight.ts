import { useEffect } from 'react';

const LIT = '.glass-light, .composer-place';

/** Moves the light on glass (`glass-light` in `app.css`) to where the mouse is over it. */
const useGlassLight = () => {
  useEffect(() => {
    const isStill = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last: PointerEvent;

    const move = () => {
      frame = 0;
      const host = (last.target as Element | null)?.closest?.(LIT);
      // The composer's glass is a layer of its own, behind what is typed.
      const glass = host?.querySelector<HTMLElement>(':scope > .composer-frame') ?? host;
      if (!(glass instanceof HTMLElement)) return;
      const { left, top } = glass.getBoundingClientRect();
      glass.style.setProperty('--light-x', `${Math.round(last.clientX - left)}px`);
      glass.style.setProperty('--light-y', `${Math.round(last.clientY - top)}px`);
    };
    const follow = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || isStill.matches) return;
      last = event;
      frame ||= requestAnimationFrame(move);
    };

    window.addEventListener('pointermove', follow, { passive: true });
    return () => {
      window.removeEventListener('pointermove', follow);
      cancelAnimationFrame(frame);
    };
  }, []);
};

export default useGlassLight;
