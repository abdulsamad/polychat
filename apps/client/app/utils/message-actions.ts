import type { ImageAttachment } from 'utils';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import type { IMessage } from '@/store';
import { getLargePdfs } from '@/utils/pdf';
import { isDocument, isPythonFile } from '@/utils/python/chat-files';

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
