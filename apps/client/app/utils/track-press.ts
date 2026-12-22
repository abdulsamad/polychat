/**
 * Reports when a finger or the main mouse button goes down in `element`, and when the last one is
 * lifted. Returns a function that stops it.
 */
export const trackPress = (element: HTMLElement, onChange: (isPressed: boolean) => void) => {
  const touchIds = new Set<number>();
  let touchListeners = new AbortController();

  const release = () => {
    touchIds.clear();
    touchListeners.abort();
    touchListeners = new AbortController();
    onChange(false);
  };
  const handlePointerDown = ({ pointerType, button, ctrlKey, target }: PointerEvent) => {
    // Other buttons may open the browser's menu, and a native scrollbar (the element itself) may
    // take the pointer: either can swallow the release.
    if (pointerType !== 'touch' && button === 0 && !ctrlKey && target !== element) onChange(true);
  };
  // A touch's pointer is cancelled as soon as it scrolls, with the finger still down.
  const handlePointerEnd = ({ pointerType }: PointerEvent) => {
    if (pointerType !== 'touch') release();
  };
  const handleTouchEnd = (event: Event) => {
    for (const { identifier } of Array.from((event as TouchEvent).changedTouches)) {
      touchIds.delete(identifier);
    }
    if (!touchIds.size) release();
  };
  const handleTouchStart = ({ target, changedTouches }: TouchEvent) => {
    for (const touch of Array.from(changedTouches)) {
      if (touch.target === target) touchIds.add(touch.identifier);
    }
    // Not on the window: a streaming reply may replace the target, and its events stop there.
    const { signal } = touchListeners;
    target?.addEventListener('touchend', handleTouchEnd, { signal });
    target?.addEventListener('touchcancel', handleTouchEnd, { signal });
    onChange(true);
  };

  const listeners = new AbortController();
  const { signal } = listeners;
  element.addEventListener('pointerdown', handlePointerDown, { signal });
  element.addEventListener('touchstart', handleTouchStart, { signal, passive: true });
  window.addEventListener('pointerup', handlePointerEnd, { signal });
  window.addEventListener('pointercancel', handlePointerEnd, { signal });
  window.addEventListener('blur', release, { signal });

  return () => {
    listeners.abort();
    touchListeners.abort();
  };
};
