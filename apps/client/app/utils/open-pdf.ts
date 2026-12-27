import type { ImageAttachment } from 'utils';

import { downloadBlob, PDF_MEDIA_TYPE } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { DemoFileError } from '@/utils/demo-files';
import { hasPdfMark, PDF_MARK_WITHIN } from '@/utils/pdf';
import { isPointer, readStoredFile } from '@/utils/stored-files';

const FREE_AFTER_MS = 60_000;

/** Phones often have no viewer in the browser, which then saves the PDF or hands it to an app. */
export const opensPdfInTab = () => navigator.pdfViewerEnabled !== false;

const readPdf = async (attachment: ImageAttachment) => {
  const file = await readStoredFile(attachment);
  if (!file) return 'missing';
  const start = new Uint8Array(await file.slice(0, PDF_MARK_WITHIN).arrayBuffer());
  return hasPdfMark(start) ? file.slice(0, file.size, PDF_MEDIA_TYPE) : 'not-pdf';
};

const decodePdf = ({ dataUrl }: ImageAttachment) => {
  try {
    const bytes = decodeDataUrl(dataUrl);
    return hasPdfMark(bytes) ? new Blob([bytes], { type: PDF_MEDIA_TYPE }) : 'not-pdf';
  } catch {
    return 'not-pdf';
  }
};

/**
 * Opens a PDF in the browser's own viewer, in a new tab, or saves it where there is none. Call it in the press itself, or the browser
 * takes the tab for a pop-up. The file is outside input: whatever it claims to be, the tab is told
 * that it is a PDF, and it can't reach this window.
 */
export const openPdf = async (
  attachment: ImageAttachment,
  page?: number
): Promise<'opened' | 'blocked' | 'missing' | 'not-loaded' | 'not-pdf'> => {
  const isStored = isPointer(attachment);
  // One kept apart is read only after the press, by when no tab may be opened any more.
  const waiting = isStored && opensPdfInTab() ? window.open('', '_blank') : undefined;
  if (waiting === null) return 'blocked';
  if (waiting) waiting.opener = null;
  const file = isStored
    ? await readPdf(attachment).catch((error: unknown) =>
        error instanceof DemoFileError ? ('not-loaded' as const) : ('missing' as const)
      )
    : decodePdf(attachment);
  if (typeof file === 'string') {
    waiting?.close();
    return file;
  }
  // It would only be saved from there, and leave an empty tab behind.
  if (!opensPdfInTab()) {
    downloadBlob(file, attachment.name);
    return 'opened';
  }
  const url = URL.createObjectURL(file);
  // Not with `noopener`, which hides whether the tab was blocked.
  const address = page ? `${url}#page=${page}` : url;
  const tab = waiting ?? window.open(address, '_blank');
  if (!tab) {
    URL.revokeObjectURL(url);
    return 'blocked';
  }
  if (waiting) waiting.location.replace(address);
  else tab.opener = null;
  // Kept while the tab is open, as reloading it or saving from it reads the address again.
  const timer = setInterval(() => {
    if (!tab.closed) return;
    clearInterval(timer);
    URL.revokeObjectURL(url);
  }, FREE_AFTER_MS);
  return 'opened';
};
