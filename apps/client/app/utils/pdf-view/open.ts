/*
 * Draws the pages of a PDF. Nothing in the file runs, no link in it works, and nothing it names is
 * loaded. `index.ts` is the page's way in: this is apart from it so that tests can run it.
 */
import type * as PdfJs from 'pdfjs-dist';

import { PDF_LIMITS, PdfTextError, readPage, toPdfError } from '@/utils/pdf-text/read';
import { getDrawScale, type PageSize } from './layout';

export interface PdfView {
  /** Of the pages that can be shown, which a very long file has more than. */
  shownCount: number;
  pageCount: number;
  firstSize: PageSize;
  /** Fills the canvas. Rejects when the page is broken, takes too long or the signal ends it. */
  draw: (
    page: number,
    canvas: HTMLCanvasElement,
    shown: {
      width: number;
      density: number;
      signal: AbortSignal;
      /** Told before the page is drawn. */
      onSize: (size: PageSize) => void;
    }
  ) => Promise<void>;
  /** A page's text, for screen readers. Nothing when it can't be read or the signal ends it. */
  readText: (page: number, signal: AbortSignal) => Promise<string | undefined>;
  /** Ends the worker too. */
  close: () => void;
}

interface PdfDrawer {
  pdfjs: Pick<typeof PdfJs, 'getDocument' | 'PDFWorker' | 'VerbosityLevel'>;
  worker?: Worker;
  readData: (kind: string, filename: string) => Promise<Uint8Array>;
  isTouch: boolean;
  signal: AbortSignal;
  openMs?: number;
}

const DRAW_LIMIT_MS = 20_000;
const TEXT_LIMIT_MS = 5_000;
const MAX_PAGE_CHARS = 50_000;
const CLOSE_LIMIT_MS = 1_000;

/** pdf.js removes a file's fonts from the page only once its worker answers, which a stuck one never does. */
const removeFonts = (docId: string) => {
  if (typeof document === 'undefined') return;
  for (const font of [...document.fonts])
    if (font.family.replace(/["']/g, '').startsWith(`g_${docId}_`)) document.fonts.delete(font);
};

const toSize = (page: PdfJs.PDFPageProxy): PageSize => {
  const { width, height } = page.getViewport({ scale: 1 });
  // An unusable size still gets a page to say so on.
  return width > 0 && height > 0 && Number.isFinite(width * height)
    ? { width, height }
    : { width: 612, height: 792 };
};

/** Takes `bytes` over: they can't be used afterwards. Rejects with a `PdfTextError`. */
export const openPdfView = async (
  bytes: Uint8Array,
  { pdfjs, worker, readData, isTouch, signal, openMs = 60_000 }: PdfDrawer
): Promise<PdfView> => {
  const port = worker && new pdfjs.PDFWorker({ port: worker as unknown as null });
  const task = pdfjs.getDocument({
    data: bytes,
    ...(port && { worker: port }),
    BinaryDataFactory: class {
      fetch({ kind, filename }: { kind: string; filename: string }) {
        return readData(kind, filename);
      }
    },
    useWorkerFetch: false,
    enableXfa: false,
    disableWorkerRendering: true,
    // Larger pictures are left out: one decoded takes four bytes for each of these.
    maxImageSize: isTouch ? 50_000_000 : 100_000_000,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  let isClosed = false;
  const close = () => {
    if (isClosed) return;
    isClosed = true;
    signal.removeEventListener('abort', close);
    const end = () => {
      clearTimeout(stuck);
      worker?.terminate();
      removeFonts(task.docId);
    };
    // Ended before it answers, the worker would leave the file's fonts in the page.
    const stuck = setTimeout(end, CLOSE_LIMIT_MS);
    void task.destroy().then(end, end);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PdfTextError('too-slow')), openMs);
    worker?.addEventListener('error', () => reject(new PdfTextError('unavailable')));
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  stopped.catch(() => {});
  signal.addEventListener('abort', close);
  try {
    signal.throwIfAborted();
    const pdf = await Promise.race([task.promise, stopped]);
    if (pdf.numPages < 1) throw new PdfTextError('damaged');
    const firstPage = pdf.getPage(1).then(toSize, () => ({ width: 612, height: 792 }));
    const firstSize = await Promise.race([firstPage, stopped]);
    const drawPage: PdfView['draw'] = async (number, canvas, shown) => {
      const page = await pdf.getPage(number);
      shown.signal.throwIfAborted();
      const size = toSize(page);
      shown.onSize(size);
      const scale = getDrawScale(size, {
        shownWidth: shown.width,
        density: shown.density,
        maxPixels: isTouch ? 6_000_000 : 16_000_000,
      });
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const drawing = page.render({ canvas, viewport });
      const cancel = () => drawing.cancel();
      shown.signal.addEventListener('abort', cancel);
      try {
        await drawing.promise;
      } finally {
        shown.signal.removeEventListener('abort', cancel);
        page.cleanup();
      }
    };
    const drawInTime: PdfView['draw'] = async (number, canvas, shown) => {
      shown.signal.throwIfAborted();
      if (isClosed) throw new PdfTextError('unavailable');
      const limit = new AbortController();
      const signal = AbortSignal.any([shown.signal, limit.signal]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const watch = () => {
        // Browsers hold drawing back in a tab that isn't looked at.
        timer = setTimeout(
          () => (document.hidden ? watch() : limit.abort(new PdfTextError('too-slow'))),
          DRAW_LIMIT_MS
        );
      };
      watch();
      const ended = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
      try {
        await Promise.race([drawPage(number, canvas, { ...shown, signal }), ended]);
      } finally {
        clearTimeout(timer);
      }
    };
    const readText: PdfView['readText'] = async (number, signal) => {
      if (signal.aborted || isClosed) return undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), TEXT_LIMIT_MS);
        signal.addEventListener('abort', () => resolve(undefined));
      });
      const read = async () => {
        const page = await pdf.getPage(number);
        return readPage(page, MAX_PAGE_CHARS).finally(() => page.cleanup());
      };
      return Promise.race([read().catch(() => undefined), limit]).finally(() =>
        clearTimeout(timer)
      );
    };
    let last: Promise<unknown> = Promise.resolve();
    return {
      pageCount: pdf.numPages,
      shownCount: Math.min(pdf.numPages, PDF_LIMITS.pages),
      firstSize,
      // One at a time, as they share a worker: a slow page would use up its neighbours' time.
      draw: (...page) => {
        const drawing = last.then(() => drawInTime(...page));
        last = drawing.catch(() => {});
        return drawing;
      },
      readText: (...page) => {
        const reading = last.then(() => readText(...page));
        last = reading;
        return reading;
      },
      close,
    };
  } catch (error) {
    close();
    throw signal.aborted ? error : toPdfError(error);
  } finally {
    clearTimeout(timer);
  }
};
