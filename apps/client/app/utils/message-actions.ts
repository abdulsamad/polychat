import type { ImageAttachment } from 'utils';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import type { IMessage } from '@/store';
import { isReadingFile } from '@/utils/chat-context';
import { getLargePdfs } from '@/utils/pdf';
import { isDocument, isPdf, isPythonFile } from '@/utils/python/chat-files';

/** Older chats may hold a .doc file, which the other providers' SDKs refuse. */
const isRefusedWordFile = (mediaType: string, model: ModelOption) =>
  mediaType === 'application/msword' && model.provider !== 'google';

/**
 * Whether a model can take every one of these files with a prompt. One whose replies run Python
 * (`canRunPython`) takes any data file or PDF, of any size, since code reads it. Word and PowerPoint files go to every
 * text model as text.
 */
export const canModelReadFiles = (
  model: ModelOption | undefined,
  files: readonly (Pick<ImageAttachment, 'mediaType'> & { size?: number })[],
  runsPython = false
) =>
  (runsPython ||
    !getLargePdfs(
      files.map(({ mediaType, size = 0 }) => ({ mediaType, size })),
      model?.provider
    ).length) &&
  files.every(({ mediaType }) =>
    mediaType.startsWith('image/')
      ? model?.type === 'text'
        ? model.supportsVision
        : model?.supportsImageReferences
      : mediaType.startsWith('video/')
        ? model?.type === 'video' && model.supportsVideoReferences
        : model?.type === 'text' &&
          ((model.supportsFiles && !isRefusedWordFile(mediaType, model)) ||
            isDocument({ mediaType }) ||
            (runsPython && isPythonFile({ mediaType })))
  );

/**
 * Whether this model's provider refused the pages or pictures of an earlier document, as it would
 * again on every turn.
 */
export const wereItsPagesRefused = (
  messages: readonly Pick<IMessage, 'wereRefused' | 'metadata'>[],
  document: object | undefined,
  model: string | undefined
) => {
  const at = messages.findIndex((message) => message === document);
  return (
    at !== -1 &&
    messages
      .slice(at + 1)
      .some(({ wereRefused, metadata }) => wereRefused && metadata.model === model)
  );
};

/**
 * What becomes of an earlier document's files with a new prompt. They go again just as they did the
 * first time, but only when the model sees one of the documents: Python has its files anyway.
 */
export const sortEarlierFiles = (
  model: ModelOption | undefined,
  files: readonly ImageAttachment[],
  {
    asked,
    runsPython,
    wasRefused = false,
  }: {
    /** Those of the new prompt, which share what a provider takes. */
    asked: readonly ImageAttachment[];
    runsPython: boolean;
    /** See {@link wereItsPagesRefused}. */
    wasRefused?: boolean;
  }
) => {
  const large = getLargePdfs([...files, ...asked], model?.provider);
  const isSeen = (file: ImageAttachment) =>
    canModelReadFiles(model, [file]) && !large.includes(file) && !(wasRefused && isPdf(file));
  const isTaken = (file: ImageAttachment) =>
    isSeen(file) || (runsPython && canModelReadFiles(model, [file], true));
  const documents = files.filter(isReadingFile);
  const refused = wasRefused
    ? documents.filter((file) => isPdf(file) && !large.includes(file))
    : [];
  const others = documents.filter((file) => !refused.includes(file));
  return {
    sent: documents.some(isSeen) ? files.filter(isTaken) : [],
    refused,
    /** PDFs whose text Python reads, while the model doesn't see their pages. */
    forPython: others.filter((file) => isPdf(file) && !isSeen(file) && isTaken(file)),
    unreadable: others.filter((file) => !isTaken(file)),
  };
};

/** A video that was paid for and can still be watched or fetched. No resend may replace it. */
export const isPaidVideo = (message: IMessage) =>
  message.type === 'video_url' &&
  Boolean(message.video_url.url || (message.video_url.jobId && !message.video_url.terminal));

/**
 * The reply Regenerate can replace: the newest one, and only while it is the chat's last message.
 * A prompt still waiting after it, say one that failed, would be replaced along with it. A video
 * prompt never sent leaves a placeholder reply; it goes with Send, not Regenerate.
 */
export const getRegenerableId = (messages: readonly IMessage[]) => {
  const last = messages.at(-1);
  return last?.role === 'assistant' &&
    messages.findLast(({ role }) => role === 'user')?.metadata.requestState !== 'unsent'
    ? last.id
    : undefined;
};

/**
 * Whether a message is a prompt that can be edited and sent again. One still waiting to go out is
 * cancelled instead, and the prompts not sent after another (`unsentFollowerIds`) go with it:
 * edited, the first of them takes the rest along.
 */
export const canEditPrompt = (
  message: IMessage | undefined,
  queuedRequestIds: Pick<ReadonlySet<string>, 'has'>,
  unsentFollowerIds: ReadonlySet<string>
) =>
  Boolean(
    message &&
    message.role === 'user' &&
    message.type === 'text' &&
    message.content.trim() &&
    !queuedRequestIds.has(message.metadata.requestId ?? '') &&
    !unsentFollowerIds.has(message.id)
  );
