import { useEffect, useState } from 'react';
import { useAtomValue, useStore } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  chatReaderAtom,
  composerAttachmentsAtom,
  documentMessageAtom,
  isDocumentRefusedAtom,
  messagesAtom,
  type ChatReader,
} from '@/store';
import { DemoFileError } from '@/utils/demo-files';
import { hashFile } from '@/utils/file-ids';
import type { ModelView } from '@/utils/model-view';
import { asLoaded, collectPythonFiles, isDocument, isPdf } from '@/utils/python/chat-files';
import { isPointer, toFile } from '@/utils/stored-files';

/**
 * The model that gets this file, or nothing for a file that goes to none: one that a reply made, or
 * of a project or a comparison.
 */
export const useFileReader = (file: ImageAttachment | undefined): ChatReader | undefined => {
  const reader = useAtomValue(chatReaderAtom);
  const attached = useAtomValue(composerAttachmentsAtom);
  const messages = useAtomValue(messagesAtom);
  if (!file || !reader) return undefined;
  const isThis = ({ id }: ImageAttachment) => id === file.id;
  return attached.some(isThis) ||
    messages.some(({ role, imageAttachments }) => role === 'user' && imageAttachments?.some(isThis))
    ? reader
    : undefined;
};

export type ModelReading = ModelView | { problem: 'missing' | 'not-loaded' | 'unavailable' };

/** Another file of the same name counts only if it holds something else, as in the request. */
const getPythonName = async (file: ImageAttachment, store: ReturnType<typeof useStore>) => {
  const messages = [
    ...store.get(messagesAtom),
    { imageAttachments: store.get(composerAttachmentsAtom), fileAttachments: [] },
  ].map(({ imageAttachments = [], fileAttachments = [] }) => [
    ...imageAttachments,
    ...fileAttachments,
  ]);
  const isAlone = messages.flat().filter(({ name }) => name === file.name).length < 2;
  const identify = async (one: ImageAttachment) => {
    if (isAlone || one.name !== file.name || isPointer(one)) return asLoaded(one);
    const content = one.fileId ? undefined : await toFile(one);
    return asLoaded({
      ...one,
      dataUrl: '',
      fileId: content ? await hashFile(content) : one.fileId,
    });
  };
  const files = await Promise.all(
    messages.map(async (list) => ({ imageAttachments: await Promise.all(list.map(identify)) }))
  );
  return collectPythonFiles(files).names.get(file.id);
};

/** What the model gets of the file, once it is read. */
const useModelReading = (file: ImageAttachment, { model, isFree, runsPython }: ChatReader) => {
  const store = useStore();
  const documentMessage = useAtomValue(documentMessageAtom);
  const wasRefused =
    useAtomValue(isDocumentRefusedAtom) &&
    Boolean(documentMessage?.imageAttachments?.some(({ id }) => id === file.id)) &&
    (isPdf(file) || isDocument(file));
  const [reading, setReading] = useState<{ key: string; result: ModelReading }>();
  const [attempt, setAttempt] = useState(0);
  // A new list of models can bring the same one again.
  const key = JSON.stringify([file.id, model, isFree, runsPython, wasRefused, attempt]);

  useEffect(() => {
    let isCurrent = true;
    const closed = new AbortController();
    const read = async (): Promise<ModelReading> => {
      const { getModelView, loadForModelView } = await import('@/utils/model-view');
      const loaded = await loadForModelView(file);
      if (!loaded) return { problem: 'missing' };
      const pythonName = runsPython && !isFree ? await getPythonName(file, store) : undefined;
      const isLocked =
        isPdf(file) && (await (await import('@/utils/pdf-view')).isPdfLocked(file, closed.signal));
      return getModelView(loaded, { model, isFree, runsPython, pythonName, wasRefused, isLocked });
    };
    read().then(
      (result) => isCurrent && setReading({ key, result }),
      (error: unknown) => {
        if (closed.signal.aborted) return;
        console.error('Failed to read a file as a model gets it:', error);
        const problem = error instanceof DemoFileError ? 'not-loaded' : 'unavailable';
        if (isCurrent) setReading({ key, result: { problem } });
      }
    );
    return () => {
      isCurrent = false;
      closed.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the rest.
  }, [key]);

  return {
    result: reading?.key === key ? reading.result : undefined,
    retry: () => setAttempt((count) => count + 1),
  };
};

export default useModelReading;
