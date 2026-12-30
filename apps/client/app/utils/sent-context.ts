import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store';
import {
  buildContextMessages,
  getContextText,
  isReadingFile,
  type ContextMessage,
  type ContextMessageLimit,
} from '@/utils/chat-context';

/** How the chat's next request picks what to send of the chat. */
export interface ContextRules {
  isHosted: boolean;
  isMultiTurn: boolean;
  maxMessages: ContextMessageLimit;
  hasProjectFiles: boolean;
  /** How many of the person's memories go along. */
  memoryCount: number;
  /** Which files of the document's message go again, by the rule that requests use. */
  pickFiles: (
    files: ImageAttachment[],
    message: ContextMessage,
    history: IMessage[]
  ) => ImageAttachment[];
}

/** What goes along with the next message: "Your last 18 of 48 messages, and your document". */
export const describeSentContext = (
  messages: readonly IMessage[],
  asked: ImageAttachment[],
  { isHosted, isMultiTurn, maxMessages, hasProjectFiles, memoryCount, pickFiles }: ContextRules
) => {
  const projectFiles = hasProjectFiles && "files from this chat's project";
  const memories =
    memoryCount > 0 && (memoryCount === 1 ? 'your memory' : `your ${memoryCount} memories`);
  const join = (...parts: (string | false | 0)[]) => {
    const named = parts.filter((part) => typeof part === 'string');
    if (named.length < 3) return named.join(', and ');
    return `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
  };
  if (!isMultiTurn) return join('Only your next message', projectFiles, memories);

  const history = messages.filter(
    ({ type, metadata }) => type === 'text' && metadata.requestState !== 'unsent'
  );
  const usable = history.filter(
    (message) => getContextText(message).trim() || message.imageAttachments?.length
  );
  if (!usable.length) return undefined;

  const sent = buildContextMessages(history, '', asked, {
    maxMessages,
    hosted: isHosted,
    pickFilesToSend: (files, message) => pickFiles(files, message, history),
  }).slice(0, -1);
  const sentIds = new Set(sent.map(({ id }) => id));
  // An older message sent only for its document is not one of the last ones.
  const lastLeftOut = usable.findLastIndex(({ id }) => !sentIds.has(id));
  const count = usable.length - 1 - lastLeftOut;
  if (!count) return undefined;
  const documents = sent.flatMap(({ imageAttachments = [] }) =>
    imageAttachments.filter(isReadingFile)
  ).length;

  // Pictures and videos the chat made don't go along.
  const kind = messages.some(({ type }) => type !== 'text') ? 'text message' : 'message';
  return join(
    count < usable.length
      ? `Your last ${count} of ${usable.length} ${kind}s`
      : count === 1
        ? `The one ${kind}`
        : `All ${count} ${kind}s`,
    documents && (documents === 1 ? 'your document' : `your ${documents} documents`),
    projectFiles,
    memories
  );
};
