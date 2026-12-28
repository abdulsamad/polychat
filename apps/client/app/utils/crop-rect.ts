/**
 * A crop as fractions of an image's width and height, so it holds at any size. A saved crop is
 * on the source image; while it is being drawn it is on the image as shown, turned and flipped.
 */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

const EPSILON = 0.0005;

export const isFullCrop = ({ x, y, width, height }: CropRect) =>
  x <= EPSILON && y <= EPSILON && width >= 1 - EPSILON && height >= 1 - EPSILON;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Clockwise quarter turns, 0 to 3, for any whole number of degrees in quarter turns. */
export const quarterTurns = (rotation: number) => ((Math.round(rotation / 90) % 4) + 4) % 4;

type Point = [number, number];

/** Where a point lands after the given clockwise quarter turns, in fractions of each side. */
const turn = ([u, v]: Point, turns: number): Point =>
  turns === 1 ? [1 - v, u] : turns === 2 ? [1 - u, 1 - v] : turns === 3 ? [v, 1 - u] : [u, v];

const flip = ([u, v]: Point, flipX: boolean, flipY: boolean): Point => [
  flipX ? 1 - u : u,
  flipY ? 1 - v : v,
];

const fromCorners = ([x1, y1]: Point, [x2, y2]: Point): CropRect => ({
  x: Math.min(x1, x2),
  y: Math.min(y1, y2),
  width: Math.abs(x2 - x1),
  height: Math.abs(y2 - y1),
});

interface Orientation {
  rotation: number;
  flipX: boolean;
  flipY: boolean;
}

/** A crop on the source image, as it shows after the flips and then the turn (as CSS and the export draw it). */
export const cropToDisplay = (rect: CropRect, { rotation, flipX, flipY }: Orientation) => {
  const turns = quarterTurns(rotation);
  const corner = (point: Point) => turn(flip(point, flipX, flipY), turns);
  return fromCorners(corner([rect.x, rect.y]), corner([rect.x + rect.width, rect.y + rect.height]));
};

/** The source crop for a crop drawn on the image as shown. */
export const cropToSource = (rect: CropRect, { rotation, flipX, flipY }: Orientation) => {
  const back = (4 - quarterTurns(rotation)) % 4;
  const corner = (point: Point) => flip(turn(point, back), flipX, flipY);
  return fromCorners(corner([rect.x, rect.y]), corner([rect.x + rect.width, rect.y + rect.height]));
};

interface DragOptions {
  /** The smallest side, as a fraction of each side. */
  min: { width: number; height: number };
  /** Width over height in fractions of the image, when the shape is locked. */
  aspect?: number;
}

/**
 * Moves an edge, a corner or the whole crop by a drag of `dx` and `dy`, keeping it inside the
 * image and no smaller than `min`. With an aspect, a corner keeps the shape and the opposite corner
 * stays put.
 */
export const dragCrop = (
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  { min, aspect }: DragOptions
): CropRect => {
  if (handle === 'move') {
    return {
      ...rect,
      x: clamp(rect.x + dx, 0, 1 - rect.width),
      y: clamp(rect.y + dy, 0, 1 - rect.height),
    };
  }

  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');

  if (aspect && (west || east) && (north || south)) {
    const anchorX = west ? rect.x + rect.width : rect.x;
    const anchorY = north ? rect.y + rect.height : rect.y;
    const proposedWidth = rect.width + (west ? -dx : dx);
    const proposedHeight = rect.height + (north ? -dy : dy);
    // Follow whichever side the pointer changed more, in or out, in the locked shape.
    const widthChange = proposedWidth - rect.width;
    const heightChange = (proposedHeight - rect.height) * aspect;
    let width =
      Math.abs(widthChange) >= Math.abs(heightChange) ? proposedWidth : proposedHeight * aspect;
    const roomX = west ? anchorX : 1 - anchorX;
    const roomY = north ? anchorY : 1 - anchorY;
    width = Math.max(width, min.width, min.height * aspect);
    // Last, as a turn can shrink a crop below the smallest side with no room to grow.
    width = Math.min(width, roomX, roomY * aspect);
    const height = width / aspect;
    return {
      x: west ? anchorX - width : anchorX,
      y: north ? anchorY - height : anchorY,
      width,
      height,
    };
  }

  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  if (west) left = clamp(left + dx, 0, Math.max(0, right - min.width));
  if (east) right = clamp(right + dx, Math.min(1, left + min.width), 1);
  if (north) top = clamp(top + dy, 0, Math.max(0, bottom - min.height));
  if (south) bottom = clamp(bottom + dy, Math.min(1, top + min.height), 1);
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/** A crop of the given size, centered where the crop was, or as near as the image allows. */
const resizeCrop = (rect: CropRect, width: number, height: number): CropRect => {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  return {
    x: clamp(centerX - width / 2, 0, 1 - width),
    y: clamp(centerY - height / 2, 0, 1 - height),
    width,
    height,
  };
};

/** The biggest crop of the given shape that fits the image, centered where the crop was. */
export const fitCropAspect = (rect: CropRect, aspect: number) =>
  resizeCrop(rect, Math.min(1, aspect), Math.min(1, 1 / aspect));

/** The crop in the given shape, covering as much of the image as before where that fits. */
export const reshapeCrop = (rect: CropRect, aspect: number) => {
  const width = Math.min(Math.sqrt(rect.width * rect.height * aspect), 1, aspect);
  return resizeCrop(rect, width, width / aspect);
};
