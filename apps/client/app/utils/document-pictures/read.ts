/*
 * Finds the pictures of Word and PowerPoint files that a model is sent, and has them drawn. The files
 * are outside input: a picture's size is known before it is decoded, and bytes, count and time have
 * limits. Runs in a worker, whose bundle has no aliases, so its imports are relative.
 */
import { decodeDataUrl } from '../data-url';
import {
  openDocument,
  type DocumentPicture,
  type DocumentText,
  type OpenDocument,
} from '../python/document-text';
import { readImageHeader, type ImageHeader } from './image-size';

/** About 0.6 MB each, so that 20 fit in Google's 20 MB for a request once they are text. */
const MAX_JPEG_BYTES = 600_000;
const HEADER_BYTES = 64 * 1024;
/** A photo can have a small copy of itself and its colors before its size. */
const LONG_HEADER_BYTES = 1024 * 1024;
const MAX_CANDIDATES = 500;
const TIME_LIMIT_MS = 15_000;
/** For each picture that is to be sent, when some can't be drawn. */
const MAX_TRIES = 2;

/** Lines, bullets and icons that say nothing. */
const MIN_PIXELS = 24;
const MIN_SHOWN = 180_000;
const EMUS_PER_PIXEL = 9_525;

export interface PicturesRequest {
  files: { kind: 'word' | 'powerpoint'; file: Blob | string; maxChars: number }[];
  /** How many pictures the request still has room for. */
  room: number;
  isTouch: boolean;
  /** Without it they are only counted. */
  isDrawing: boolean;
}

export interface SeenPicture {
  number: number;
  places: string[];
  /** A JPEG, in base64. */
  data: string;
}

/** A document for a model that sees its pictures. */
export interface SeenDocument extends Omit<DocumentText, 'pieces'> {
  /** How many of its pictures are sent. */
  sent: number;
  /** How many were to be sent, before any was drawn. */
  chosen: number;
  images: SeenPicture[];
}

export type DrawPicture = (
  bytes: Uint8Array<ArrayBuffer>,
  header: ImageHeader,
  picture: DocumentPicture
) => Promise<Blob>;

interface Candidate {
  picture: DocumentPicture;
  area: number;
}

const toBytes = async (file: Blob | string) =>
  typeof file === 'string' ? decodeDataUrl(file) : new Uint8Array(await file.arrayBuffer());

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8_192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8_192));
  }
  return btoa(binary);
};

const findCandidates = async (
  { pictures, readBytes }: OpenDocument,
  { maxPixels, isLate }: { maxPixels: number; isLate: () => boolean }
) => {
  const candidates: Candidate[] = [];
  for (const picture of pictures.slice(0, MAX_CANDIDATES)) {
    const { path, crop } = picture;
    if (isLate()) break;
    if (!path) continue;
    const start = await readBytes(path, HEADER_BYTES).catch(() => undefined);
    let header = start && readImageHeader(start.bytes);
    if (start && !header && !start.isWhole && start.bytes[0] === 0xff) {
      const more = await readBytes(path, LONG_HEADER_BYTES).catch(() => undefined);
      header = more && readImageHeader(more.bytes);
    }
    if (!header || header.width * header.height > maxPixels) continue;
    const width = header.width * (1 - crop.left - crop.right);
    const height = header.height * (1 - crop.top - crop.bottom);
    const shownWidth = picture.width ?? width * EMUS_PER_PIXEL;
    const shownHeight = picture.height ?? height * EMUS_PER_PIXEL;
    if (Math.min(width, height) < MIN_PIXELS) continue;
    if (Math.min(shownWidth, shownHeight) < MIN_SHOWN) continue;
    candidates.push({ picture, area: shownWidth * shownHeight });
  }
  return candidates;
};

/** The files share the room, and one with few pictures leaves the rest of its part to the others. */
export const shareRoom = (counts: readonly number[], room: number) => {
  const shares = counts.map(() => 0);
  let left = Math.max(0, room);
  const byCount = counts.map((count, at) => ({ count, at })).sort((a, b) => a.count - b.count);
  for (const [done, { count, at }] of byCount.entries()) {
    shares[at] = Math.min(count, Math.ceil(left / (byCount.length - done)));
    left -= shares[at];
  }
  return shares;
};

/** In the order of the files, with nothing for one that can't be opened. */
export const readPictures = async (
  { files, room, isTouch, isDrawing }: PicturesRequest,
  draw: DrawPicture
): Promise<(SeenDocument | undefined)[]> => {
  const start = performance.now();
  const isLate = () => performance.now() - start > TIME_LIMIT_MS;
  const maxBytes = (isTouch ? 10 : 25) * 1024 * 1024;
  // Decoding takes four bytes a pixel.
  const maxPixels = isTouch ? 25_000_000 : 50_000_000;
  let bytesLeft = room * MAX_JPEG_BYTES;

  const opened: { document?: OpenDocument; candidates: Candidate[] }[] = [];
  for (const { kind, file, maxChars } of files) {
    const document = await toBytes(file)
      .then((bytes) => openDocument(bytes, kind, maxChars))
      .catch(() => undefined);
    opened.push({
      document,
      candidates: document ? await findCandidates(document, { maxPixels, isLate }) : [],
    });
  }
  const shares = shareRoom(
    opened.map(({ candidates }) => candidates.length),
    room
  );

  const seen: (SeenDocument | undefined)[] = [];
  for (const [at, { document, candidates }] of opened.entries()) {
    if (!document) {
      seen.push(undefined);
      continue;
    }
    // The largest, as icons and logos matter less.
    const bySize = [...candidates].sort((a, b) => b.area - a.area);
    const chosen = shares[at];
    const images: SeenPicture[] = [];
    for (const { picture } of isDrawing ? bySize.slice(0, chosen * MAX_TRIES) : []) {
      if (images.length === chosen || isLate()) break;
      try {
        const part = await document.readBytes(picture.path!, maxBytes);
        const header = part?.isWhole ? readImageHeader(part.bytes) : undefined;
        if (!part || !header || header.width * header.height > maxPixels) continue;
        const drawn = await draw(part.bytes, header, picture);
        if (drawn.size > bytesLeft) continue;
        bytesLeft -= drawn.size;
        const { number, places } = picture;
        images.push({ number, places, data: await toBase64(drawn) });
      } catch {
        // Damaged. The next largest takes its place, and the text says that it isn't sent.
      }
    }
    images.sort((a, b) => a.number - b.number);
    const numbers = new Set(
      (isDrawing ? images : bySize.slice(0, chosen).map(({ picture }) => picture)).map(
        ({ number }) => number
      )
    );
    const { pieces: _pieces, ...text } = document.document;
    seen.push({
      ...text,
      // With none sent, their numbers would say nothing.
      ...(numbers.size && document.describe(numbers)),
      sent: numbers.size,
      chosen,
      images,
    });
  }
  return seen;
};
