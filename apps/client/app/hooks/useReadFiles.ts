import { useCallback } from 'react';
import { useAtom, useStore, type PrimitiveAtom } from 'jotai';
import { toast } from 'sonner';

import type { ReadingFile } from '@/store';
import { getFileMediaType } from '@/utils';
import { readAttachments, type FileToAttach } from '@/utils/read-attachments';

/** Reads files for a composer, which shows those still being read: a large one takes a moment. */
const useReadFiles = (filesAtom: PrimitiveAtom<ReadingFile[]>) => {
  const store = useStore();
  const [readingFiles, setReadingFiles] = useAtom(filesAtom);

  const cancelReading = useCallback(
    (id: string) => setReadingFiles((current) => current.filter((file) => file.id !== id)),
    [setReadingFiles]
  );

  const readFiles = useCallback(
    async (files: readonly FileToAttach[]) => {
      const reading = new Map(
        files.map((file) => {
          const { name, size } = file;
          return [file, { id: crypto.randomUUID(), name, size, mediaType: getFileMediaType(file) }];
        })
      );
      setReadingFiles((current) => [...current, ...reading.values()]);
      try {
        const { attachments, problem } = await readAttachments(files, (file) =>
          store.get(filesAtom).includes(reading.get(file)!)
        );
        if (problem) toast.error(problem, { duration: 8000 });
        return attachments;
      } finally {
        for (const { id } of reading.values()) cancelReading(id);
      }
    },
    [cancelReading, filesAtom, setReadingFiles, store]
  );

  return { readingFiles, readFiles, cancelReading };
};

/** Why Send has to wait. */
export const describeReading = ([first, ...others]: readonly ReadingFile[]) =>
  first &&
  `Still reading ${first.name}${others.length ? ` and ${others.length} more` : ''}. Try again in a moment.`;

export default useReadFiles;
