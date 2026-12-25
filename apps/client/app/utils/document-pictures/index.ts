/*
 * The pictures inside Word and PowerPoint files, for models that read images. They are read from the
 * file each time a message is sent, in a worker, and never stored.
 */
import type { ImageAttachment } from 'utils';

import { DOCX_MEDIA_TYPE, isTouchDevice } from '@/utils';
import type { PicturesRequest, SeenDocument } from './read';

export type { SeenDocument } from './read';

/**
 * In one request, with the pictures and PDF files attached to it. Claude refuses pictures over
 * 2,000 pixels a side once there are more, and 20 cost about as much as a long document.
 */
export const MAX_SENT_PICTURES = 20;

/** Attached files that take the place of a picture. */
export const countSentFiles = (files: readonly Pick<ImageAttachment, 'mediaType'>[]) =>
  files.filter(({ mediaType }) => /^image\/|^application\/pdf$/.test(mediaType)).length;

const TIME_LIMIT_MS = 30_000;

type SeenDocuments = (SeenDocument | undefined)[];

const read = (request: PicturesRequest) =>
  new Promise<SeenDocuments | undefined>((resolve) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = (seen?: SeenDocuments) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(seen);
    };
    const timer = setTimeout(finish, TIME_LIMIT_MS);
    worker.onmessage = ({ data }: MessageEvent<SeenDocuments | undefined>) => finish(data);
    // The app may have been updated since this tab opened, or the browser is out of memory.
    worker.onerror = () => finish();
    worker.postMessage(request);
  });

/** Columns of a comparison ask for the same at once. */
const running = new Map<string, ReturnType<typeof read>>();

/** Nothing for a file that can't be opened, or at all when no pictures can be read here. */
export const readDocumentPictures = (
  files: readonly { file: ImageAttachment; maxChars: number }[],
  { room, isDrawing = true }: { room: number; isDrawing?: boolean }
) => {
  const key = JSON.stringify([
    files.map(({ file, maxChars }) => [file.id, maxChars]),
    room,
    isDrawing,
  ]);
  const known = running.get(key);
  if (known) return known;
  const seen = read({
    files: files.map(({ file, maxChars }) => ({
      file: file.dataUrl,
      kind: file.mediaType === DOCX_MEDIA_TYPE ? 'word' : 'powerpoint',
      maxChars,
    })),
    room,
    isDrawing,
    isTouch: isTouchDevice(),
  }).finally(() => running.delete(key));
  running.set(key, seen);
  return seen;
};
