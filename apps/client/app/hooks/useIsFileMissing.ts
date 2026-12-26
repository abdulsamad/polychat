import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import { useIsStaticExport } from '@/components/Message/static-export';
import { isDemoFile } from '@/utils/demo-files';
import { getChatFile } from '@/utils/lforage';
import { isPointer } from '@/utils/stored-files';

const isHere = async (fileId: string) => isDemoFile(fileId) || Boolean(await getChatFile(fileId));

/** The ids of those that this browser no longer has. */
export const useMissingFiles = (files: readonly ImageAttachment[]) => {
  const [missing, setMissing] = useState<readonly string[]>([]);

  useEffect(() => {
    let isCurrent = true;
    setMissing([]);
    const find = async () => {
      const gone: string[] = [];
      for (const file of files) {
        if (isPointer(file) && file.fileId && !(await isHere(file.fileId))) gone.push(file.id);
      }
      if (isCurrent && gone.length) setMissing(gone);
    };
    find().catch((error) => console.error('Failed to look for a file', error));
    return () => {
      isCurrent = false;
    };
  }, [files]);

  return missing;
};

/** Whether the browser no longer has a file kept apart from its message. */
export const useIsFileMissing = (attachment: ImageAttachment) => {
  const isStaticExport = useIsStaticExport();
  const [missing, setMissing] = useState<ImageAttachment>();

  useEffect(() => {
    if (!isPointer(attachment) || !attachment.fileId) return;
    let isCurrent = true;
    // Only whether it is there: reading each file of a chat to check it would slow the chat down.
    void isHere(attachment.fileId).then(
      (isFound) => isCurrent && setMissing(isFound ? undefined : attachment),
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
