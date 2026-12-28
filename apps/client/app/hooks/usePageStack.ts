import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react';

/** How stiff the glide is. Without bounce, also the most speed per page left that won't overshoot. */
const PULL = 18.7;
/** Not `bounce` and `visualDuration`: with those Motion ignores the speed it is given. */
const SPRING = { type: 'spring', stiffness: PULL ** 2, damping: 2 * PULL, mass: 1 } as const;
/** The share of that speed a button starts with, so the page answers the press at once. */
const BUTTON_PUSH = 0.8;
/** Before this many pixels a touch may still turn out to be a tap or a scroll. */
const SLOP = 10;
/** Browsers and phones keep the screen's edge for their own back swipe. */
const SCREEN_EDGE = 24;
/** How far, in seconds of its speed, a released page would drift on. */
const DRIFT = 0.5;
/** The speed at the end is that of the last moves, in milliseconds. A finger that rests has none. */
const RECENT = 100;

interface Swipe {
  pointerId: number;
  x: number;
  y: number;
  /** Set once it is a swipe: where the pages were then. */
  from?: number;
  trail: { x: number; time: number }[];
}

/**
 * Moves pages that lie side by side in a box, each a child of it in order. All follows from
 * `position`, the index of the page in view: the buttons and a finger move the same value, so either
 * can take over from the other halfway, and the box's height goes with it.
 */
const usePageStack = ({
  depth,
  onBack,
  onSettle,
}: {
  /** The index of the open page. */
  depth: number;
  onBack: () => void;
  /** Nothing moves any more, so pages after the open one can go. */
  onSettle: () => void;
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const position = useMotionValue(depth);
  const depthRef = useRef(depth);
  const heightsRef = useRef<number[] | null>(null);
  const swipeRef = useRef<Swipe | null>(null);
  /** The speed a swipe hands to the glide that ends it. */
  const pushRef = useRef<number | undefined>(undefined);
  const isReduced = useReducedMotion();

  const fitHeight = (at: number) => {
    const box = boxRef.current;
    const heights = heightsRef.current;
    if (!box || !heights) return;
    const below = heights[Math.floor(at)] ?? 0;
    const above = heights[Math.ceil(at)] ?? below;
    box.style.height = `${below + (above - below) * (at - Math.floor(at))}px`;
  };
  useMotionValueEvent(position, 'change', fitHeight);

  const measure = () => {
    heightsRef.current = Array.from(
      boxRef.current?.children ?? [],
      (page) => (page as HTMLElement).offsetHeight
    );
    fitHeight(position.get());
  };

  const settle = (target: number, speed: number) => {
    const finish = () => {
      heightsRef.current = null;
      if (boxRef.current) boxRef.current.style.height = '';
      onSettle();
    };
    if (isReduced) {
      position.jump(target);
      finish();
      return;
    }
    const most = PULL * Math.abs(target - position.get());
    animate(position, target, {
      ...SPRING,
      restDelta: 0.001,
      velocity: Math.max(-most, Math.min(most, speed)),
      onComplete: finish,
    });
  };

  useLayoutEffect(() => {
    if (depthRef.current === depth) return;
    depthRef.current = depth;
    swipeRef.current = null;
    measure();
    const push = BUTTON_PUSH * PULL * (depth - position.get());
    settle(depth, pushRef.current ?? (position.isAnimating() ? position.getVelocity() : push));
    pushRef.current = undefined;
    if (isReduced) {
      boxRef.current?.children[depth]?.animate(
        { opacity: [0, 1] },
        { duration: 150, easing: 'ease-out' }
      );
    }
  });

  const release = (event: PointerEvent, isCancelled: boolean) => {
    const swipe = swipeRef.current;
    if (swipe?.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    if (swipe.from === undefined) return;
    // Not the speed Motion measures: a flick is over in too few frames for it.
    const first = swipe.trail.find(({ time }) => event.timeStamp - time < RECENT);
    const last = swipe.trail[swipe.trail.length - 1];
    const seconds = first ? (last.time - first.time) / 1000 : 0;
    const speed =
      first && seconds ? (first.x - last.x) / (boxRef.current?.clientWidth || 1) / seconds : 0;
    if (!isCancelled && position.get() + speed * DRIFT < depth - 0.5) {
      pushRef.current = speed;
      onBack();
    } else settle(depth, isCancelled ? 0 : speed);
  };

  return {
    boxRef,
    position,
    /** For what is around the box. It needs `touch-action: pan-y`, and so does each page. */
    swipeHandlers: {
      onPointerDown: (event: PointerEvent) => {
        if (!event.isPrimary) return;
        const { pointerType, pointerId, clientX: x, clientY: y, timeStamp: time } = event;
        const isSwipe =
          pointerType === 'touch' &&
          depth > 0 &&
          x > SCREEN_EDGE &&
          x < window.innerWidth - SCREEN_EDGE;
        swipeRef.current = isSwipe ? { pointerId, x, y, trail: [{ x, time }] } : null;
      },
      onPointerMove: (event: PointerEvent) => {
        const swipe = swipeRef.current;
        if (swipe?.pointerId !== event.pointerId) return;
        swipe.trail.push({ x: event.clientX, time: event.timeStamp });
        const x = event.clientX - swipe.x;
        const y = Math.abs(event.clientY - swipe.y);
        if (swipe.from === undefined) {
          if (Math.max(Math.abs(x), y) < SLOP) {
            // The drawer closes on a flick that started a little downwards, once it has moved.
            event.stopPropagation();
            return;
          }
          if (x <= y) {
            swipeRef.current = null;
            return;
          }
          // Its page can go while it is held, and the end of the swipe with it.
          boxRef.current?.setPointerCapture(event.pointerId);
          position.stop();
          Object.assign(swipe, { from: position.get(), x: event.clientX });
          measure();
        }
        // The drawer would follow the finger down as well.
        event.stopPropagation();
        const from = swipe.from ?? position.get();
        const moved = (event.clientX - swipe.x) / (boxRef.current?.clientWidth || 1);
        position.set(Math.max(depth - 1, Math.min(from, from - moved)));
      },
      onPointerUp: (event: PointerEvent) => release(event, false),
      onPointerCancel: (event: PointerEvent) => release(event, true),
    },
  };
};

export default usePageStack;
