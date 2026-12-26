import { useAtomValue, useSetAtom } from 'jotai';
import type { ImageAttachment } from 'utils';

import {
  documentMessageAtom,
  isDocumentLongAtom,
  isDocumentRefusedAtom,
  setLeftOutAtom,
  threadAtom,
  threadBusyElsewhereAtom,
} from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { isReadingFile } from '@/utils/chat-context';
import { isDrawableImage } from '@/utils';
import { sortEarlierFiles } from '@/utils/message-actions';
import { isKeptHere } from '@/utils/stored-files';
import { useMissingFiles } from './useIsFileMissing';

const noFiles: ImageAttachment[] = [];

export interface SentDocument {
  messageId: string;
  /** All files of the message, but for those this browser no longer has. */
  kept: readonly ImageAttachment[];
  /** PDFs whose pages the model's provider refused, so they aren't sent to it again. */
  refused: readonly ImageAttachment[];
  /** Documents that can't go along. */
  unreadable: readonly ImageAttachment[];
  missing: readonly ImageAttachment[];
  /** Those of the message that go along, or would if they weren't left out. */
  files: readonly ImageAttachment[];
  isLeftOut: boolean;
  isLong: boolean;
  /** Still waiting for its answer. */
  isPending: boolean;
  /** Unset while the message can't be changed. */
  setLeftOut?: (isLeftOut: boolean) => void;
}

/** The earlier document that the next prompt carries, as `buildContextMessages` picks it. */
const useSentDocument = ({
  model,
  isOwnKey,
  runsPython,
  attached,
  reading,
}: {
  model: ModelOption | undefined;
  isOwnKey: boolean;
  runsPython: boolean;
  /** The composer's files. A document among them takes the place of the earlier one. */
  attached: readonly ImageAttachment[];
  reading: readonly Pick<ImageAttachment, 'mediaType'>[];
}): SentDocument | undefined => {
  const thread = useAtomValue(threadAtom);
  const message = useAtomValue(documentMessageAtom);
  const isLong = useAtomValue(isDocumentLongAtom);
  const wasRefused = useAtomValue(isDocumentRefusedAtom);
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const setLeftOut = useSetAtom(setLeftOutAtom);
  const all = message?.imageAttachments ?? noFiles;
  const missingIds = useMissingFiles(all);

  if (!message || !isOwnKey || thread?.settings.conversationContextMode !== 'multi-turn') return;
  if ([...attached, ...reading].some(isReadingFile)) return;

  const kept = all.filter(isKeptHere);
  if (!kept.some(isReadingFile)) return;
  const isMissing = ({ id }: ImageAttachment) => missingIds.includes(id);
  const { sent, refused, forPython, unreadable } = sortEarlierFiles(model, kept, {
    asked: attached,
    runsPython,
    wasRefused,
  });
  const files = sent.filter(
    (file) => ![...refused, ...forPython].includes(file) && !isMissing(file)
  );
  // Until it was answered, sending it again would write the message anew.
  const { requestState } = message.metadata;
  const isPending =
    requestState === 'queued' || requestState === 'streaming' || requestState === 'unsent';

  return {
    messageId: message.id,
    kept: kept.filter((file) => !isMissing(file)),
    refused: refused.filter((file) => !isMissing(file)),
    unreadable,
    missing: kept.filter(
      (file) =>
        isMissing(file) &&
        (isReadingFile(file)
          ? !unreadable.includes(file)
          : isDrawableImage(file) && sent.includes(file))
    ),
    files: [...files.filter(isReadingFile), ...files.filter((file) => !isReadingFile(file))],
    isLeftOut: Boolean(message.isLeftOut),
    isLong,
    isPending,
    setLeftOut:
      isPending || isBusyElsewhere
        ? undefined
        : (isLeftOut) => setLeftOut({ id: message.id, isLeftOut }),
  };
};

export default useSentDocument;
