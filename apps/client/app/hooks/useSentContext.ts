import { useMemo } from 'react';
import { useAtomValue } from 'jotai';

import {
  assistantsAtom,
  chatReaderAtom,
  composerAttachmentsAtom,
  documentMessageAtom,
  readingFilesAtom,
  settledMessagesAtom,
  threadAtom,
  threadBusyElsewhereAtom,
  threadLoadingAtom,
  threadQueuedJobAtom,
} from '@/store';
import { projectWithFilesAtom } from '@/store/projects';
import { useMissingFiles } from '@/hooks/useIsFileMissing';
import { getActiveProfile } from '@/utils/assistants';
import { getContextMessageLimit } from '@/utils/chat-context';
import { sortEarlierFiles, wereItsPagesRefused } from '@/utils/message-actions';
import { describeSentContext } from '@/utils/sent-context';
import { isKeptHere } from '@/utils/stored-files';
import { usesProjectInstructions, type ImageAttachment } from 'utils';

const noFiles: ImageAttachment[] = [];

/**
 * How much of the open chat goes with its next message, in words. Nothing where no message can be
 * sent, for models that get no earlier messages, and while replies are still to come.
 */
const useSentContext = () => {
  const thread = useAtomValue(threadAtom);
  const reader = useAtomValue(chatReaderAtom);
  const messages = useAtomValue(settledMessagesAtom);
  const attached = useAtomValue(composerAttachmentsAtom);
  const isReadingFiles = useAtomValue(readingFilesAtom).length > 0;
  const assistants = useAtomValue(assistantsAtom);
  const hasProjectFiles = Boolean(useAtomValue(projectWithFilesAtom));
  const isReplying = useAtomValue(threadLoadingAtom);
  const isQueued = Boolean(useAtomValue(threadQueuedJobAtom));
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const documentMessage = useAtomValue(documentMessageAtom);
  const missingIds = useMissingFiles(documentMessage?.imageAttachments ?? noFiles);
  const isKnown = !isReadingFiles && !isReplying && !isQueued && !isBusyElsewhere;

  return useMemo(() => {
    if (!isKnown || !thread || reader?.model.type !== 'text') return undefined;
    const { model, isFree, runsPython } = reader;
    const { settings } = thread;
    return describeSentContext(messages, attached, {
      isHosted: isFree,
      isMultiTurn: settings.conversationContextMode === 'multi-turn',
      maxMessages: getContextMessageLimit(settings.contextMessageLimit),
      hasProjectFiles:
        hasProjectFiles && usesProjectInstructions(getActiveProfile(assistants, settings)),
      pickFiles: (files, message, history) =>
        sortEarlierFiles(
          model,
          files.filter((file) => isKeptHere(file) && !missingIds.includes(file.id)),
          {
            asked: attached,
            runsPython,
            wasRefused: wereItsPagesRefused(history, message, settings.model),
          }
        ).sent,
    });
  }, [assistants, attached, hasProjectFiles, isKnown, messages, missingIds, reader, thread]);
};

export default useSentContext;
