import type { MovieInsertLayout } from 'utils';

type Drawable = CanvasImageSource & { width: number; height: number };
type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const easeInOut = (value: number) =>
  value < 0.5 ? 2 * value * value : 1 - (-2 * value + 2) ** 2 / 2;

/** Draws an image inside a box without cropping it. */
const drawContained = (
  context: Context2D,
  image: Drawable,
  x: number,
  y: number,
  width: number,
  height: number
) => {
  const scale = Math.min(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  context.drawImage(
    image,
    x + (width - drawWidth) / 2,
    y + (height - drawHeight) / 2,
    drawWidth,
    drawHeight
  );
};

/**
 * One frame of an insert scene. The image is never cropped, so brand content appears exactly as
 * designed; `progress` (0 to 1) drives a slow 6% zoom, held at 0 when motion is reduced. The same
 * function draws the in-app preview and the exported clip.
 */
export const drawInsertFrame = (
  context: Context2D,
  image: Drawable,
  layout: MovieInsertLayout,
  progress: number,
  width: number,
  height: number
) => {
  context.save();
  context.fillStyle = '#0b0b10';
  context.fillRect(0, 0, width, height);
  const zoom = 1 + 0.06 * easeInOut(Math.min(1, Math.max(0, progress)));
  context.translate(width / 2, height / 2);
  context.scale(zoom, zoom);
  context.translate(-width / 2, -height / 2);

  if (layout === 'full-frame') {
    drawContained(context, image, 0, 0, width, height);
    context.restore();
    return;
  }

  let phoneHeight = height * 0.86;
  let phoneWidth = (phoneHeight * 9) / 19.5;
  if (phoneWidth > width * 0.9) {
    phoneWidth = width * 0.9;
    phoneHeight = (phoneWidth * 19.5) / 9;
  }
  const x = (width - phoneWidth) / 2;
  const y = (height - phoneHeight) / 2;
  const bezel = phoneWidth * 0.035;

  context.shadowColor = 'rgba(0, 0, 0, 0.45)';
  context.shadowBlur = phoneWidth * 0.08;
  context.shadowOffsetY = phoneWidth * 0.02;
  context.fillStyle = '#1d1d24';
  context.beginPath();
  context.roundRect(x, y, phoneWidth, phoneHeight, phoneWidth * 0.13);
  context.fill();
  context.shadowColor = 'transparent';

  context.beginPath();
  context.roundRect(
    x + bezel,
    y + bezel,
    phoneWidth - bezel * 2,
    phoneHeight - bezel * 2,
    phoneWidth * 0.1
  );
  context.fillStyle = '#000';
  context.fill();
  context.clip();
  drawContained(
    context,
    image,
    x + bezel,
    y + bezel,
    phoneWidth - bezel * 2,
    phoneHeight - bezel * 2
  );
  context.restore();
};

/** Output size for a story: the short side from the resolution label, the shape from the ratio. */
export const outputSize = (aspectRatio: string, resolution: string) => {
  const ratio = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspectRatio.trim());
  const [w, h] = ratio ? [Number(ratio[1]), Number(ratio[2])] : [16, 9];
  const shortSide = Number.parseInt(resolution, 10) >= 240 ? Number.parseInt(resolution, 10) : 720;
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return w >= h
    ? { width: even((shortSide * w) / h), height: even(shortSide) }
    : { width: even(shortSide), height: even((shortSide * h) / w) };
};
