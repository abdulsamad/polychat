import { useCallback, useEffect, useRef, type RefObject } from 'react';

const SLIDE: KeyframeAnimationOptions = {
  duration: 280,
  easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
};
const FADE: KeyframeAnimationOptions = { duration: 150, easing: 'ease-out' };

const slideX = (x: number) => ({ transform: `translateX(${x}px)` });

/**
 * Slides one view out while the next pushes in behind it, inside a scrolling box that glides to its
 * new height. The next view is
 * the real one from the start, so focus and clicks never wait: only a picture of the old one leaves.
 * Turned back halfway, both go on from where they are.
 */
const useViewSlide = (
  boxRef: RefObject<HTMLElement | null>,
  viewRef: RefObject<HTMLElement | null>
) => {
  const leavingRef = useRef<{ layer: HTMLElement; x: number; height: number } | null>(null);
  const layerRef = useRef<HTMLElement | null>(null);
  const growthRef = useRef<Animation | null>(null);

  useEffect(() => () => layerRef.current?.remove(), []);

  /** Call before the view changes. */
  const capture = useCallback(() => {
    const box = boxRef.current;
    const view = viewRef.current;
    leavingRef.current = null;
    if (!box || !view) return;
    const boxRect = box.getBoundingClientRect();
    const rect = view.getBoundingClientRect();
    const picture = view.cloneNode(true) as HTMLElement;
    // Still growing, it would be too short for the next view to scroll to its place.
    growthRef.current?.cancel();
    for (const animation of view.getAnimations()) animation.cancel();
    const restLeft = view.getBoundingClientRect().left;
    Object.assign(picture.style, {
      position: 'absolute',
      top: `${rect.top - boxRect.top}px`,
      left: `${restLeft - boxRect.left}px`,
      width: `${rect.width}px`,
    });
    const layer = document.createElement('div');
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    layer.className = 'pointer-events-none absolute inset-x-0 overflow-hidden';
    layer.append(picture);
    leavingRef.current = { layer, x: rect.left - restLeft, height: boxRect.height };
  }, [boxRef, viewRef]);

  /** Call once the next view is in place and scrolled to where it starts. */
  const play = useCallback(
    (direction: 'forward' | 'back') => {
      const box = boxRef.current;
      const view = viewRef.current;
      const leaving = leavingRef.current;
      leavingRef.current = null;
      layerRef.current?.remove();
      layerRef.current = null;
      if (!box || !view || !leaving) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        view.animate({ opacity: [0, 1] }, FADE);
        return;
      }

      const { layer, x, height } = leaving;
      const { offsetHeight } = box;
      const heights = { height: [`${height}px`, `${offsetHeight}px`] };
      if (Math.abs(offsetHeight - height) > 1) {
        // A page that fits once the box has its height gets no scrollbar on the way there.
        const fits = box.scrollHeight <= box.clientHeight;
        growthRef.current = box.animate(
          fits ? { ...heights, overflowY: ['hidden', 'hidden'] } : heights,
          SLIDE
        );
      }
      const width = direction === 'forward' ? box.clientWidth : -box.clientWidth;
      layer.style.top = `${box.scrollTop}px`;
      layer.style.height = `${offsetHeight}px`;
      box.append(layer);
      layerRef.current = layer;
      layer.animate(heights, SLIDE);
      view.animate([slideX(x + width), slideX(0)], SLIDE);
      const exit = layer.firstElementChild?.animate([slideX(x), slideX(-width)], {
        ...SLIDE,
        fill: 'forwards',
      });
      if (exit) exit.onfinish = () => layer.remove();
    },
    [boxRef, viewRef]
  );

  return { capture, play };
};

export default useViewSlide;
