import { useCallback, useRef, type DragEvent, type MouseEvent, type PointerEvent } from 'react';

/** Movement before a press becomes a drag, so a slightly shaky click still opens the item. */
const DRAG_THRESHOLD_PX = 8;
/** Apple's scroll deceleration, used to project where a flick would come to rest. */
const DECELERATION_RATE = 0.998;

const project = (velocityPxPerSecond: number) =>
  ((velocityPxPerSecond / 1000) * DECELERATION_RATE) / (1 - DECELERATION_RATE);

/**
 * Lets a mouse or pen drag a horizontal scroller the way a finger swipes it: the content follows
 * the pointer 1:1, keeps its momentum on release and settles on a snap point. Touch is left to
 * the browser, which already scrolls natively. A drag never counts as a click on the item under it.
 */
const useDragScroll = <T extends HTMLElement>() => {
  const ref = useRef<T>(null);
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    dragging: boolean;
    samples: Array<{ x: number; time: number }>;
  } | null>(null);
  const suppressClick = useRef(false);

  const onPointerDown = useCallback((event: PointerEvent<T>) => {
    const element = ref.current;
    suppressClick.current = false;
    if (!element || event.pointerType === 'touch' || event.button !== 0) return;
    if (element.scrollWidth <= element.clientWidth) return;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: element.scrollLeft,
      dragging: false,
      samples: [{ x: event.clientX, time: event.timeStamp }],
    };
  }, []);

  const onPointerMove = useCallback((event: PointerEvent<T>) => {
    const element = ref.current;
    const state = drag.current;
    if (!element || !state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    if (!state.dragging) {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      state.dragging = true;
      // Snapping would fight the pointer, so it waits until the release.
      element.dataset.dragging = 'true';
      element.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    element.scrollLeft = state.startScroll - dx;
    state.samples = [...state.samples, { x: event.clientX, time: event.timeStamp }].filter(
      ({ time }) => event.timeStamp - time <= 100
    );
  }, []);

  const finish = useCallback((event: PointerEvent<T>) => {
    const element = ref.current;
    const state = drag.current;
    if (!element || !state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!state.dragging) return;
    suppressClick.current = true;
    // The click that ends a drag arrives right after this; a drag that ends elsewhere has none.
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    delete element.dataset.dragging;
    const [first] = state.samples;
    const elapsed = event.timeStamp - first.time;
    const velocity = elapsed > 0 ? ((event.clientX - first.x) / elapsed) * 1000 : 0;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The browser snaps the projected resting point to the nearest item.
    element.scrollBy({ left: -project(velocity), behavior: reduceMotion ? 'auto' : 'smooth' });
  }, []);

  /** Swallows the click that ends a drag, so dragging across a thumbnail does not open it. */
  const onClickCapture = useCallback((event: MouseEvent<T>) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  /** Images would start the browser's own drag and take the pointer away. */
  const onDragStart = useCallback((event: DragEvent<T>) => event.preventDefault(), []);

  return {
    ref,
    onPointerDown,
    onPointerMove,
    onPointerUp: finish,
    onPointerCancel: finish,
    onClickCapture,
    onDragStart,
  };
};

export default useDragScroll;
