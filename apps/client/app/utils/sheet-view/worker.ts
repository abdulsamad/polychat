import { decodeDataUrl } from '../data-url';
import { NotCsvError } from '../data-check/parse';
import createReader from './read';
import createCsvReader from './read-csv';
import type { SheetAnswer, SheetRequest } from './types';

let reader: ReturnType<typeof createReader | typeof createCsvReader> | undefined;

const open = async (file: Blob | string, isCsv?: boolean, size?: number) => {
  const bytes =
    typeof file === 'string' ? decodeDataUrl(file) : new Uint8Array(await file.arrayBuffer());
  return isCsv ? createCsvReader(bytes, size) : createReader(bytes);
};

const answer = async ({
  file,
  isCsv,
  size,
  at,
  isTouch,
}: Omit<SheetRequest, 'id'>): Promise<SheetAnswer> => {
  try {
    if (file) reader = open(file, isCsv, size);
    if (!reader) return { problem: 'unavailable' };
    const { book, readSheet } = await reader;
    const wanted = at ?? book.active;
    return { book, at: wanted, sheet: await readSheet(wanted, isTouch) };
  } catch (error) {
    return { problem: error instanceof NotCsvError ? 'not-csv' : 'damaged' };
  }
};

self.onmessage = ({ data }: MessageEvent<SheetRequest>) => {
  void answer(data).then((result) => self.postMessage({ id: data.id, answer: result }));
};
