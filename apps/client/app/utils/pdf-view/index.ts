import type { ImageAttachment } from 'utils';

import { isTouchDevice } from '@/utils';
import { DemoFileError } from '@/utils/demo-files';
import { hasPdfMark, PDF_MARK_WITHIN } from '@/utils/pdf';
import { PdfTextError, type PdfProblem } from '@/utils/pdf-text/read';
import { loadPdfJs } from '@/utils/pdfjs';
import { toFile } from '@/utils/stored-files';
import { openPdfView, type PdfView } from './open';

export type { PdfView } from './open';

export type PdfViewProblem = PdfProblem | 'missing' | 'not-loaded';

const PIECE_BYTES = 4_000_000;

/** Whether it needs a password. Only a protected one is opened to find out, as that takes a worker. */
export const isPdfLocked = async (attachment: ImageAttachment, signal: AbortSignal) => {
  const file = await toFile(attachment);
  const mark = '/Encrypt';
  let isProtected = false;
  for (let at = 0; file && at < file.size && !isProtected; at += PIECE_BYTES) {
    const piece = await file.slice(at, at + PIECE_BYTES + mark.length).arrayBuffer();
    signal.throwIfAborted();
    isProtected = new TextDecoder('latin1').decode(piece).includes(mark);
  }
  if (!isProtected) return false;
  const opened = await openPdfFile(attachment, signal);
  if ('problem' in opened) return opened.problem === 'locked';
  opened.close();
  return false;
};

/** Opens a PDF to be drawn, or says why it can't be. Close what it gives. */
export const openPdfFile = async (
  attachment: ImageAttachment,
  signal: AbortSignal
): Promise<PdfView | { problem: PdfViewProblem }> => {
  try {
    const file = await toFile(attachment);
    if (!file) return { problem: 'missing' };
    const start = new Uint8Array(await file.slice(0, PDF_MARK_WITHIN).arrayBuffer());
    if (!hasPdfMark(start)) return { problem: 'damaged' };
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const reader = await loadPdfJs().catch(() => {
      throw new PdfTextError('unavailable');
    });
    return await openPdfView(bytes, {
      ...reader,
      readData: async (kind, name) => (await import('./data-files')).readPdfData(kind, name),
      isTouch: isTouchDevice(),
      signal,
    });
  } catch (error) {
    if (!signal.aborted) console.error('Failed to open a PDF:', error);
    if (error instanceof DemoFileError) return { problem: 'not-loaded' };
    return { problem: error instanceof PdfTextError ? error.problem : 'unavailable' };
  }
};
