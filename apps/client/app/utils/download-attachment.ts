import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';

import { downloadBlob } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { FILE_MISSING_TEXT, isPointer, readStoredFile } from '@/utils/stored-files';

/** Saves a file as it was attached, wherever it is kept. */
export const downloadAttachment = async (attachment: ImageAttachment) => {
  const { dataUrl, mediaType, name } = attachment;
  try {
    const file = isPointer(attachment)
      ? await readStoredFile(attachment)
      : new Blob([decodeDataUrl(dataUrl)], { type: mediaType });
    if (file) downloadBlob(file, name);
    else toast.error(FILE_MISSING_TEXT);
  } catch (error) {
    console.error('Failed to download a file:', error);
    toast.error("Couldn't download the file");
  }
};
