import type { DocumentPicture } from '../python/document-text';
import type { ImageHeader } from './image-size';

/**
 * As large as every provider takes a picture without shrinking it: on Claude about 1,500 tokens (its
 * older models stop at 1,568), and no more on the others.
 */
const MAX_SIDE = 1_568;
const MAX_AREA = 1_150_000;
/** The small text of a screenshot stays sharp. */
const QUALITY = 0.9;

/** EXIF's orientation as quarter turns to the right, after mirroring. */
const EXIF_TURNS: Record<number, [turns: number, isMirrored: boolean]> = {
  2: [0, true],
  3: [2, false],
  4: [2, true],
  5: [3, true],
  6: [1, false],
  7: [1, true],
  8: [3, false],
};

/** What to cut out of a picture, and how large and which way up to draw it. */
export const planPicture = (
  { width, height }: { width: number; height: number },
  { orientation }: Pick<ImageHeader, 'orientation'>,
  { crop, turns, isMirrored }: Pick<DocumentPicture, 'crop' | 'turns' | 'isMirrored'>
) => {
  const from = {
    x: Math.round(width * crop.left),
    y: Math.round(height * crop.top),
    width: Math.max(1, Math.round(width * (1 - crop.left - crop.right))),
    height: Math.max(1, Math.round(height * (1 - crop.top - crop.bottom))),
  };
  const scale = Math.min(
    1,
    MAX_SIDE / Math.max(from.width, from.height),
    Math.sqrt(MAX_AREA / (from.width * from.height))
  );
  // Office turns a photo by itself when it is added. Other programs leave that to EXIF.
  const [exifTurns, isExifMirrored] = EXIF_TURNS[orientation] ?? [0, false];
  const isTurnedByOffice = Boolean(turns) || isMirrored;
  return {
    from,
    width: Math.max(1, Math.round(from.width * scale)),
    height: Math.max(1, Math.round(from.height * scale)),
    turns: isTurnedByOffice ? turns : exifTurns,
    isMirrored: isTurnedByOffice ? isMirrored : isExifMirrored,
  };
};

const SAMPLE = 32;

/** White, or dark behind a see-through picture that is nearly white, as for a dark slide. */
const getBackground = (bitmap: ImageBitmap, { x, y, width, height }: DOMRectInit) => {
  const context = new OffscreenCanvas(SAMPLE, SAMPLE).getContext('2d')!;
  context.drawImage(bitmap, x!, y!, width!, height!, 0, 0, SAMPLE, SAMPLE);
  const { data } = context.getImageData(0, 0, SAMPLE, SAMPLE);
  let light = 0;
  let solid = 0;
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3];
    light += alpha * (data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11);
    solid += alpha;
  }
  const isSeeThrough = solid < SAMPLE * SAMPLE * 250;
  return isSeeThrough && light > solid * 200 ? '#262626' : '#ffffff';
};

/**
 * Draws a picture as the document shows it: without what is cropped away, and without the details in
 * its file, such as where a photo was taken. Only the first frame of an animation.
 */
export const drawPicture = async (
  bytes: Uint8Array<ArrayBuffer>,
  header: ImageHeader,
  picture: DocumentPicture
) => {
  // Browsers would turn it, some of them whatever they are told.
  if (header.exifAt !== undefined) bytes.fill(0, header.exifAt, header.exifAt + 4);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: header.mediaType }));
  try {
    const { from, width, height, turns, isMirrored } = planPicture(bitmap, header, picture);
    const isOnSide = turns % 2 === 1;
    const canvas = new OffscreenCanvas(isOnSide ? height : width, isOnSide ? width : height);
    const context = canvas.getContext('2d')!;
    context.fillStyle = /jpeg|bmp/.test(header.mediaType) ? '#ffffff' : getBackground(bitmap, from);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((turns * Math.PI) / 2);
    if (isMirrored) context.scale(-1, 1);
    context.drawImage(
      bitmap,
      ...([from.x, from.y, from.width, from.height] as const),
      ...([-width / 2, -height / 2, width, height] as const)
    );
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  } finally {
    bitmap.close();
  }
};
