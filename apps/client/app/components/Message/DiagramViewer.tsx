import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { ScanIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/utils';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampView,
  fitView,
  lowestZoom,
  stepZoom,
  wheelZoomFactor,
  zoomAround,
  type Point,
  type Size,
  type ZoomView,
} from '@/utils/zoom-view';

import { Toolbar, ToolbarButton } from './PreviewToolbar';

/** Safari's trackpad pinch, which arrives as gesture events rather than wheel events. */
interface GestureLikeEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

interface ZoomableImageProps {
  src: string;
  alt: string;
  /** The image's own size; read from the image when unknown. */
  width?: number;
  height?: number;
}

/**
 * Pans and zooms one image. Gestures and keys move it at once, under the pointer; only the zoom
 * buttons ease, so a step reads as a change of scale instead of a jump.
 */
const ZoomableImage = ({ src, alt, width, height }: ZoomableImageProps) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<Size | undefined>(
    width && height ? { width, height } : undefined
  );
  const [view, setView] = useState<ZoomView>();
  const [isEasing, setIsEasing] = useState(false);
  const pointers = useRef(new Map<number, Point>());

  const viewportSize = (): Size => ({
    width: viewportRef.current?.clientWidth ?? 0,
    height: viewportRef.current?.clientHeight ?? 0,
  });

  // Usually 25%, lower for a diagram that only fits smaller.
  const floor = () => (content ? lowestZoom(content, viewportSize()) : MIN_ZOOM);

  const toLocal = (clientX: number, clientY: number): Point => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const change = useCallback(
    (next: (current: ZoomView) => ZoomView, ease = false) => {
      if (!content) return;
      const size = viewportSize();
      setIsEasing(ease);
      setView((current) => current && clampView(next(current), content, size));
    },
    [content]
  );

  const fit = useCallback(
    (ease = false) => {
      if (!content) return;
      setIsEasing(ease);
      setView(fitView(content, viewportSize()));
    },
    [content]
  );

  // Open fitted, and keep the image in view when the window resizes.
  useLayoutEffect(() => {
    if (content && !view) fit();
  }, [content, fit, view]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => change((current) => current));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [change]);

  // Wheel and Safari gesture listeners must be non-passive to keep the page from zooming.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? viewport.clientHeight
            : 1;
      // A trackpad pinch arrives as a wheel event with Ctrl held.
      if (event.ctrlKey || event.metaKey) {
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
  }, [change]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, toLocal(event.clientX, event.clientY));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = toLocal(event.clientX, event.clientY);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, point);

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

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
  };

  const center = () => {
    const { width: viewportWidth, height: viewportHeight } = viewportSize();
    return { x: viewportWidth / 2, y: viewportHeight / 2 };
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

  const percent = Math.round((view?.scale ?? 1) * 100);

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      {/* The first stop for focus when the viewer opens, so the keys work at once. */}
      <div
        ref={viewportRef}
        tabIndex={0}
        aria-label="Diagram. Arrow keys move it; plus, minus and 0 zoom."
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-code outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}>
        <img
          src={src}
          alt={alt}
          width={content?.width}
          height={content?.height}
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (!content && naturalWidth && naturalHeight) {
              setContent({ width: naturalWidth, height: naturalHeight });
            }
          }}
          className={cn(
            'absolute top-0 left-0 max-w-none origin-top-left',
            isEasing &&
              'transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none'
          )}
          style={
            view
              ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }
              : { visibility: 'hidden' }
          }
        />
      </div>
      <Toolbar>
        <p className="mr-auto hidden min-w-0 truncate text-xs text-code-foreground/70 sm:block">
          Drag to move. Pinch or Ctrl + scroll to zoom.
        </p>
        <ToolbarButton
          onClick={() => zoomBy(-1, true)}
          disabled={!view || view.scale <= floor() + 0.001}
          aria-label="Zoom out">
          <ZoomOutIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => zoomTo(1, true)}
          disabled={!view}
          aria-label={`Zoom ${percent}%. Reset to 100%`}
          title="Reset to 100%"
          className="w-14 justify-center font-mono tabular-nums [font-variant-ligatures:none]">
          {percent}%
        </ToolbarButton>
        <ToolbarButton
          onClick={() => zoomBy(1, true)}
          disabled={!view || view.scale >= MAX_ZOOM}
          aria-label="Zoom in">
          <ZoomInIcon className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton onClick={() => fit(true)} disabled={!view} aria-label="Fit to screen">
          <ScanIcon className="size-3.5" />
          Fit
        </ToolbarButton>
      </Toolbar>
    </div>
  );
};

interface DiagramViewerProps extends ZoomableImageProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** A diagram full screen, to pan and zoom. It opens fitted every time. */
const DiagramViewer = ({ open, onOpenChange, ...image }: DiagramViewerProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex h-[90dvh] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
      <DialogTitle className="border-b px-4 py-3 pr-12 text-sm font-medium">Diagram</DialogTitle>
      <DialogDescription className="sr-only">
        Drag or use the arrow keys to move. Pinch, Ctrl and scroll, or the plus and minus keys zoom;
        0 fits the diagram to the screen.
      </DialogDescription>
      <ZoomableImage {...image} />
    </DialogContent>
  </Dialog>
);

export default DiagramViewer;
