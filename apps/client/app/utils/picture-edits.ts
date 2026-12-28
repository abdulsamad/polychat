import { quarterTurns, type CropRect } from '@/utils/crop-rect';

/** What the viewer changes in the copy that is downloaded, copied or shared. */
export interface PictureEdits {
  /** Degrees in quarter turns, not wrapped at 360, so each turn eases forward. */
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  /** Percent, 100 for unchanged. */
  brightness: number;
  contrast: number;
  /** On the source image; none keeps all of it. */
  crop?: CropRect;
}

export const NO_EDITS: PictureEdits = {
  rotation: 0,
  flipX: false,
  flipY: false,
  brightness: 100,
  contrast: 100,
};

/** Whether the copy would differ. Both flips together are a half turn, which a turn can undo. */
export const isEdited = ({ rotation, flipX, flipY, brightness, contrast, crop }: PictureEdits) =>
  Boolean(crop) ||
  brightness !== 100 ||
  contrast !== 100 ||
  flipX !== flipY ||
  (quarterTurns(rotation) + (flipX ? 2 : 0)) % 4 !== 0;

/** Mirrors left to right as shown: the flips come before the turn, which swaps their sides. */
export const flipAsShown = (edits: PictureEdits): PictureEdits =>
  quarterTurns(edits.rotation) % 2
    ? { ...edits, flipY: !edits.flipY }
    : { ...edits, flipX: !edits.flipX };

/** The same turn as `to`, by the shortest way from `from`, so it doesn't spin in circles. */
export const nearestTurn = (from: number, to: number) => to + Math.round((from - to) / 360) * 360;

/** CSS's brightness() then contrast(), on RGBA pixels, for a canvas without filters (Safari). */
export const adjustPixels = (
  pixels: Uint8ClampedArray,
  { brightness, contrast }: Pick<PictureEdits, 'brightness' | 'contrast'>
) => {
  const levels = Uint8ClampedArray.from({ length: 256 }, (_, level) => {
    const lit = Math.min(255, (level * brightness) / 100);
    return ((lit - 127.5) * contrast) / 100 + 127.5;
  });
  for (let at = 0; at < pixels.length; at += 4) {
    pixels[at] = levels[pixels[at]];
    pixels[at + 1] = levels[pixels[at + 1]];
    pixels[at + 2] = levels[pixels[at + 2]];
  }
};
