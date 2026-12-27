import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import { describeFirstRows, describePartlyRead, isOfficeFile } from '@/utils/python/chat-files';
import { withFile } from '@/utils/stored-files';

/** Says when a composer's Office and Parquet files are too long for its models to read whole. */
const usePartlyReadNote = (
  files: readonly ImageAttachment[],
  {
    isFree,
    runsPython,
    count = 1,
    reserved = 0,
  }: { isFree: boolean; runsPython: boolean; count?: number; reserved?: number }
) => {
  const [notes, setNotes] = useState<{ documents?: string; tables?: string }>({});
  const cutFiles = isFree || !runsPython ? files.filter(isOfficeFile) : [];
  const key = cutFiles.map(({ id }) => id).join(' ');

  useEffect(() => {
    let isCurrent = true;
    setNotes({});
    if (!key) return;
    void Promise.all(cutFiles.map(withFile))
      .then(async (loaded) => ({
        documents: await describePartlyRead(loaded, { isFree, reserved }),
        tables: await describeFirstRows(loaded, { isFree, count }),
      }))
      .then(
        (next) => isCurrent && setNotes(next),
        (error) => console.error('Failed to measure a file:', error)
      );
    return () => {
      isCurrent = false;
    };
    // The files are named by their ids, which never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, isFree, count, reserved]);

  return {
    partlyReadNote: [notes.documents, notes.tables].filter(Boolean).join(' ') || undefined,
    /** It already says to use an own key, or what else to do. */
    isAdviceGiven: Boolean(notes.documents),
  };
};

export default usePartlyReadNote;
