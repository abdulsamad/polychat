import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import { describePartlyRead, isDocument, isOfficeFile } from '@/utils/python/chat-files';
import { withFile } from '@/utils/stored-files';

/** Says when a composer's Word and PowerPoint files are too long for its model to read whole. */
const usePartlyReadNote = (
  files: readonly ImageAttachment[],
  { isFree, runsPython }: { isFree: boolean; runsPython: boolean }
) => {
  const [note, setNote] = useState<string>();
  const canBeCut = (isFree || !runsPython) && files.some(isDocument);
  const documents = canBeCut ? files.filter(isOfficeFile) : [];
  const key = documents.map(({ id }) => id).join(' ');

  useEffect(() => {
    let isCurrent = true;
    setNote(undefined);
    if (!key) return;
    void Promise.all(documents.map(withFile))
      .then((loaded) => describePartlyRead(loaded, { isFree }))
      .then(
        (next) => isCurrent && setNote(next),
        (error) => console.error('Failed to measure a document:', error)
      );
    return () => {
      isCurrent = false;
    };
    // The files are named by their ids, which never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, isFree]);

  return note;
};

export default usePartlyReadNote;
