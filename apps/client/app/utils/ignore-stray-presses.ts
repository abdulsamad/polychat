const PRESS_EVENTS = ['keydown', 'pointerdown', 'mousedown', 'click'] as const;
const GRACE = 500;
// A press that began in time ends, or starts to repeat, within this.
const PRESS_LENGTH = 300;

/**
 * Ignores Enter and presses until shortly after `field` has left the page. For a form that
 * completes by itself: the Enter or tap meant for it would otherwise reach what is behind it, such
 * as Send. Typing anything else once the field is gone ends it early.
 */
export const ignoreStrayPresses = (field: Element | null) => {
  let end = Infinity;

  const stop = () => {
    window.clearInterval(timer);
    for (const type of PRESS_EVENTS) window.removeEventListener(type, ignore, true);
  };
  const ignore = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key !== 'Enter') {
      if (!field?.isConnected && event.key.length === 1) stop();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'pointerdown') end = Math.max(end, performance.now() + PRESS_LENGTH);
  };
  const timer = window.setInterval(() => {
    if (field?.isConnected) return;
    if (end === Infinity) end = performance.now() + GRACE;
    else if (performance.now() >= end) stop();
  }, 50);

  for (const type of PRESS_EVENTS) window.addEventListener(type, ignore, true);
};
