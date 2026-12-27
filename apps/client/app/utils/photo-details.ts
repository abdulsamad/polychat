/**
 * Removes what a picture says about itself (place, camera, dates, names, comments, small copies)
 * without drawing it again, so its pixels stay as they are. JPEG, PNG, WebP and GIF hold such things
 * in parts of their own. What changes how the picture looks stays: color profiles, and which way up
 * it goes, alone in an EXIF block of its own. Bytes after the end of the picture go too: phones put
 * a short video or a second picture there.
 *
 * Only known parts are kept, so a new kind of detail is left out as well.
 * Run `utils/photo-details.test.ts` (see its header) after changing it.
 */

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const join = (parts: readonly Uint8Array[]) => {
  const whole = new Uint8Array(parts.reduce((total, { length }) => total + length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};

/** Thrown for a file whose parts can't be told apart. */
class UnreadablePicture extends Error {}

/** The orientation in an EXIF block, from 1, the usual way up, to 8. */
export const readOrientation = (exif: Uint8Array) => {
  const order = ascii(exif, 0, 2);
  if (exif.length < 14 || (order !== 'II' && order !== 'MM')) return 1;
  const isLittle = order === 'II';
  const view = viewOf(exif);
  const start = view.getUint32(4, isLittle);
  if (view.getUint16(2, isLittle) !== 42 || start + 2 > exif.length) return 1;
  const count = view.getUint16(start, isLittle);
  for (let index = 0; index < count; index += 1) {
    const entry = start + 2 + index * 12;
    if (entry + 12 > exif.length) return 1;
    if (view.getUint16(entry, isLittle) !== 0x0112) continue;
    const value = view.getUint16(entry + 8, isLittle);
    return view.getUint16(entry + 2, isLittle) === 3 && value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
};

const isTurned = (orientation?: number): orientation is number =>
  orientation !== undefined && orientation > 1;

/** An EXIF block that holds the orientation and nothing else. */
const makeExif = (orientation: number) =>
  Uint8Array.of(
    ...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
    ...[0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
    ...[0, 0, 0, 0]
  );

const EXIF_PREFIX = Uint8Array.of(0x45, 0x78, 0x69, 0x66, 0, 0);

const jpegSegment = (marker: number, content: Uint8Array) => {
  const length = content.length + 2;
  return join([Uint8Array.of(0xff, marker, length >> 8, length & 0xff), content]);
};

/** The parts of an application segment that a decoder needs, or nothing. */
const keepAppSegment = (marker: number, content: Uint8Array) => {
  if (marker === 0xe0 && ascii(content, 0, 5) === 'JFIF\0' && content.length >= 14) {
    // Its last two bytes are the size of a small copy that may follow.
    const header = content.slice(0, 14);
    header.fill(0, 12);
    return header;
  }
  if (marker === 0xe2 && ascii(content, 0, 12) === 'ICC_PROFILE\0') return content;
  // Says how the colors are stored.
  if (marker === 0xee && ascii(content, 0, 5) === 'Adobe') return content.slice(0, 12);
  return undefined;
};

/** Reads on past stray bytes to the next marker, as decoders do. */
const findJpegMarker = (bytes: Uint8Array, from: number) => {
  for (let at = bytes.indexOf(0xff, from); at !== -1; at = bytes.indexOf(0xff, at)) {
    while (bytes[at] === 0xff) at += 1;
    if (bytes[at]) return at;
  }
  return -1;
};

/** Tables, frame headers and line counts. The rest of the numbers are reserved or for comments. */
const isJpegPart = (marker: number) =>
  (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) || (marker >= 0xdb && marker <= 0xdd);

const cleanJpeg = (bytes: Uint8Array) => {
  const start = bytes.subarray(0, 2);
  const header: Uint8Array[] = [];
  const rest: Uint8Array[] = [];
  // Browsers go by the first block.
  let orientation: number | undefined;
  let hasScan = false;
  let at = 2;

  for (;;) {
    const position = findJpegMarker(bytes, at);
    // Cut short: decoders show what there is.
    if (position === -1) break;
    const marker = bytes[position];
    at = position + 1;
    if (marker === 0xd9) {
      rest.push(Uint8Array.of(0xff, 0xd9));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = at + 2 <= bytes.length ? (bytes[at] << 8) | bytes[at + 1] : 0;
    const end = at + length;
    if (marker === 0xd8 || length < 2 || end > bytes.length) {
      if (hasScan) break;
      throw new UnreadablePicture();
    }
    const content = bytes.subarray(at + 2, end);
    at = end;

    if (marker >= 0xe0 && marker <= 0xef) {
      const kept = keepAppSegment(marker, content);
      if (kept) (marker === 0xe0 ? header : rest).push(jpegSegment(marker, kept));
      else if (marker === 0xe1 && ascii(content, 0, 5) === 'Exif\0') {
        orientation ??= readOrientation(content.subarray(6));
      }
    } else if (marker === 0xda) {
      hasScan = true;
      // The picture itself runs on until a marker that isn't part of it.
      let next = bytes.indexOf(0xff, at);
      for (; next !== -1; next = bytes.indexOf(0xff, next)) {
        const follows = bytes[next + 1];
        // Any number of these may stand before a marker.
        if (follows === 0xff) next += 1;
        else if (!follows || (follows & 0xf8) === 0xd0) next += 2;
        else break;
      }
      const scanEnd = next === -1 ? bytes.length : next;
      rest.push(jpegSegment(marker, content), bytes.subarray(at, scanEnd));
      at = scanEnd;
    } else if (isJpegPart(marker)) {
      rest.push(jpegSegment(marker, content));
    }
  }
  if (!hasScan) throw new UnreadablePicture();
  const exif = isTurned(orientation)
    ? [jpegSegment(0xe1, join([EXIF_PREFIX, makeExif(orientation)]))]
    : [];
  return join([start, ...header.slice(0, 1), ...exif, ...rest]);
};

const crc32 = (bytes: Uint8Array) => {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
};

const pngChunk = (type: string, content: Uint8Array) => {
  const body = join([Uint8Array.from(type, (char) => char.charCodeAt(0)), content]);
  const chunk = new Uint8Array(body.length + 8);
  chunk.set(body, 4);
  viewOf(chunk).setUint32(0, content.length);
  viewOf(chunk).setUint32(chunk.length - 4, crc32(body));
  return chunk;
};

/** Colors, transparency, density and animation. */
const PNG_CHUNKS = new Set(
  'IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT cICP mDCV cLLI mDCv cLLi bKGD hIST pHYs sPLT acTL fcTL fdAT'.split(
    ' '
  )
);

const cleanPng = (bytes: Uint8Array) => {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 8)];
  let orientation: number | undefined;
  let hasPicture = false;
  let at = 8;
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at + 4, 4);
    const end = at + 12 + view.getUint32(at);
    const isCut = end > bytes.length;
    if (PNG_CHUNKS.has(type)) {
      parts.push(bytes.subarray(at, Math.min(end, bytes.length)));
    } else if (type === 'eXIf' && !isCut) {
      orientation ??= readOrientation(bytes.subarray(at + 8, end - 4));
    } else if (/^[A-Z]/.test(type) || !/^[A-Za-z]{4}$/.test(type)) {
      // One a decoder must know, or no chunk at all.
      if (!hasPicture) throw new UnreadablePicture();
      break;
    }
    if (type === 'IDAT') hasPicture = true;
    if (type === 'IEND' || isCut) break;
    at = end;
  }
  if (!hasPicture) throw new UnreadablePicture();
  // After the header, which is always first.
  if (isTurned(orientation)) parts.splice(2, 0, pngChunk('eXIf', makeExif(orientation)));
  return join(parts);
};

const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const [WEBP_EXIF_FLAG, WEBP_XMP_FLAG] = [0x08, 0x04];

const WEBP_FRAME_CHUNKS = new Set(['VP8 ', 'VP8L', 'ALPH']);
const WEBP_FRAME_HEADER = 16;

const webpChunk = (type: string, content: Uint8Array) => {
  const chunk = new Uint8Array(8 + content.length + (content.length % 2));
  chunk.set(Uint8Array.from(type, (char) => char.charCodeAt(0)));
  viewOf(chunk).setUint32(4, content.length, true);
  chunk.set(content, 8);
  return chunk;
};

/** A frame of an animation holds chunks of its own. */
const cleanWebpFrame = (frame: Uint8Array) => {
  const parts = [frame.subarray(0, WEBP_FRAME_HEADER)];
  let at = WEBP_FRAME_HEADER;
  while (at + 8 <= frame.length) {
    const type = ascii(frame, at, 4);
    const size = viewOf(frame).getUint32(at + 4, true);
    if (WEBP_FRAME_CHUNKS.has(type)) {
      parts.push(webpChunk(type, frame.subarray(at + 8, at + 8 + size)));
    }
    at += 8 + size + (size % 2);
  }
  return webpChunk('ANMF', join(parts));
};

const cleanWebp = (bytes: Uint8Array) => {
  const view = viewOf(bytes);
  const limit = Math.min(bytes.length, view.getUint32(4, true) + 8);
  const parts: Uint8Array[] = [];
  let features: Uint8Array | undefined;
  let hasPicture = false;
  let at = 12;
  while (at + 8 <= limit) {
    const type = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    const content = bytes.subarray(at + 8, Math.min(at + 8 + size, limit));
    if (WEBP_CHUNKS.has(type)) {
      const chunk =
        type === 'ANMF' ? cleanWebpFrame(content) : bytes.slice(at, Math.min(end, limit));
      if (type === 'VP8X' && size >= 10) {
        chunk[8] &= ~(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
        features = chunk;
      } else if (type !== 'ICCP' && type !== 'ANIM' && type !== 'ALPH') hasPicture = true;
      parts.push(chunk);
    } else if (type === 'EXIF' && features) {
      // Some programs write the prefix that JPEG files have.
      const hasPrefix = ascii(content, 0, 5) === 'Exif\0';
      const orientation = readOrientation(hasPrefix ? content.subarray(6) : content);
      if (isTurned(orientation) && !(features[8] & WEBP_EXIF_FLAG)) {
        const exif = join([...(hasPrefix ? [EXIF_PREFIX] : []), makeExif(orientation)]);
        const header = new Uint8Array(8);
        header.set(bytes.subarray(at, at + 4));
        viewOf(header).setUint32(4, exif.length, true);
        parts.push(header, exif);
        features[8] |= WEBP_EXIF_FLAG;
      }
    }
    at = end;
  }
  if (!hasPicture) throw new UnreadablePicture();
  const whole = join([bytes.slice(0, 12), ...parts]);
  viewOf(whole).setUint32(4, whole.length - 8, true);
  return whole;
};

/** Application blocks that loop an animation or hold its color profile. */
const GIF_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

const cleanGif = (bytes: Uint8Array) => {
  const colorTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** Where a run of sub-blocks ends, or the end of a file that was cut short. */
  const skipBlocks = (from: number) => {
    let at = from;
    while (at < bytes.length && bytes[at]) at += bytes[at] + 1;
    return Math.min(at + 1, bytes.length);
  };
  let at = 13 + colorTable(bytes[10]);
  const parts = [bytes.subarray(0, at)];
  let hasPicture = false;
  while (at < bytes.length) {
    const from = at;
    if (bytes[at] === 0x3b) {
      parts.push(bytes.subarray(at, at + 1));
      break;
    }
    if (bytes[at] === 0x2c) {
      at = skipBlocks(at + 11 + colorTable(bytes[at + 9]));
      parts.push(bytes.subarray(from, at));
      hasPicture = true;
    } else if (bytes[at] === 0x21) {
      const label = bytes[at + 1];
      at = skipBlocks(at + 2);
      const isKept = label === 0xf9 || (label === 0xff && GIF_APPS.has(ascii(bytes, from + 3, 11)));
      if (isKept) parts.push(bytes.subarray(from, at));
    } else break;
  }
  if (!hasPicture) throw new UnreadablePicture();
  return join(parts);
};

const cleaners = {
  'image/jpeg': cleanJpeg,
  'image/png': cleanPng,
  'image/webp': cleanWebp,
  'image/gif': cleanGif,
};

/** What a picture is by its first bytes, for the kinds whose details can be removed. */
export const getPictureType = (bytes: Uint8Array): keyof typeof cleaners | undefined => {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'image/gif';
  return undefined;
};

/**
 * The picture without its details. Nothing when they can't be removed: another format, such as HEIC
 * or AVIF, or a damaged file. The picture may still show, so the caller says that they are in it.
 */
export const removePhotoDetails = (bytes: Uint8Array): Uint8Array | undefined => {
  const type = getPictureType(bytes);
  try {
    return type && cleaners[type](bytes);
  } catch (error) {
    // A cut file can also end in the middle of a number.
    if (error instanceof UnreadablePicture || error instanceof RangeError) return undefined;
    throw error;
  }
};
