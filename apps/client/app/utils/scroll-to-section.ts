const SETTLE_MS = 1500;

/**
 * Scrolls to a section of a panel that has just opened. What loads above it a moment later, such as
 * the form that unlocks saved keys, would push it away, so it is followed until that settles or the
 * person does something.
 */
export const scrollToSection = (section: HTMLElement) => {
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const scroll = () => section.scrollIntoView({ behavior, block: 'start' });
  scroll();
  if (!section.parentElement) return;

  const observer = new ResizeObserver(scroll);
  observer.observe(section.parentElement);
  const done = new AbortController();
  const stop = () => {
    observer.disconnect();
    done.abort();
  };
  for (const type of ['wheel', 'pointerdown', 'keydown']) {
    window.addEventListener(type, stop, { capture: true, passive: true, signal: done.signal });
  }
  setTimeout(stop, SETTLE_MS);
};
