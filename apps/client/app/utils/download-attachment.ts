import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';

import { downloadBlob } from '@/utils';
import { FILE_MISSING_TEXT, toFile } from '@/utils/stored-files';

/** Saves a file as it was attached, wherever it is kept. */
export const downloadAttachment = async (attachment: ImageAttachment) => {
  try {
    const file = await toFile(attachment);
    if (file) downloadBlob(file, attachment.name);
    else toast.error(FILE_MISSING_TEXT);
  } catch (error) {
    console.error('Failed to download a file:', error);
    toast.error("Couldn't download the file");
  }
};
