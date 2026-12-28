import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

import { cn } from '@/utils';
import type { CropRect } from '@/utils/crop-rect';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampToEdges,
  clampView,
  doubleTapScale,
  fillView,
  fitView,
  lowestZoom,
  rubberband,
  stepZoom,
  wheelZoomFactor,
  zoomAround,
  type Box,
  type Point,
  type Size,
  type ZoomView,
} from '@/utils/zoom-view';

/** Safari's trackpad pinch, which arrives as gesture events rather than wheel events. */
interface GestureLikeEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** A press that moves less than this is a tap, not a drag. */
const TAP_SLOP = 8;
/** Two taps this close in time and place are a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DISTANCE = 32;
/** How far a photo has to be pulled past its edge to go to the next one, or flicked. */
const SWIPE_DISTANCE = 72;
const FLICK_DISTANCE = 12;
const FLICK_SPEED = 0.3; // px per ms
/** Past this zoom a photo shows its pixels as squares, to inspect them, instead of a blur. */
const PIXEL_ZOOM = 4;

export interface ZoomControls {
  isReady: boolean;
  percent: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  actualSize: () => void;
  fit: () => void;
  fill: () => void;
  /** Where the shown content sits, in the viewer's pixels. */
  contentRect?: Box;
}

interface ZoomableImageProps {
  src: string;
  alt: string;
  /** The image's own size; read from the image when unknown. */
  width?: number;
  height?: number;
  /** Degrees, in quarter turns. */
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** A CSS filter, applied to the image only. */
  filter?: string;
  /** Space kept around the content when fitted. */
  padding?: number;
  /** Space kept free above and below fitted content, for controls drawn over it. */
  insetTop?: number;
  insetBottom?: number;
  /** The part of the image to show, as it is shown (turned and flipped). */
  crop?: CropRect;
  /** Holds the image still and fitted, while something else is drawn over it. */
  locked?: boolean;
  /** Asks for the next (1) or previous (-1) image; true when there is one. */
  onSwipe?: (direction: 1 | -1) => void;
  /** Whether there is an image that way, so a drag toward it follows the finger fully. */
  canSwipe?: (direction: 1 | -1) => boolean;
  /**
   * `canvas` (a diagram) may be pushed around until a strip of it is left; `edges` (a photo) never
   * shows the stage past its edges, resists being pulled further and never zooms below fitted.
   */
  bounds?: 'canvas' | 'edges';
  /** Takes focus when shown, as when another image replaces the one that had it. */
  autoFocus?: boolean;
  /** Names the pannable area for screen readers, with its keys. */
  label: string;
  className?: string;
  viewportClassName?: string;
  imageClassName?: string;
  onLoad?: (size: Size) => void;
  onError?: () => void;
  /** The zoom buttons, drawn by each viewer in its own style, below or over the image. */
  children?: (controls: ZoomControls) => ReactNode;
}

/** For an SVG that names no size, which some browsers report as 0: it scales to any box. */
const UNSIZED_IMAGE: Size = { width: 1024, height: 1024 };

/**
 * Pans and zooms one image. Gestures and keys move it at once, under the pointer; buttons, double
 * taps and turns ease, so they read as a change of scale instead of a jump.
 */
const ZoomableImage = ({
  src,
  alt,
  width,
  height,
  rotation = 0,
  flipX = false,
  flipY = false,
  filter,
  padding = 24,
  insetTop = 0,
  insetBottom = 0,
  crop,
  locked = false,
  onSwipe,
  canSwipe,
  bounds = 'canvas',
  autoFocus = false,
  label,
  className,
  viewportClassName,
  imageClassName,
  onLoad,
  onError,
  children,
}: ZoomableImageProps) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<Size | undefined>(
    width && height ? { width, height } : undefined
  );
  const [view, setView] = useState<ZoomView>();
  // The sides the view was worked out for. Until a turn's refit lands, the image keeps being drawn
  // with the old ones; drawing the old view with the new sides would start the turn from a jump.
  const [viewBox, setViewBox] = useState<Size>();
  const [isEasing, setIsEasing] = useState(false);
  // The view as of the last change, so several events between renders build on each other.
  const viewRef = useRef<ZoomView>(undefined);
  // Where a drag would put a photo without its edges, while it is pulled past them.
  const pulled = useRef<ZoomView>(undefined);
  const pointers = useRef(new Map<number, Point>());
  const press = useRef<{ start: Point; time: number; isTap: boolean }>(undefined);
  // A pinch never ends in a swipe, even once one finger is left.
  const wasPinch = useRef(false);
  // The latest drag speed, for a flick.
  const motion = useRef<{ x: number; time: number; speed: number }>(undefined);
  const lastTap = useRef<{ point: Point; time: number }>(undefined);
  // The sides last fitted, so a turn refits once (StrictMode runs effects twice).
  const lastBox = useRef<Size>(undefined);
  // Whether the view is still the fitted one, which follows the stage when it resizes.
  const isFitted = useRef(false);

  // A quarter turn swaps the sides of what is fitted and panned.
  const isQuarterTurn = ((rotation % 180) + 180) % 180 === 90;
  const fullWidth = content ? (isQuarterTurn ? content.height : content.width) : 0;
  const fullHeight = content ? (isQuarterTurn ? content.width : content.height) : 0;
  // What is fitted and panned: the part a crop keeps, or the whole image.
  const boxWidth = fullWidth * (crop?.width ?? 1);
  const boxHeight = fullHeight * (crop?.height ?? 1);
  const box = useMemo<Size | undefined>(
    () => (boxWidth && boxHeight ? { width: boxWidth, height: boxHeight } : undefined),
    [boxWidth, boxHeight]
  );

  const viewportSize = (): Size => ({
    width: viewportRef.current?.clientWidth ?? 0,
    height: viewportRef.current?.clientHeight ?? 0,
  });

  const isPhoto = bounds === 'edges';

  /** The part of the viewport content is fitted into. */
  const fitArea = (size: Size): Box => ({
    x: 0,
    // On a short stage the bars give up room, so the image keeps most of it.
    y: Math.min(insetTop, size.height * 0.2),
    width: size.width,
    height: Math.max(
      1,
      size.height - Math.min(insetTop, size.height * 0.2) - Math.min(insetBottom, size.height * 0.2)
    ),
  });

  const fitted = (size = viewportSize()) => {
    if (!box) return undefined;
    const area = fitArea(size);
    const next = fitView(box, area, padding);
    return { ...next, y: next.y + area.y };
  };

  // A photo stops at fitted; a diagram at 25%, or lower when it only fits smaller.
  const floor = () => {
    if (!box) return MIN_ZOOM;
    const size = viewportSize();
    return isPhoto ? (fitted(size)?.scale ?? MIN_ZOOM) : lowestZoom(box, fitArea(size), padding);
  };

  /** Whether there is nothing to move sideways to, as with an image that has not loaded. */
  const showsWholeWidth = () => {
    const current = viewRef.current;
    return !box || !current || box.width * current.scale <= viewportSize().width + 0.5;
  };

  const toLocal = (clientX: number, clientY: number): Point => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const commit = (next: ZoomView, ease: boolean) => {
    viewRef.current = next;
    isFitted.current = false;
    setIsEasing(ease);
    setView(next);
    setViewBox(box);
  };

  const clampFor = (next: ZoomView, size: Size) =>
    box
      ? isPhoto
        ? clampToEdges(next, box, size, fitArea(size))
        : clampView(next, box, size)
      : next;

  const change = (next: (current: ZoomView) => ZoomView, ease = false) => {
    const current = viewRef.current;
    if (!box || !current) return;
    const size = viewportSize();

    // A photo under a finger follows past its edges, with resistance, and settles on release.
    if (isPhoto && pointers.current.size > 0) {
      const raw = next(pulled.current ?? current);
      const held = clampFor(raw, size);
      pulled.current = raw;
      // Toward another image the photo follows the finger; only at the last one does it resist.
      const overX = raw.x - held.x;
      const leadsOn = overX !== 0 && Boolean(canSwipe?.(overX < 0 ? 1 : -1));
      commit(
        {
          scale: held.scale,
          x: leadsOn ? raw.x : held.x + rubberband(overX, size.width),
          y: held.y + rubberband(raw.y - held.y, size.height),
        },
        false
      );
      return;
    }
    commit(clampFor(next(current), size), ease);
  };

  const settle = () => {
    const raw = pulled.current;
    pulled.current = undefined;
    if (raw) commit(clampFor(raw, viewportSize()), true);
  };

  const fit = (ease = false) => {
    const next = fitted();
    if (!next) return;
    commit(next, ease);
    isFitted.current = true;
  };

  const fill = (ease = false) => {
    if (box) commit(fillView(box, viewportSize()), ease);
  };

  const center = () => {
    const { width: viewportWidth, height: viewportHeight } = viewportSize();
    return { x: viewportWidth / 2, y: viewportHeight / 2 };
  };

  /** A fitted view fits the new stage; any other stays in bounds, a photo never below fitted. */
  const onResize = () => {
    if (isFitted.current) {
      fit();
      return;
    }
    change((current) => {
      const lowest = floor();
      return current.scale < lowest ? zoomAround(current, lowest, center(), lowest) : current;
    });
  };

  // The listeners below are added once, so they call the latest render's handlers.
  const latest = useRef({ change, floor, fit, onResize });
  latest.current = { change, floor, fit, onResize };

  // Open fitted, and fit again when a turn or a crop changes the sides.
  useLayoutEffect(() => {
    if (!box || lastBox.current === box) return;
    latest.current.fit(Boolean(lastBox.current));
    lastBox.current = box;
  }, [box]);

  // Locking and unlocking fit the image to the space left for it then.
  const wasLocked = useRef(locked);
  useLayoutEffect(() => {
    if (wasLocked.current === locked) return;
    wasLocked.current = locked;
    latest.current.fit(true);
  }, [locked]);

  useEffect(() => {
    if (autoFocus) viewportRef.current?.focus({ preventScroll: true });
    // Only on mount: the image it replaced took its focus away with it.
  }, []);

  // Follow the stage when the window or the panels around it resize.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => latest.current.onResize());
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  // Wheel and Safari gesture listeners must be non-passive to keep the page from zooming.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (locked) return;
      const { change, floor } = latest.current;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? viewport.clientHeight
            : 1;
      // A trackpad pinch arrives as a wheel event with Ctrl held. A whole photo has nothing to
      // scroll to, so the wheel zooms it.
      const current = viewRef.current;
      const showsWhole =
        isPhoto &&
        current &&
        box &&
        box.width * current.scale <= viewport.clientWidth + 0.5 &&
        box.height * current.scale <= viewport.clientHeight + 0.5;
      if (event.ctrlKey || event.metaKey || showsWhole) {
        const point = toLocal(event.clientX, event.clientY);
        const factor = wheelZoomFactor(event.deltaY * unit);
        change((current) => zoomAround(current, current.scale * factor, point, floor()));
      } else {
        change((current) => ({
          ...current,
          x: current.x - event.deltaX * unit,
          y: current.y - event.deltaY * unit,
        }));
      }
    };

    let gestureScale = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureScale = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      if (locked) return;
      // On touch screens the pointer handlers already follow the pinch.
      if (pointers.current.size > 0) return;
      const { scale, clientX, clientY } = event as GestureLikeEvent;
      const factor = scale / gestureScale;
      gestureScale = scale;
      const point = toLocal(clientX, clientY);
      const { change, floor } = latest.current;
      change((current) => zoomAround(current, current.scale * factor, point, floor()));
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('gesturestart', onGestureStart);
    viewport.addEventListener('gesturechange', onGestureChange);
    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
    };
  }, [box, isPhoto, locked]);

  /** Zooms in around the point, or back to fitted when already zoomed in. */
  const toggleZoom = (point: Point) =>
    change((current) => {
      const whole = fitted();
      if (!whole) return current;
      return current.scale > whole.scale + 0.01
        ? whole
        : zoomAround(current, doubleTapScale(whole.scale), point, floor());
    }, true);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (locked || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toLocal(event.clientX, event.clientY);
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 1) {
      wasPinch.current = false;
      motion.current = undefined;
    } else {
      wasPinch.current = true;
    }
    // A second finger makes it a pinch, never a tap.
    press.current =
      pointers.current.size === 1
        ? { start: point, time: event.timeStamp, isTap: true }
        : undefined;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = toLocal(event.clientX, event.clientY);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, point);
    if (press.current && distance(point, press.current.start) > TAP_SLOP) {
      press.current.isTap = false;
    }

    if (!other) {
      const last = motion.current;
      const elapsed = last ? event.timeStamp - last.time : 0;
      motion.current = {
        x: point.x,
        time: event.timeStamp,
        speed: last && elapsed > 0 ? (point.x - last.x) / elapsed : 0,
      };
      change((current) => ({
        ...current,
        x: current.x + point.x - previous.x,
        y: current.y + point.y - previous.y,
      }));
      return;
    }

    // Two fingers: zoom by how far apart they moved, around their middle, and pan with it.
    const before = midpoint(previous, other);
    const after = midpoint(point, other);
    const spread = distance(previous, other);
    const ratio = spread > 0 ? distance(point, other) / spread : 1;
    change((current) => {
      const zoomed = zoomAround(current, current.scale * ratio, before, floor());
      return { ...zoomed, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y };
    });
  };

  /** How far the photo was pulled past its edges. One that has not loaded has none to reach. */
  const pulledPast = (start: Point | undefined, end: Point): Point | undefined => {
    if (!viewRef.current) return start && { x: end.x - start.x, y: end.y - start.y };
    const raw = pulled.current;
    if (!raw) return undefined;
    const held = clampFor(raw, viewportSize());
    return { x: raw.x - held.x, y: raw.y - held.y };
  };

  /** A photo pulled well past its side edge, or flicked past it, goes to the next one. */
  const swipe = (time: number, start: Point | undefined, end: Point) => {
    if (!onSwipe || wasPinch.current) return;
    const over = pulledPast(start, end);
    if (!over || Math.abs(over.x) <= Math.abs(over.y)) return;
    const overX = over.x;
    const last = motion.current;
    const speed = last && time - last.time < 100 ? last.speed : 0;
    const isFlick = Math.sign(speed) === Math.sign(overX) && Math.abs(speed) > FLICK_SPEED;
    if (Math.abs(overX) >= (isFlick ? FLICK_DISTANCE : SWIPE_DISTANCE)) {
      onSwipe(overX < 0 ? 1 : -1);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const wasPressed = pointers.current.delete(event.pointerId);
    const tap = press.current;
    press.current = undefined;
    if (pointers.current.size === 0) {
      swipe(event.timeStamp, tap?.start, toLocal(event.clientX, event.clientY));
      settle();
    }
    // A long press is not a tap, nor half of a double tap.
    if (!wasPressed || !tap?.isTap || pointers.current.size > 0) return;
    if (event.timeStamp - tap.time > DOUBLE_TAP_MS) {
      lastTap.current = undefined;
      return;
    }

    const point = toLocal(event.clientX, event.clientY);
    const previous = lastTap.current;
    if (
      previous &&
      event.timeStamp - previous.time < DOUBLE_TAP_MS &&
      distance(point, previous.point) < DOUBLE_TAP_DISTANCE
    ) {
      lastTap.current = undefined;
      toggleZoom(point);
    } else {
      lastTap.current = { point, time: event.timeStamp };
    }
  };

  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    press.current = undefined;
    if (pointers.current.size === 0) settle();
  };

  const zoomTo = (scale: number, ease: boolean) =>
    change((current) => zoomAround(current, scale, center(), floor()), ease);
  const zoomBy = (direction: 1 | -1, ease: boolean) =>
    change((current) => {
      const lowest = floor();
      return zoomAround(current, stepZoom(current.scale, direction, lowest), center(), lowest);
    }, ease);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (locked || event.metaKey || event.ctrlKey || event.altKey) return;
    // With the whole width in view, left and right go to the other images.
    if (onSwipe && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && showsWholeWidth()) {
      event.preventDefault();
      onSwipe(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    const pan = 64;
    const keys: Record<string, () => void> = {
      '+': () => zoomBy(1, false),
      '=': () => zoomBy(1, false),
      '-': () => zoomBy(-1, false),
      _: () => zoomBy(-1, false),
      '0': () => fit(),
      '1': () => zoomTo(1, false),
      ArrowLeft: () => change((current) => ({ ...current, x: current.x + pan })),
      ArrowRight: () => change((current) => ({ ...current, x: current.x - pan })),
      ArrowUp: () => change((current) => ({ ...current, y: current.y + pan })),
      ArrowDown: () => change((current) => ({ ...current, y: current.y - pan })),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const scale = view?.scale ?? 1;
  const controls: ZoomControls = {
    isReady: Boolean(view),
    percent: Math.round(scale * 100),
    canZoomIn: Boolean(view) && scale < MAX_ZOOM,
    canZoomOut: Boolean(view) && scale > floor() + 0.001,
    zoomIn: () => zoomBy(1, true),
    zoomOut: () => zoomBy(-1, true),
    actualSize: () => zoomTo(1, true),
    fit: () => fit(true),
    fill: () => fill(true),
    contentRect:
      view && viewBox
        ? {
            x: view.x,
            y: view.y,
            width: viewBox.width * view.scale,
            height: viewBox.height * view.scale,
          }
        : undefined,
  };
  const isCropped = Boolean(crop) && (boxWidth !== fullWidth || boxHeight !== fullHeight);

  const easing = 'duration-200 ease-[var(--ease-out)] motion-reduce:transition-none';

  return (
    <div className={cn('relative flex min-h-0 flex-1 flex-col', className)}>
      {/* The first stop for focus when the viewer opens, so the keys work at once. */}
      <div
        ref={viewportRef}
        // Locked, its keys do nothing.
        tabIndex={locked ? -1 : 0}
        role="group"
        aria-label={label}
        // On the viewport only, so arrow keys on the zoom buttons stay theirs.
        onKeyDown={onKeyDown}
        className={cn(
          'relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-inset',
          isPhoto ? 'focus-visible:ring-white/80' : 'focus-visible:ring-ring',
          !locked && 'cursor-grab active:cursor-grabbing',
          viewportClassName
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}>
        {/*
          A point at the content's center, so a quarter turn, which swaps the sides, moves
          nothing: the image turns around the same spot while the view eases to its new fit.
        */}
        <div
          className={cn('absolute top-0 left-0', isEasing && `transition-transform ${easing}`)}
          style={
            view && viewBox
              ? {
                  transform: `translate(${view.x + (viewBox.width * view.scale) / 2}px, ${view.y + (viewBox.height * view.scale) / 2}px) scale(${view.scale})`,
                }
              : { visibility: 'hidden' }
          }>
          {/*
            Clips to a crop, centered on the point. Only then: unclipped, a turning image would
            lose its corners mid-turn.
          */}
          <div
            className={cn('absolute', isCropped && 'overflow-hidden')}
            style={
              viewBox
                ? {
                    width: viewBox.width,
                    height: viewBox.height,
                    left: -viewBox.width / 2,
                    top: -viewBox.height / 2,
                  }
                : undefined
            }>
            <img
              src={src || undefined}
              alt={alt}
              referrerPolicy="no-referrer"
              width={content?.width}
              height={content?.height}
              draggable={false}
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                const hasSize = Boolean(naturalWidth && naturalHeight);
                if (!hasSize && content) return;
                const size = hasSize
                  ? { width: naturalWidth, height: naturalHeight }
                  : UNSIZED_IMAGE;
                if (!content) setContent(size);
                onLoad?.(size);
              }}
              onError={onError}
              // Turns and flips happen around the center point, so they ease on their own.
              // Not with a crop: the clip moves at once, so an easing turn would show the wrong part.
              className={cn(
                'absolute max-w-none',
                !isCropped && `transition-transform ${easing}`,
                imageClassName
              )}
              style={{
                // The whole image's center, inside the part shown.
                left: fullWidth * (0.5 - (crop?.x ?? 0)),
                top: fullHeight * (0.5 - (crop?.y ?? 0)),
                transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`,
                filter,
                imageRendering: isPhoto && scale >= PIXEL_ZOOM ? 'pixelated' : undefined,
              }}
            />
          </div>
        </div>
      </div>
      {children?.(controls)}
    </div>
  );
};

export default ZoomableImage;
