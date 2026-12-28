import { useEffect, useRef, type RefObject } from 'react';

interface Point {
  x: number;
  y: number;
}

interface PinchHandlers {
  /** Two fingers are down, with this point between them. Points count from the element's corner. */
  onStart: (middle: Point) => void;
  /** How far apart they are now, as a share of how far they were, and the point between them. */
  onPinch: (ratio: number, middle: Point) => void;
  onDoubleTap?: (at: Point) => void;
}

const TAP_MS = 300;
const TAP_SLOP = 10;
const TAP_DISTANCE = 32;

/**
 * A pinch over something that scrolls. The browser's own does nothing in a bottom sheet, where vaul
 * turns it off, and elsewhere it would zoom the whole page. Give the element `touch-pan-x
 * touch-pan-y`, so that one finger still scrolls it.
 */
export const usePinch = (region: RefObject<HTMLElement | null>, handlers: PinchHandlers) => {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    const element = region.current;
    if (!element) return;
    let apart = 0;
    let press: (Point & { time: number }) | undefined;
    let tap: (Point & { time: number }) | undefined;
    const isNoDrag = element.hasAttribute('data-vaul-no-drag');

    const toPoint = ({ clientX, clientY }: Touch): Point => {
      const { left, top } = element.getBoundingClientRect();
      return { x: clientX - left, y: clientY - top };
    };
    const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
    const getTwo = ({ touches }: TouchEvent) => {
      const [a, b] = [toPoint(touches[0]), toPoint(touches[1])];
      return {
        apart: Math.max(1, distance(a, b)),
        middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 1) {
        press = { ...toPoint(event.touches[0]), time: event.timeStamp };
        return;
      }
      press = undefined;
      tap = undefined;
      if (event.touches.length !== 2) return;
      const two = getTwo(event);
      apart = two.apart;
      // Two fingers never pull the bottom sheet down.
      element.setAttribute('data-vaul-no-drag', '');
      latest.current.onStart(two.middle);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (press && distance(toPoint(event.touches[0]), press) > TAP_SLOP) press = undefined;
      if (event.touches.length !== 2 || !apart) return;
      if (event.cancelable) event.preventDefault();
      const two = getTwo(event);
      latest.current.onPinch(two.apart / apart, two.middle);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) apart = 0;
      if (event.touches.length) return;
      if (!isNoDrag) element.removeAttribute('data-vaul-no-drag');
      const isTap = press && event.timeStamp - press.time < TAP_MS;
      if (!isTap || event.type === 'touchcancel') {
        tap = undefined;
        return;
      }
      const at = { ...press!, time: event.timeStamp };
      const isDouble = tap && at.time - tap.time < TAP_MS && distance(at, tap) < TAP_DISTANCE;
      tap = isDouble ? undefined : at;
      if (isDouble) latest.current.onDoubleTap?.({ x: at.x, y: at.y });
    };

    // Not passive, or the browser would scroll under the pinch.
    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', onTouchEnd);
    element.addEventListener('touchcancel', onTouchEnd);
    return () => {
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [region]);
};
