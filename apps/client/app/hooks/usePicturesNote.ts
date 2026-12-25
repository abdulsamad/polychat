import { useEffect, useState } from 'react';
import type { ImageAttachment } from 'utils';

import { countSentFiles, MAX_SENT_PICTURES, readDocumentPictures } from '@/utils/document-pictures';
import {
  describePictures,
  type CountedFile as Counted,
  type PictureReaders,
} from '@/utils/document-pictures/describe';
import { getDocumentChars, isDocument } from '@/utils/python/chat-files';
import { withFile } from '@/utils/stored-files';

type CountedFile = Counted & Pick<ImageAttachment, 'id'>;

const countPictures = async (documents: readonly ImageAttachment[], runsPython: boolean) => {
  const maxChars = getDocumentChars(runsPython);
  const seen = await readDocumentPictures(
    documents.map((file) => ({ file, maxChars })),
    { room: Infinity, isDrawing: false }
  );
  return seen?.map((one, at) => one && { ...one, id: documents[at].id, name: documents[at].name });
};

/** The pictures in documents that a request could send, or nothing until they are counted. */
export const useCountedPictures = (
  files: readonly ImageAttachment[],
  runsPython: boolean
): readonly CountedFile[] | undefined => {
  const [counted, setCounted] = useState<{
    key: string;
    /** How much of a long file is read depends on whether the model runs Python. */
    withPython?: readonly CountedFile[];
    without?: readonly CountedFile[];
  }>();
  const documents = files.filter(isDocument);
  const key = documents.map(({ id }) => id).join(' ');

  useEffect(() => {
    let isCurrent = true;
    if (!key) return;
    const count = async () => {
      const loaded = await Promise.all(documents.map(withFile));
      const first = (await countPictures(loaded, runsPython))?.filter((one) => one !== undefined);
      if (!first || !isCurrent) return;
      const isShort = first.every(
        ({ isWhole, text }) => isWhole && text.length < getDocumentChars(true)
      );
      setCounted({
        key,
        ...((runsPython || isShort) && { withPython: first }),
        ...((!runsPython || isShort) && { without: first }),
      });
      if (isShort) return;
      // Ready before another model is picked, so the line stays and never shows the wrong count.
      const other = (await countPictures(loaded, !runsPython))?.filter((one) => one !== undefined);
      if (!isCurrent) return;
      setCounted({
        key,
        withPython: runsPython ? first : other,
        without: runsPython ? other : first,
      });
    };
    count().catch((error) => console.error('Failed to count the pictures of a document:', error));
    return () => {
      isCurrent = false;
    };
    // The files are named by their ids, which never change, and both kinds of model are counted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (counted?.key !== key) return undefined;
  return runsPython ? counted.withPython : counted.without;
};

/** Says whether a composer's model will see the pictures inside its Word and PowerPoint files. */
const usePicturesNote = (
  files: readonly ImageAttachment[],
  {
    runsPython,
    sentAlong = [],
    ...readers
  }: PictureReaders & {
    runsPython: boolean;
    /** Files of the turn before that go again, whose images and PDFs share the room. */
    sentAlong?: readonly ImageAttachment[];
  }
) => {
  const counted = useCountedPictures(readers.count ? files : [], runsPython) ?? [];
  const room = MAX_SENT_PICTURES - countSentFiles([...files, ...sentAlong]);
  return {
    picturesNote: describePictures(counted, readers, room),
    /** How many of the files have pictures that could be sent. */
    filesWithPictures: counted.filter(({ sent }) => sent > 0).length,
  };
};

export default usePicturesNote;
