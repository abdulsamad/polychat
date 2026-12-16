import { useCallback, useMemo } from 'react';
import { getTime } from 'date-fns';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { toast } from 'sonner';

import {
  cancelQueuedChatJobAtom,
  clearThreadChatErrorAtom,
  configAtom,
  enqueueChatJobAtom,
  enqueuePersistence,
  messagesAtom,
  refreshThreadsAtom,
  removeThreadMessageAtom,
  threadAtom,
  threadLoadingAtom,
  threadQueuedJobAtom,
} from '@/store';
import type { IMessage } from '@/store';
import type { ImageAttachment } from 'utils';
import { abortThreadStream } from '@/utils/chat-stream-registry';
import { getProviderKey, getProviderKeyStatus } from '@/utils/byok-vault';
import { providerForModel } from '@/utils/byok-providers';
import { getAnonymousWorkspaceAccount, removeDemoThreads } from '@/utils/lforage';
import { getForkNameFromPrompt } from '@/utils/thread-forks';
import { useByokModelAvailability } from './useByokModelAvailability';
import { useVaultUnlock } from './useVaultUnlock';

const useSubmitMessage = () => {
  const thread = useAtomValue(threadAtom);
  const messages = useAtomValue(messagesAtom);
  const config = useAtomValue(configAtom);
  const isChatLoading = useAtomValue(threadLoadingAtom);
  const queuedJob = useAtomValue(threadQueuedJobAtom);
  const enqueueChatJob = useSetAtom(enqueueChatJobAtom);
  const cancelQueuedChatJob = useSetAtom(cancelQueuedChatJobAtom);
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
  const refreshThreads = useSetAtom(refreshThreadsAtom);
  const removeThreadMessage = useSetAtom(removeThreadMessageAtom);
  const setThread = useSetAtom(threadAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { findModel } = useByokModelAvailability();
  const { requestUnlock, unlockProviders } = useVaultUnlock();

  /**
   * Validates and queues a prompt; `history` is the conversation the request continues.
   * `isNewPrompt` is false when an earlier question is sent again unchanged, which must not name
   * a fork: regenerating in a fresh fork would give it the question it was copied with.
   */
  const enqueuePrompt = useCallback(
    (
      rawPrompt: string,
      imageAttachments: ImageAttachment[],
      history: IMessage[],
      isNewPrompt: boolean
    ) => {
      const prompt = rawPrompt.trim();

      if (!thread) {
        toast.error('This chat is still loading. Try again in a moment.');
        return false;
      }

      if (!prompt && imageAttachments.length === 0) return false;

      // A saved key that is still locked: this press opens the unlock prompt instead. The
      // composer unlocks before it gets here, so this covers resend, regenerate and retry.
      const provider = providerForModel(thread.settings.model, thread.settings.modelProvider);
      if (getProviderKeyStatus(accountId, provider) === 'locked') {
        void requestUnlock();
        return false;
      }

      const model = findModel(thread.settings.model);
      if (model?.type === 'video' && !getProviderKey(accountId, 'openrouter')) {
        toast.error('Video generation needs your own OpenRouter key.');
        return false;
      }
      if (model?.type === 'video' && model.videoCapabilities) {
        const capabilities = model.videoCapabilities;
        const settings = thread.settings.modelConfig;
        const unsupported =
          (settings.duration !== undefined &&
            capabilities.durations?.length &&
            !capabilities.durations.includes(settings.duration)) ||
          (settings.resolution &&
            capabilities.resolutions?.length &&
            !capabilities.resolutions.includes(settings.resolution)) ||
          (settings.aspectRatio &&
            capabilities.aspectRatios?.length &&
            !capabilities.aspectRatios.includes(settings.aspectRatio)) ||
          (settings.generateAudio && capabilities.generateAudio === false);
        if (unsupported) {
          toast.error(
            "This video model can't use these settings. Change duration, resolution, aspect ratio or audio in chat settings."
          );
          return false;
        }
      }
      const hasUnsupportedAttachment = imageAttachments.some((attachment) =>
        attachment.mediaType.startsWith('image/')
          ? model?.type === 'text'
            ? !model.supportsVision
            : !model?.supportsImageReferences
          : attachment.mediaType.startsWith('video/')
            ? model?.type !== 'video' || !model.supportsVideoReferences
            : model?.type !== 'text' || !model.supportsFiles
      );
      if (hasUnsupportedAttachment) {
        toast.error(
          "This model can't read some of these files. Remove them or pick a model that can."
        );
        return false;
      }

      clearThreadChatError(thread.id);

      // A fork takes its name from the first thing asked in it, so its siblings read apart.
      const forkName = isNewPrompt ? getForkNameFromPrompt(thread, prompt) : null;
      const id = crypto.randomUUID();
      const assistantMessageId = crypto.randomUUID();
      const createdAt = getTime(new Date());
      const accepted = enqueueChatJob({
        id,
        accountId,
        threadId: thread.id,
        prompt,
        imageAttachments,
        userMessageId: id,
        assistantMessageId,
        thread,
        messages: history,
        config,
        createdAt,
        forkRename: forkName ? { from: thread.metadata.name, to: forkName } : undefined,
      });

      if (accepted) {
        void enqueuePersistence(removeDemoThreads).then((removed) => {
          if (removed) refreshThreads();
        });
        if (forkName) {
          // Checked again on the latest thread, so a rename by hand that just happened wins.
          setThread((current) =>
            current?.id === thread.id && getForkNameFromPrompt(current, prompt) === forkName
              ? { ...current, metadata: { ...current.metadata, name: forkName } }
              : current
          );
        }
      }
      return accepted;
    },
    [
      accountId,
      clearThreadChatError,
      config,
      enqueueChatJob,
      findModel,
      refreshThreads,
      requestUnlock,
      setThread,
      thread,
    ]
  );

  const submitMessage = useCallback(
    (rawPrompt: string, imageAttachments: ImageAttachment[] = []) =>
      enqueuePrompt(rawPrompt, imageAttachments, messages, true),
    [enqueuePrompt, messages]
  );

  /** Unlocks the thread model's saved key when it is locked; false if it stays locked. */
  const unlockThreadKey = useCallback(
    () =>
      thread
        ? unlockProviders([providerForModel(thread.settings.model, thread.settings.modelProvider)])
        : Promise.resolve(true),
    [thread, unlockProviders]
  );

  /** The latest user message, when its request failed or was interrupted by a reload. */
  const retryableMessage = useMemo(() => {
    const lastUserMessage = messages.filter(({ role }) => role === 'user').at(-1);
    const state = lastUserMessage?.metadata.requestState;
    return state === 'failed' || state === 'interrupted' ? lastUserMessage : undefined;
  }, [messages]);

  /**
   * Sends a user message again, as written or with `content` in its place, with the thread's
   * current settings. It and everything after it are replaced only once the new request is
   * queued, so a rejected resend keeps the conversation as it was.
   */
  const resendFrom = useCallback(
    (userMessageId: string, content?: string) => {
      if (!thread) return false;

      const index = messages.findIndex(({ id }) => id === userMessageId);
      const userMessage = messages[index];
      if (!userMessage || userMessage.role !== 'user') return false;

      const staleMessages = messages.slice(index);
      const accepted = enqueuePrompt(
        content ?? userMessage.content,
        userMessage.imageAttachments ?? [],
        messages.slice(0, index),
        content !== undefined && content.trim() !== userMessage.content.trim()
      );
      if (accepted) {
        staleMessages.forEach(({ id }) => removeThreadMessage({ threadId: thread.id, id }));
      }
      return accepted;
    },
    [enqueuePrompt, messages, removeThreadMessage, thread]
  );

  /**
   * Asks again for a reply, by resending the user message it answered. Only for the chat's last
   * reply: a message sent after it would be replaced too.
   */
  const regenerateReply = useCallback(
    (assistantMessageId: string) => {
      const index = messages.findIndex(({ id }) => id === assistantMessageId);
      if (index === -1 || messages.slice(index + 1).some(({ role }) => role === 'user')) {
        return false;
      }
      const question = messages.slice(0, index).findLast(({ role }) => role === 'user');
      return question ? resendFrom(question.id) : false;
    },
    [messages, resendFrom]
  );

  /** Sends the failed prompt again. */
  const retryMessage = useCallback(
    () => (retryableMessage ? resendFrom(retryableMessage.id) : false),
    [resendFrom, retryableMessage]
  );

  const stopChat = useCallback(() => {
    if (thread) abortThreadStream(thread.id);
  }, [thread]);

  const cancelQueuedMessage = useCallback(() => {
    if (!thread) return null;
    return cancelQueuedChatJob(thread.id);
  }, [cancelQueuedChatJob, thread]);

  return {
    isChatLoading,
    isQueued: Boolean(queuedJob),
    submitMessage,
    unlockThreadKey,
    canRetry: Boolean(retryableMessage) && !isChatLoading && !queuedJob,
    retryableMessageId: retryableMessage?.id,
    retryMessage,
    /** Whether an edit or regeneration can be sent now: nothing is running or queued. */
    canResend: !isChatLoading && !queuedJob,
    resendFrom,
    regenerateReply,
    stopChat,
    cancelQueuedMessage,
  };
};

export default useSubmitMessage;
