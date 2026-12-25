import { decodeDataUrl } from '@/utils/data-url';

const FREE_AFTER_MS = 60_000;

/** Some PDFs have a few other bytes first, and viewers look for the mark as far as this. */
const isPdf = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes.subarray(0, 1024)).includes('%PDF-');

/**
 * Opens a PDF in the browser's own viewer, in a new tab. Call it in the press itself, or the browser
 * takes the tab for a pop-up. The file is outside input: whatever it claims to be, the tab is told
 * that it is a PDF, and it can't reach this window.
 */
export const openPdf = (dataUrl: string): 'opened' | 'blocked' | 'not-pdf' => {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = decodeDataUrl(dataUrl);
  } catch {
    return 'not-pdf';
  }
  if (!isPdf(bytes)) return 'not-pdf';
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  // Not with `noopener`, which hides whether the tab was blocked.
  const tab = window.open(url, '_blank');
  if (!tab) {
    URL.revokeObjectURL(url);
    return 'blocked';
  }
  tab.opener = null;
  // Kept while the tab is open, as reloading it or saving from it reads the address again.
  const timer = setInterval(() => {
    if (!tab.closed) return;
    clearInterval(timer);
    URL.revokeObjectURL(url);
  }, FREE_AFTER_MS);
  return 'opened';
};
