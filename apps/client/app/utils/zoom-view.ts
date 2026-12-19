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

/** A rectangle in viewport pixels. */
export interface Box extends Point, Size {}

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

/**
 * One axis of a photo that never shows the stage past its edges: centered in the fitting area
 * while it fits there, kept inside the viewport while it fits that, otherwise covering it.
 */
const edgeAxis = (
  offset: number,
  size: number,
  viewportSize: number,
  areaStart: number,
  areaSize: number
) =>
  size <= areaSize
    ? areaStart + (areaSize - size) / 2
    : Math.min(
        Math.max(0, viewportSize - size),
        Math.max(Math.min(0, viewportSize - size), offset)
      );

/** Keeps a photo against its edges. `area` is the part of the viewport it is fitted into. */
export const clampToEdges = (
  view: ZoomView,
  content: Size,
  viewport: Size,
  area: Box = { x: 0, y: 0, ...viewport }
): ZoomView => ({
  scale: view.scale,
  x: edgeAxis(view.x, content.width * view.scale, viewport.width, area.x, area.width),
  y: edgeAxis(view.y, content.height * view.scale, viewport.height, area.y, area.height),
});

/** Resistance past an edge, as on iOS: the further it is pulled, the less it follows. */
export const rubberband = (overshoot: number, dimension: number, constant = 0.55) =>
  dimension > 0
    ? Math.sign(overshoot) *
      (1 - 1 / ((Math.abs(overshoot) * constant) / dimension + 1)) *
      dimension
    : 0;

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

/** The content covering the whole viewport, centered; the edges that overflow are cut off. */
export const fillView = (content: Size, viewport: Size): ZoomView => {
  const scale = clampScale(
    Math.max(viewport.width / content.width, viewport.height / content.height),
    0.01
  );
  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    y: (viewport.height - content.height * scale) / 2,
  };
};

/** How far out zoom goes: 25%, or further when that is what it takes to see it all. */
export const lowestZoom = (content: Size, viewport: Size, padding?: number) =>
  Math.min(MIN_ZOOM, fitView(content, viewport, padding).scale);

/** Where a double tap on fitted content zooms to: twice the fitted size, and at least 100%. */
export const doubleTapScale = (fitScale: number) => clampScale(Math.max(1, fitScale * 2));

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
