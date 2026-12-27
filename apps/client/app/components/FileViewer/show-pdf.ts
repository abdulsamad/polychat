import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';

import { DEMO_FILE_PROBLEM } from '@/utils/demo-files';
import { openPdf } from '@/utils/open-pdf';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';

/** Opens a PDF, or says why it can't. Call it in the press itself, as `openPdf`. */
export const showPdf = async (attachment: ImageAttachment, page?: number) => {
  const result = await openPdf(attachment, page);
  if (result === 'blocked') {
    toast.error('Your browser blocked the new tab', {
      description: 'Allow pop-ups for PolyChat, or download the file.',
    });
  } else if (result === 'missing') {
    toast.error(FILE_MISSING_TEXT);
  } else if (result === 'not-loaded') {
    toast.error(DEMO_FILE_PROBLEM.title, { description: DEMO_FILE_PROBLEM.detail });
  } else if (result === 'not-pdf') {
    toast.error("This file can't be opened as a PDF", {
      description: 'It may be damaged or another kind of file. You can still download it.',
    });
  }
};
