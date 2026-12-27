/* PDF text on the page. pdf.js is large and loads only when a PDF has to be read. */
import { PdfTextError, readPdf, type PdfText } from './read';

export { hasPageText, PdfTextError, type PdfProblem, type PdfText } from './read';

const read = async (file: Blob) => {
  const load = async () => {
    const [pdfjs, { default: address }] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]);
    return {
      pdfjs,
      worker: new Worker(address, { type: 'module' }),
      readCharMap: async (name: string) => (await import('./char-maps')).readCharMap(name),
    };
  };
  const reader = await load().catch(() => {
    throw new PdfTextError('unavailable');
  });
  return readPdf(new Uint8Array(await file.arrayBuffer()), reader);
};

let last: Promise<unknown> = Promise.resolve();

/** One file after the other, so large ones take no more memory than they have to. */
export const readPdfText = (file: Blob): Promise<PdfText> => {
  const next = last.then(() => read(file));
  last = next.catch(() => {});
  return next;
};
