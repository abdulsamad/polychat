import { useCallback, useMemo } from 'react';
import { getTime } from 'date-fns';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { toast } from 'sonner';

import {
  cancelQueuedChatJobAtom,
  clearThreadChatErrorAtom,
  configAtom,
  editorAtom,
  enqueueChatJobAtom,
  messagesAtom,
  removeThreadMessageAtom,
  resumeChatQueueAtom,
  threadAtom,
  threadLoadingAtom,
  threadQueuedJobAtom,
  threadQueuedJobsAtom,
  threadQueuePausedAtom,
} from '@/store';
import type { ChatJob, IMessage } from '@/store';
import type { ImageAttachment } from 'utils';
import { abortThreadStream } from '@/utils/chat-stream-registry';
import { getProviderKey, getProviderKeyStatus } from '@/utils/byok-vault';
import { providerForModel } from '@/utils/byok-providers';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { getNameFromPrompt } from '@/utils/thread-forks';
import { textToEditorHtml } from '@/utils/editor-html';
import { useByokModelAvailability } from './useByokModelAvailability';
import { useVaultUnlock } from './useVaultUnlock';

const useSubmitMessage = () => {
  const thread = useAtomValue(threadAtom);
  const messages = useAtomValue(messagesAtom);
  const config = useAtomValue(configAtom);
  const isChatLoading = useAtomValue(threadLoadingAtom);
  const queuedJob = useAtomValue(threadQueuedJobAtom);
  const queuedJobs = useAtomValue(threadQueuedJobsAtom);
  const isQueuePaused = useAtomValue(threadQueuePausedAtom);
  const enqueueChatJob = useSetAtom(enqueueChatJobAtom);
  const cancelQueuedChatJob = useSetAtom(cancelQueuedChatJobAtom);
  const resumeChatQueue = useSetAtom(resumeChatQueueAtom);
  const setEditorState = useSetAtom(editorAtom);
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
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
   * `retryOf` sends a failed prompt again in place, ahead of the prompts waiting after it.
   */
  const enqueuePrompt = useCallback(
    (
      rawPrompt: string,
      imageAttachments: ImageAttachment[],
      history: IMessage[],
      isNewPrompt: boolean,
      retryOf?: IMessage['id']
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

      // A chat takes its name from the first thing asked in it, so the list reads apart.
      const promptName = isNewPrompt ? getNameFromPrompt(thread, history, prompt) : null;
      const id = crypto.randomUUID();
      const assistantMessageId = crypto.randomUUID();
      const createdAt = getTime(new Date());
      const accepted = enqueueChatJob(
        {
          id,
          accountId,
          threadId: thread.id,
          prompt,
          imageAttachments,
          userMessageId: retryOf ?? id,
          assistantMessageId,
          thread,
          messages: history,
          config,
          createdAt,
          rename: promptName ? { from: thread.metadata.name, to: promptName } : undefined,
          // An edited first message also has no history, but its chat had content before.
          isFirstPrompt: isNewPrompt && !history.length && !messages.length,
        },
        { ahead: Boolean(retryOf) }
      );

      if (accepted) {
        if (promptName) {
          // Checked again on the latest thread, so a rename by hand that just happened wins.
          setThread((current) =>
            current?.id === thread.id && current.metadata.nameSource === 'default'
              ? {
                  ...current,
                  metadata: { ...current.metadata, name: promptName, nameSource: 'prompt' },
                }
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
      messages,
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

  /**
   * The latest sent user message, when its request failed or was interrupted by a reload. Prompts
   * still waiting in the queue come after it and don't count.
   */
  const retryableMessage = useMemo(() => {
    const queuedIds = new Set<string>(queuedJobs.map(({ id }) => id));
    const lastUserMessage = messages
      .filter(({ role, metadata }) => role === 'user' && !queuedIds.has(metadata.requestId ?? ''))
      .at(-1);
    const state = lastUserMessage?.metadata.requestState;
    return state === 'failed' || state === 'interrupted' ? lastUserMessage : undefined;
  }, [messages, queuedJobs]);

  /**
   * Sends a user message again, as written or with `content` in its place, with the thread's
   * current settings. It and everything after it are replaced only once the new request is
   * queued, so a rejected resend keeps the conversation as it was.
   */
  const resendFrom = useCallback(
    (userMessageId: string, content?: string) => {
      // Replacing the conversation under a running or waiting request would cut it from its reply.
      if (!thread || isChatLoading || queuedJob) return false;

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
    [enqueuePrompt, isChatLoading, messages, queuedJob, removeThreadMessage, thread]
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

  /**
   * Sends the failed prompt again. With prompts waiting after it, it goes in place, ahead of them,
   * and they follow once it has an answer.
   */
  const retryMessage = useCallback(() => {
    if (!retryableMessage || !thread) return false;
    if (!queuedJobs.length) return resendFrom(retryableMessage.id);
    if (isChatLoading || !isQueuePaused) return false;

    const index = messages.findIndex(({ id }) => id === retryableMessage.id);
    // The failed attempt's reply, if any, sits between this prompt and the next one.
    const nextPrompt = messages.findIndex((message, i) => i > index && message.role === 'user');
    const staleReplies = messages.slice(index + 1, nextPrompt === -1 ? undefined : nextPrompt);
    const accepted = enqueuePrompt(
      retryableMessage.content,
      retryableMessage.imageAttachments ?? [],
      messages.slice(0, index),
      false,
      retryableMessage.id
    );
    if (accepted) {
      staleReplies.forEach(({ id }) => removeThreadMessage({ threadId: thread.id, id }));
    }
    return accepted;
  }, [
    enqueuePrompt,
    isChatLoading,
    isQueuePaused,
    messages,
    queuedJobs.length,
    removeThreadMessage,
    resendFrom,
    retryableMessage,
    thread,
  ]);

  const stopChat = useCallback(() => {
    if (thread) abortThreadStream(thread.id);
  }, [thread]);

  /**
   * Takes back a prompt that hasn't gone out yet and puts its text back in the composer.
   */
  const cancelQueuedMessage = useCallback(
    (jobId: ChatJob['id']) => {
      const job = cancelQueuedChatJob(jobId);
      if (!job) return false;
      const { prompt } = job;
      if (prompt) {
        // After any draft, so the caret lands at its end in view, and prompts taken back one by
        // one keep the order they were sent in.
        const promptHtml = textToEditorHtml(prompt);
        setEditorState((draft) =>
          draft.trim() && draft !== '<p></p>' ? `${draft}<p></p>${promptHtml}` : promptHtml
        );
      }
      if (job.imageAttachments.length) {
        toast.info("Its attachments weren't kept. Add them again to send them.");
      }
      return true;
    },
    [cancelQueuedChatJob, setEditorState]
  );

  /** Lets a paused chat's waiting prompts go out, oldest first. */
  const resumeQueue = useCallback(() => {
    const next = queuedJobs[0];
    if (!thread || !next) return;
    // The prompt goes out with the settings it was sent with. A saved key locked since then (the
    // Lock button, say) asks to unlock from this press, rather than
    // failing once sent.
    const { model, modelProvider } = next.thread.settings;
    if (getProviderKeyStatus(accountId, providerForModel(model, modelProvider)) === 'locked') {
      const threadId = thread.id;
      requestUnlock().then(
        (unlocked) => unlocked && resumeChatQueue(threadId),
        () => {
          // The unlock prompt reports its own problems.
        }
      );
      return;
    }
    resumeChatQueue(thread.id);
  }, [accountId, queuedJobs, requestUnlock, resumeChatQueue, thread]);

  return {
    isChatLoading,
    isQueued: Boolean(queuedJob),
    resumeQueue,
    submitMessage,
    unlockThreadKey,
    // With prompts waiting, only once the queue has paused for the failure.
    canRetry: Boolean(retryableMessage) && !isChatLoading && (!queuedJob || isQueuePaused),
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
