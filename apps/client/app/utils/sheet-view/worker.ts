import { decodeDataUrl } from '../data-url';
import createReader from './read';
import type { SheetAnswer, SheetRequest } from './types';

let reader: ReturnType<typeof createReader> | undefined;

const open = async (file: Blob | string) =>
  createReader(
    typeof file === 'string' ? decodeDataUrl(file) : new Uint8Array(await file.arrayBuffer())
  );

const answer = async ({ file, at, isTouch }: Omit<SheetRequest, 'id'>): Promise<SheetAnswer> => {
  try {
    if (file) reader = open(file);
    if (!reader) return { problem: 'unavailable' };
    const { book, readSheet } = await reader;
    const wanted = at ?? book.active;
    return { book, at: wanted, sheet: await readSheet(wanted, isTouch) };
  } catch {
    return { problem: 'damaged' };
  }
};

self.onmessage = ({ data }: MessageEvent<SheetRequest>) => {
  void answer(data).then((result) => self.postMessage({ id: data.id, answer: result }));
};
