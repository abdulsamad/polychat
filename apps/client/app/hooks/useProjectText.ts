import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import {
  HOSTED_PROJECT_CHARS,
  PROJECT_CHARS,
  readProjectFiles,
  writeProjectText,
  type ProjectFileRead,
  type ProjectFileShare,
} from '@/utils/project-files';

interface ReadProject {
  files: readonly ImageAttachment[];
  reads: ProjectFileRead[];
  /** What a model on an own key gets of each, and what a free one does. */
  own: ProjectFileShare[];
  free: ProjectFileShare[];
  /** How long the text is that free models get. */
  freeChars: number;
}

/**
 * What chats get of a project's files, worked out as it is for a request. Reading them here also
 * has them ready for the first prompt. When the files change, what was known of them stays until the
 * new ones are read, and isn't `isCurrent`.
 */
const useProjectText = (
  files: readonly ImageAttachment[],
  { runsPython = true, hostedChars = HOSTED_PROJECT_CHARS } = {}
) => {
  const [read, setRead] = useState<ReadProject & { runsPython: boolean }>();

  useEffect(() => {
    if (!files.length) return;
    let isCurrent = true;
    const work = async () => {
      const reads = await readProjectFiles(files);
      const own = await writeProjectText(reads, { limit: PROJECT_CHARS, runsPython });
      const free = await writeProjectText(reads, {
        limit: hostedChars,
        runsPython: false,
        isHosted: true,
      });
      if (!isCurrent) return;
      const shares = { own: own.shares, free: free.shares, freeChars: free.text.length };
      setRead({ files, reads, runsPython, ...shares });
    };
    work().catch((error) => console.error("Failed to read a project's files", error));
    return () => {
      isCurrent = false;
    };
  }, [files, hostedChars, runsPython]);

  const isSame =
    read?.runsPython === runsPython &&
    // The list comes anew with every change of a project.
    read.files.map(({ id }) => id).join() === files.map(({ id }) => id).join();
  return read && { ...read, isCurrent: isSame };
};

export default useProjectText;
