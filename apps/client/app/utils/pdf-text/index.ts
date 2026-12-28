/* PDF text on the page. */
import { loadPdfJs } from '@/utils/pdfjs';
import { PdfTextError, readPdf, type PdfText } from './read';

export { hasPageText, PdfTextError, type PdfProblem, type PdfText } from './read';

const read = async (file: Blob) => {
  const reader = await loadPdfJs().catch(() => {
    throw new PdfTextError('unavailable');
  });
  return readPdf(new Uint8Array(await file.arrayBuffer()), {
    ...reader,
    readCharMap: async (name) => (await import('./char-maps')).readCharMap(name),
  });
};

let last: Promise<unknown> = Promise.resolve();

/** One file after the other, so large ones take no more memory than they have to. */
export const readPdfText = (file: Blob): Promise<PdfText> => {
  const next = last.then(() => read(file));
  last = next.catch(() => {});
  return next;
};
