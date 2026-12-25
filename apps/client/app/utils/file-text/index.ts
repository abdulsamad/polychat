/*
 * What a file's card can open, and the text of a document, read in a worker that ends with the view.
 * The text stays in memory while it is shown: never in the chat, in storage or in a log.
 */
import type { ImageAttachment } from 'utils';

import { DOCX_MEDIA_TYPE, isDrawableImage } from '@/utils';
import { isDocument, isTextFile, MAX_FULL_TEXT_CHARS } from '@/utils/python/chat-files';
import { isPointer, readStoredFile } from '@/utils/stored-files';
import type { FileTextRequest, FileTextResult } from './read';

const TIME_LIMIT_MS = 30_000;

/** How a file opens. Pictures and data files have views of their own, and the rest have none. */
export const getFileOpening = (attachment: ImageAttachment) => {
  const isHere = attachment.dataUrl.startsWith('data:');
  if (isDrawableImage(attachment)) return attachment.dataUrl ? 'picture' : undefined;
  if (attachment.mediaType === 'application/pdf') return isHere ? 'pdf' : undefined;
  if (!isDocument(attachment) && !isTextFile(attachment)) return undefined;
  return isHere || isPointer(attachment) ? 'text' : undefined;
};

/** Reads a file's text. Ends with the signal, and then never answers. */
export const readTextOfFile = async (
  attachment: ImageAttachment,
  signal: AbortSignal
): Promise<FileTextResult> => {
  const file = isPointer(attachment) ? await readStoredFile(attachment) : attachment.dataUrl;
  if (!file) return { problem: 'missing' };
  const request: FileTextRequest = {
    file,
    kind: !isDocument(attachment)
      ? 'text'
      : attachment.mediaType === DOCX_MEDIA_TYPE
        ? 'word'
        : 'powerpoint',
    maxChars: MAX_FULL_TEXT_CHARS,
  };
  return new Promise((resolve) => {
    if (signal.aborted) return;
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = (result: FileTextResult) => {
      end();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ problem: 'too-slow' }), TIME_LIMIT_MS);
    const end = () => {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort', end);
    };
    signal.addEventListener('abort', end);
    worker.onmessage = ({ data }: MessageEvent<FileTextResult>) => finish(data);
    // The app may have been updated since this tab opened, or the browser is out of memory.
    worker.onerror = () => finish({ problem: 'unavailable' });
    worker.postMessage(request);
  });
};
