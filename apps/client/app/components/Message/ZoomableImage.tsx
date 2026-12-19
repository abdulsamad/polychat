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
  /** Space kept free under fitted content, for controls drawn over the bottom. */
  reserveBottom?: number;
  /**
   * `canvas` (a diagram) may be pushed around until a strip of it is left; `edges` (a photo) never
   * shows the stage past its edges, resists being pulled further and never zooms below fitted.
   */
  bounds?: 'canvas' | 'edges';
  /** Names the pannable area for screen readers, with its keys. */
  label: string;
  className?: string;
  viewportClassName?: string;
  onLoad?: (size: Size) => void;
  onError?: () => void;
  /** The zoom buttons, drawn by each viewer in its own style, below or over the image. */
  children?: (controls: ZoomControls) => ReactNode;
}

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
  reserveBottom = 0,
  bounds = 'canvas',
  label,
  className,
  viewportClassName,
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
  const lastTap = useRef<{ point: Point; time: number }>(undefined);
  // The sides last fitted, so a turn refits once (StrictMode runs effects twice).
  const lastBox = useRef<Size>(undefined);
  // Whether the view is still the fitted one, which follows the stage when it resizes.
  const isFitted = useRef(false);

  // A quarter turn swaps the sides of what is fitted and panned.
  const isQuarterTurn = ((rotation % 180) + 180) % 180 === 90;
  const boxWidth = content ? (isQuarterTurn ? content.height : content.width) : 0;
  const boxHeight = content ? (isQuarterTurn ? content.width : content.height) : 0;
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
  const fitArea = (size: Size): Size => ({
    width: size.width,
    height: Math.max(1, size.height - reserveBottom),
  });

  const fitted = (size = viewportSize()) =>
    box ? fitView(box, fitArea(size), padding) : undefined;

  // A photo stops at fitted; a diagram at 25%, or lower when it only fits smaller.
  const floor = () => {
    if (!box) return MIN_ZOOM;
    const size = viewportSize();
    return isPhoto ? (fitted(size)?.scale ?? MIN_ZOOM) : lowestZoom(box, fitArea(size), padding);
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
      commit(
        {
          scale: held.scale,
          x: held.x + rubberband(raw.x - held.x, size.width),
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

  // Open fitted, and fit again when a turn swaps the sides.
  useLayoutEffect(() => {
    if (!box || lastBox.current === box) return;
    latest.current.fit(Boolean(lastBox.current));
    lastBox.current = box;
  }, [box]);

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
  }, [box, isPhoto]);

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
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toLocal(event.clientX, event.clientY);
    pointers.current.set(event.pointerId, point);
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

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const wasPressed = pointers.current.delete(event.pointerId);
    const tap = press.current;
    press.current = undefined;
    if (pointers.current.size === 0) settle();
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
    if (event.metaKey || event.ctrlKey || event.altKey) return;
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
  };

  const easing = 'duration-200 ease-[var(--ease-out)] motion-reduce:transition-none';

  return (
    <div className={cn('relative flex min-h-0 flex-1 flex-col', className)}>
      {/* The first stop for focus when the viewer opens, so the keys work at once. */}
      <div
        ref={viewportRef}
        tabIndex={0}
        role="group"
        aria-label={label}
        // On the viewport only, so arrow keys on the zoom buttons stay theirs.
        onKeyDown={onKeyDown}
        className={cn(
          'relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing',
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
          <img
            src={src}
            alt={alt}
            width={content?.width}
            height={content?.height}
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (!naturalWidth || !naturalHeight) return;
              if (!content) setContent({ width: naturalWidth, height: naturalHeight });
              onLoad?.({ width: naturalWidth, height: naturalHeight });
            }}
            onError={onError}
            // Turns and flips happen around the center point, so they ease on their own.
            className={cn('absolute top-0 left-0 max-w-none transition-transform', easing)}
            style={{
              transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`,
              filter,
            }}
          />
        </div>
      </div>
      {children?.(controls)}
    </div>
  );
};

export default ZoomableImage;
