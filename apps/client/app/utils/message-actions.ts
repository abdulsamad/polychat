import type { IMessage } from '@/store';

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
