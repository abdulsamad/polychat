/*
 * The text of a PDF, page by page. Nothing here runs what is in the file or loads anything it names.
 * `index.ts` is the page's way in: this is apart from it so that tests can run it without a browser.
 */
import type * as PdfJs from 'pdfjs-dist';

export type PdfProblem = 'locked' | 'damaged' | 'too-slow' | 'unavailable';

export class PdfTextError extends Error {
  constructor(readonly problem: PdfProblem) {
    super(problem);
  }
}

export interface PdfText {
  pageCount: number;
  /** In order, from the first page. Shorter than `pageCount` when reading stopped at a limit. */
  pages: string[];
  isWhole: boolean;
}

export interface PdfLimits {
  pages: number;
  chars: number;
  /** For the whole file. What was read by then is kept. */
  ms: number;
}

export const PDF_LIMITS: PdfLimits = { pages: 2_000, chars: 2_000_000, ms: 60_000 };

/** Fewer than this many letters and digits is a page without text: a stamp or a page number. */
const MIN_PAGE_LETTERS = 20;

export const hasPageText = (text: string) => {
  let letters = 0;
  for (const _letter of text.matchAll(/[\p{L}\p{N}]/gu)) {
    letters += 1;
    if (letters >= MIN_PAGE_LETTERS) return true;
  }
  return false;
};

/** Private characters stand for nothing: a font without a map to real ones gives them. */
export const cleanPage = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Surrogate}/gu, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/g, '')
    // Not with a pattern: one takes ages over a crafted page of nothing but spaces.
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export const toPdfError = (error: unknown): PdfTextError => {
  if (error instanceof PdfTextError) return error;
  return new PdfTextError(
    (error as Error | undefined)?.name === 'PasswordException' ? 'locked' : 'damaged'
  );
};

interface PdfReader {
  pdfjs: Pick<typeof PdfJs, 'getDocument' | 'PDFWorker' | 'VerbosityLevel'>;
  /** Where pdf.js reads the file, so that a file that never ends can be stopped. */
  worker?: Worker;
  /** One of the maps that some Chinese, Japanese and Korean files need and don't hold. */
  readCharMap: (name: string) => Promise<Uint8Array>;
  limits?: PdfLimits;
}

/** The text of one page, up to `maxChars`. */
export const readPage = async (page: PdfJs.PDFPageProxy, maxChars: number) => {
  const reader = page.streamTextContent().getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return cleanPage(text);
    for (const item of value.items)
      if ('str' in item) text += `${item.str}${item.hasEOL ? '\n' : ''}`;
    // No page is read after this one, and closing the file ends what is left of it.
    if (text.length > maxChars) return cleanPage(text.slice(0, maxChars));
  }
};

/** Takes `bytes` over: they can't be used afterwards. Rejects with a `PdfTextError`. */
export const readPdf = async (
  bytes: Uint8Array,
  { pdfjs, worker, readCharMap, limits = PDF_LIMITS }: PdfReader
): Promise<PdfText> => {
  const port = worker && new pdfjs.PDFWorker({ port: worker as unknown as null });
  const task = pdfjs.getDocument({
    data: bytes,
    ...(port && { worker: port }),
    BinaryDataFactory: class {
      fetch({ kind, filename }: { kind: string; filename: string }) {
        // Fonts only change how a page looks.
        if (kind !== 'cMapUrl') return Promise.reject(new Error('Not needed for text'));
        return readCharMap(filename);
      }
    },
    useWorkerFetch: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    disableWorkerRendering: true,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let isOutOfTime = false;
  const stopped = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      isOutOfTime = true;
      reject(new PdfTextError('too-slow'));
    }, limits.ms);
    // The app may have been updated since this tab opened, or the browser is out of memory.
    worker?.addEventListener('error', () => reject(new PdfTextError('unavailable')));
  });
  stopped.catch(() => {});

  const pages: string[] = [];
  let pageCount = 0;
  let chars = 0;
  try {
    const pdf = await Promise.race([task.promise, stopped]);
    pageCount = pdf.numPages;
    for (let number = 1; number <= Math.min(pageCount, limits.pages); number += 1) {
      const room = limits.chars - chars;
      if (room <= 0) break;
      const read = async () => {
        // One broken page doesn't cost the others.
        const page = await pdf.getPage(number).catch(() => undefined);
        const text = page ? await readPage(page, room).catch(() => '') : '';
        page?.cleanup();
        return text;
      };
      const text = await Promise.race([read(), stopped]);
      pages.push(text);
      chars += text.length;
    }
    return { pageCount, pages, isWhole: pages.length === pageCount && chars < limits.chars };
  } catch (error) {
    if (isOutOfTime && pages.length) return { pageCount, pages, isWhole: false };
    throw toPdfError(error);
  } finally {
    clearTimeout(timer);
    void task.destroy().catch(() => {});
    worker?.terminate();
  }
};
