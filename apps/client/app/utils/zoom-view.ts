/** Where content sits in a viewport: its top-left corner and scale, in viewport pixels. */
export interface ZoomView {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;

/** Round stops for the zoom buttons, so they land on 100%, 150%, 200%... */
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];

/** How much of the content stays on screen at an edge, so it can never be dragged away. */
const KEEP_VISIBLE = 48;

export const clampScale = (scale: number, minScale = MIN_ZOOM) =>
  Math.min(MAX_ZOOM, Math.max(minScale, scale));

const clampAxis = (offset: number, contentSize: number, viewportSize: number) => {
  const keep = Math.min(KEEP_VISIBLE, contentSize);
  return Math.min(viewportSize - keep, Math.max(keep - contentSize, offset));
};

/** Keeps part of the content in view whatever the pan. */
export const clampView = (view: ZoomView, content: Size, viewport: Size): ZoomView => ({
  scale: view.scale,
  x: clampAxis(view.x, content.width * view.scale, viewport.width),
  y: clampAxis(view.y, content.height * view.scale, viewport.height),
});

/** Changes the scale while the given point, in viewport pixels, stays over the same content. */
export const zoomAround = (
  view: ZoomView,
  nextScale: number,
  point: Point,
  minScale = MIN_ZOOM
): ZoomView => {
  const scale = clampScale(nextScale, minScale);
  const ratio = scale / view.scale;
  return {
    scale,
    x: point.x - (point.x - view.x) * ratio,
    y: point.y - (point.y - view.y) * ratio,
  };
};

/** The whole content, centered, never larger than its own size, however small that makes it. */
export const fitView = (content: Size, viewport: Size, padding = 24): ZoomView => {
  const scale = Math.max(
    0.01,
    Math.min(
      1,
      (viewport.width - padding * 2) / content.width,
      (viewport.height - padding * 2) / content.height
    )
  );
  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    y: (viewport.height - content.height * scale) / 2,
  };
};

/** How far out zoom goes: 25%, or further when that is what it takes to see it all. */
export const lowestZoom = (content: Size, viewport: Size) =>
  Math.min(MIN_ZOOM, fitView(content, viewport).scale);

/** The next round stop above or below the current scale. */
export const stepZoom = (scale: number, direction: 1 | -1, minScale = MIN_ZOOM) =>
  direction > 0
    ? (ZOOM_STEPS.find((step) => step > scale + 0.001) ?? MAX_ZOOM)
    : (ZOOM_STEPS.findLast((step) => step < scale - 0.001 && step >= minScale) ?? minScale);

/**
 * How much one wheel event zooms. Trackpad pinches send many small deltas; a mouse wheel sends
 * big ones, capped so one notch is about a 1.5x step.
 */
export const wheelZoomFactor = (deltaY: number) =>
  Math.exp(-Math.max(-40, Math.min(40, deltaY)) * 0.01);
