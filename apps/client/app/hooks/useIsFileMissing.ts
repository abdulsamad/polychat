import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import { useIsStaticExport } from '@/components/Message/static-export';
import { getChatFile } from '@/utils/lforage';
import { isPointer } from '@/utils/stored-files';

/** Whether the browser no longer has a file kept apart from its message. */
export const useIsFileMissing = (attachment: ImageAttachment) => {
  const isStaticExport = useIsStaticExport();
  const [missing, setMissing] = useState<ImageAttachment>();

  useEffect(() => {
    if (!isPointer(attachment) || !attachment.fileId) return;
    let isCurrent = true;
    // Only whether it is there: reading each file of a chat to check it would slow the chat down.
    void getChatFile(attachment.fileId).then(
      (file) => isCurrent && setMissing(file ? undefined : attachment),
      // Not known to be gone: using it says what went wrong.
      (error) => console.error('Failed to look for a file', error)
    );
    return () => {
      isCurrent = false;
    };
  }, [attachment]);

  // An export has its files in it already, but for those that are gone.
  return isPointer(attachment) && (isStaticExport || missing === attachment);
};
