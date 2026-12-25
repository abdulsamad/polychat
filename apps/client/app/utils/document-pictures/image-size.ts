/*
 * What a picture is and how large, from its first bytes: a small file can unpack to gigabytes, so
 * this is known before anything decodes it. Only kinds that every browser draws, by their bytes and
 * never by their name. Relative imports, as the worker's bundle has no aliases.
 */
import { readOrientation } from '../photo-details';

export interface ImageHeader {
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/bmp';
  width: number;
  height: number;
  /** EXIF's, from 1, the usual way up, to 8. */
  orientation: number;
  /** Where a JPEG says that. Browsers turn it by themselves, but Office doesn't. */
  exifAt?: number;
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/**
 * As far as these bytes go, so a whole file is read to its end. Safari decodes by the last size that
 * a file gives, so one with a second is refused, and so is a part that readers skip in different
 * ways, which could hide it.
 */
const readJpeg = (bytes: Uint8Array, view: DataView) => {
  let orientation = 1;
  let exifAt: number | undefined;
  let size: { width: number; height: number } | undefined;
  let hasScan = false;
  for (let at = 2; ;) {
    at = bytes.indexOf(0xff, at);
    while (at !== -1 && bytes[at] === 0xff) at += 1;
    if (at === -1 || at >= bytes.length) break;
    const marker = bytes[at];
    at += 1;
    // Inside the picture itself, or without a length.
    if (marker <= 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // Safari reads on past an end that comes before the picture.
    if (marker === 0xd9 && hasScan) break;
    const isKnown =
      marker >= 0xc0 && marker <= 0xfe && ![0xc8, 0xd8, 0xd9, 0xde, 0xdf].includes(marker);
    if (!isKnown || (marker >= 0xf0 && marker < 0xfe)) return undefined;
    if (at + 8 > bytes.length) break;
    const length = view.getUint16(at);
    if (length < 2) return undefined;
    if (marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc) {
      if (size) return undefined;
      size = { width: view.getUint16(at + 5), height: view.getUint16(at + 3) };
    }
    if (marker === 0xe1 && exifAt === undefined && ascii(bytes, at + 2, 5) === 'Exif\0') {
      exifAt = at + 2;
      orientation = readOrientation(bytes.subarray(at + 8, at + length));
    }
    hasScan ||= marker === 0xda;
    at += length;
  }
  return size && { ...size, orientation, exifAt };
};

/** The first frame can be larger than the picture says it is. */
const readGif = (view: DataView) => {
  const colors = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let [width, height] = [view.getUint16(6, true), view.getUint16(8, true)];
  let at = 13 + colors(view.getUint8(10));
  while (view.getUint8(at) === 0x21) {
    at += 2;
    while (view.getUint8(at)) at += view.getUint8(at) + 1;
    at += 1;
  }
  if (view.getUint8(at) !== 0x2c) return undefined;
  width = Math.max(width, view.getUint16(at + 1, true) + view.getUint16(at + 5, true));
  height = Math.max(height, view.getUint16(at + 3, true) + view.getUint16(at + 7, true));
  return { width, height };
};

const readWebp = (bytes: Uint8Array, view: DataView) => {
  const kind = ascii(bytes, 12, 4);
  if (kind === 'VP8X') {
    const read = (at: number) => 1 + view.getUint16(at, true) + view.getUint8(at + 2) * 65_536;
    return { width: read(24), height: read(27) };
  }
  if (kind === 'VP8L') {
    const bits = view.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (kind !== 'VP8 ') return undefined;
  return {
    width: view.getUint16(26, true) & 0x3fff,
    height: view.getUint16(28, true) & 0x3fff,
  };
};

const readKind = (bytes: Uint8Array, view: DataView) => {
  const start = ascii(bytes, 0, 12);
  if (start.startsWith('\x89PNG\r\n\x1a\n')) {
    if (ascii(bytes, 12, 4) !== 'IHDR') return undefined;
    return { mediaType: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (start.startsWith('\xff\xd8\xff')) {
    const header = readJpeg(bytes, view);
    return header && { mediaType: 'image/jpeg', ...header };
  }
  if (/^GIF8[79]a/.test(start)) {
    const size = readGif(view);
    return size && { mediaType: 'image/gif', ...size };
  }
  if (/^RIFF[^]{4}WEBP$/.test(start)) {
    const size = readWebp(bytes, view);
    return size && { mediaType: 'image/webp', ...size };
  }
  // The usual header. An older one has its sizes elsewhere, and nobody makes those now.
  if (start.startsWith('BM') && view.getUint32(14, true) >= 40) {
    const [width, height] = [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
    return { mediaType: 'image/bmp', width, height };
  }
  return undefined;
};

/**
 * Nothing for any other kind of file, or one whose size isn't in these bytes. The start of a file is
 * enough to pick pictures by. Before one is decoded, all of it has to be read.
 */
export const readImageHeader = (bytes: Uint8Array): ImageHeader | undefined => {
  try {
    const header = readKind(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.length));
    if (!header || header.width < 1 || header.height < 1) return undefined;
    return { orientation: 1, ...header } as ImageHeader;
  } catch (error) {
    // It ends in the middle of a number.
    if (error instanceof RangeError) return undefined;
    throw error;
  }
};
