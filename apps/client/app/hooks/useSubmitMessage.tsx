import { useCallback, useMemo } from 'react';
import { getTime } from 'date-fns';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { toast } from 'sonner';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';

import {
  cancelQueuedChatJobAtom,
  clearThreadChatErrorAtom,
  configAtom,
  composerAttachmentsAtom,
  editorAtom,
  threadBusyElsewhereAtom,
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
import { getProviderKey } from '@/utils/byok-vault';
import { getRequestKeys, hasLockedRequestKey } from '@/utils/request-keys';
import { getRetryRun } from '@/utils/retry-run';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { getNameFromPrompt } from '@/utils/thread-forks';
import { textToEditorHtml } from '@/utils/editor-html';
import { MAX_IMAGE_ATTACHMENTS } from '@/utils';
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
  const setComposerAttachments = useSetAtom(composerAttachmentsAtom);
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
  const removeThreadMessage = useSetAtom(removeThreadMessageAtom);
  const setThread = useSetAtom(threadAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { findModel } = useByokModelAvailability();
  const { unlockProviders } = useVaultUnlock();

  /**
   * Validates and queues a prompt; `history` is the conversation the request continues.
   * `isNewPrompt` is false when an earlier question is sent again unchanged, which must not name
   * a fork: regenerating in a fresh fork would give it the question it was copied with.
   * `retry` sends a prompt again in place, reusing its message: ahead of the prompts waiting after
   * it, or right after the prompt sent again just before it (`after`).
   */
  const enqueuePrompt = useCallback(
    (
      rawPrompt: string,
      imageAttachments: ImageAttachment[],
      history: IMessage[],
      isNewPrompt: boolean,
      retry?: { of: IMessage['id']; after?: IMessage['id'] }
    ) => {
      const prompt = rawPrompt.trim();

      if (!thread) {
        toast.error('This chat is still loading. Try again in a moment.');
        return false;
      }

      if (!prompt && imageAttachments.length === 0) return false;

      // Two tabs sending in one chat would each save over the other's replies.
      if (isBusyElsewhere) {
        toast.info(BUSY_ELSEWHERE_REFUSAL);
        return false;
      }

      // A saved key that is still locked: this press opens the unlock prompt instead. The
      // composer unlocks before it gets here, so this covers resend, regenerate and retry.
      const model = findModel(thread.settings.model);
      if (hasLockedRequestKey(accountId, thread.settings, model?.supportsTools)) {
        void unlockProviders(getRequestKeys(accountId, thread.settings, model?.supportsTools));
        return false;
      }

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
          userMessageId: retry?.of ?? id,
          assistantMessageId,
          thread,
          messages: history,
          config,
          createdAt,
          rename: promptName ? { from: thread.metadata.name, to: promptName } : undefined,
          // An edited first message also has no history, but its chat had content before. One
          // sent again in place (`retry`) with nothing before it is still the first thing asked,
          // so cancelling it empties the chat like any first prompt.
          isFirstPrompt: !history.length && (retry ? true : isNewPrompt && !messages.length),
        },
        { ahead: Boolean(retry), afterPrompt: retry?.after }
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
      isBusyElsewhere,
      messages,
      setThread,
      thread,
      unlockProviders,
    ]
  );

  /** Unlocks the saved keys the thread's request uses when locked; false if they stay locked. */
  const unlockThreadKey = useCallback(
    () =>
      thread
        ? unlockProviders(
            getRequestKeys(
              accountId,
              thread.settings,
              findModel(thread.settings.model)?.supportsTools
            )
          )
        : Promise.resolve(true),
    [accountId, findModel, thread, unlockProviders]
  );

  /** Where Retry (or Send, for prompts never sent) starts, and the prompts that follow it. */
  // Nothing is offered again while another tab is sending: what it left is its own to send.
  const { retryableMessage, unsentAfter } = useMemo(
    () =>
      isBusyElsewhere
        ? { retryableMessage: undefined, unsentAfter: [] }
        : getRetryRun(messages, new Set<string>(queuedJobs.map(({ id }) => id))),
    [isBusyElsewhere, messages, queuedJobs]
  );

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
      // A prompt never sent goes with Send, after the ones before it, not on its own.
      if (question?.metadata.requestState === 'unsent') return false;
      return question ? resendFrom(question.id) : false;
    },
    [messages, resendFrom]
  );

  /**
   * Sends the failed prompt again. With prompts waiting after it, it goes in place, ahead of them,
   * and they follow once it has an answer. Prompts a closed page never sent go the same way, in
   * place and in order, so none of them is lost.
   */
  /**
   * Sends `run` again in place and in order, each prompt reusing its message and the first
   * with `content` if given. One that can't go (its files, say) stops the rest, so none goes out
   * of order; it says why. Returns how many went.
   */
  const sendInPlace = useCallback(
    (run: readonly IMessage[], content?: string) => {
      if (!thread) return 0;
      let previous: IMessage['id'] | undefined;
      for (const [position, message] of run.entries()) {
        const index = messages.findIndex(({ id }) => id === message.id);
        // An earlier attempt's reply (or a video's placeholder) sits between it and the next prompt.
        const nextPrompt = messages.findIndex((other, i) => i > index && other.role === 'user');
        const staleReplies = messages.slice(index + 1, nextPrompt === -1 ? undefined : nextPrompt);
        const accepted = enqueuePrompt(
          position === 0 && content !== undefined ? content : message.content,
          message.imageAttachments ?? [],
          messages.slice(0, index),
          false,
          { of: message.id, after: previous }
        );
        if (!accepted) {
          if (position > 0) {
            toast.info(
              `Sent ${position} of ${run.length}. The rest wait here - press Send again once the next one can go.`
            );
          }
          return position;
        }
        staleReplies.forEach(({ id }) => removeThreadMessage({ threadId: thread.id, id }));
        previous = message.id;
      }
      return run.length;
    },
    [enqueuePrompt, messages, removeThreadMessage, thread]
  );

  const retryMessage = useCallback(
    /** `content` sends the first one edited. */
    (content?: string) => {
      if (!retryableMessage || !thread || isChatLoading) return false;
      const inPlace =
        queuedJobs.length > 0 ||
        unsentAfter.length > 0 ||
        retryableMessage.metadata.requestState === 'unsent';
      if (!inPlace) return resendFrom(retryableMessage.id);
      if (queuedJobs.length && !isQueuePaused) return false;
      return sendInPlace([retryableMessage, ...unsentAfter], content) > 0;
    },
    [
      isChatLoading,
      isQueuePaused,
      queuedJobs.length,
      resendFrom,
      retryableMessage,
      sendInPlace,
      thread,
      unsentAfter,
    ]
  );

  /**
   * Prompts a closed page never sent, oldest first. Unlike Retry, a failed or cut-off prompt
   * before them isn't sent again by a new prompt, as with a live queue after a failure.
   */
  const unsentRun = useMemo(
    () =>
      retryableMessage?.metadata.requestState === 'unsent'
        ? [retryableMessage, ...unsentAfter]
        : unsentAfter,
    [retryableMessage, unsentAfter]
  );
  const hasUnsentRun = unsentRun.length > 0;

  const submitMessage = useCallback(
    (rawPrompt: string, imageAttachments: ImageAttachment[] = []) => {
      // As with prompts on hold, a new prompt sends the ones not sent first, so they are
      // answered in order rather than reaching the model as questions without answers. If they
      // can't all go, neither does this one: the composer keeps it.
      if (unsentRun.length && sendInPlace(unsentRun) < unsentRun.length) {
        toast.info(
          "Earlier prompts that weren't sent go first, and one can't go yet. Send or delete it, then send this again."
        );
        return false;
      }
      return enqueuePrompt(rawPrompt, imageAttachments, messages, true);
    },
    [enqueuePrompt, messages, sendInPlace, unsentRun]
  );

  /**
   * Edits a sent prompt. The first of a run never sent goes in place with the rest following;
   * any other prompt is sent again with what came after it replaced.
   */
  const editMessage = useCallback(
    (userMessageId: string, content: string) =>
      hasUnsentRun && userMessageId === retryableMessage?.id
        ? retryMessage(content)
        : resendFrom(userMessageId, content),
    [hasUnsentRun, resendFrom, retryMessage, retryableMessage?.id]
  );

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
      // The composer drops files a model can't take, so they'd vanish without a word.
      const model = thread ? findModel(thread.settings.model) : undefined;
      const canTakeFiles =
        model?.type === 'text'
          ? Boolean(model.supportsVision || model.supportsFiles)
          : Boolean(
              model?.supportsImageReferences ||
              (model?.type === 'video' && model.supportsVideoReferences)
            );
      if (job.imageAttachments.length && !canTakeFiles) {
        toast.info("This model can't take files, so its files weren't put back.");
      } else if (job.imageAttachments.length) {
        // Its files go back with its text, up to what the composer holds.
        let left = 0;
        // Own keys have no limit there.
        const isByok = Boolean(model?.provider && getProviderKey(accountId, model.provider));
        setComposerAttachments((current) => {
          const room = isByok
            ? job.imageAttachments.length
            : Math.max(0, MAX_IMAGE_ATTACHMENTS - current.length);
          left = Math.max(0, job.imageAttachments.length - room);
          return [...current, ...job.imageAttachments.slice(0, room)];
        });
        if (left) {
          toast.info(
            `${left === 1 ? '1 file' : `${left} files`} didn't fit - the composer holds ${MAX_IMAGE_ATTACHMENTS}. Add ${left === 1 ? 'it' : 'them'} again to send ${left === 1 ? 'it' : 'them'}.`
          );
        }
      }
      return true;
    },
    [accountId, cancelQueuedChatJob, findModel, setComposerAttachments, setEditorState, thread]
  );

  /** Lets a paused chat's waiting prompts go out, oldest first. */
  const resumeQueue = useCallback(() => {
    const next = queuedJobs[0];
    if (!thread || !next) return;
    // The prompt goes out with the settings it was sent with. A saved key locked since then (the
    // Lock button, say) asks to unlock from this press, rather than
    // failing once sent.
    const { settings } = next.thread;
    const supportsTools = findModel(settings.model)?.supportsTools;
    if (hasLockedRequestKey(accountId, settings, supportsTools)) {
      const threadId = thread.id;
      unlockProviders(getRequestKeys(accountId, settings, supportsTools)).then(
        (unlocked) => unlocked && resumeChatQueue(threadId),
        () => {
          // The unlock prompt reports its own problems.
        }
      );
      return;
    }
    resumeChatQueue(thread.id);
  }, [accountId, findModel, queuedJobs, resumeChatQueue, thread, unlockProviders]);

  return {
    isChatLoading,
    isQueued: Boolean(queuedJob),
    resumeQueue,
    submitMessage,
    unlockThreadKey,
    // With prompts waiting, only once the queue has paused for the failure.
    canRetry: Boolean(retryableMessage) && !isChatLoading && (!queuedJob || isQueuePaused),
    retryableMessageId: retryableMessage?.id,
    /** Prompts never sent after the retryable one, which go out after it. */
    retryFollowers: unsentAfter.length,
    /** The prompts never sent after the retryable one; they can't be edited on their own. */
    unsentFollowerIds: unsentAfter.map(({ id }) => id),
    retryMessage,
    editMessage,
    /** Whether an edit or regeneration can be sent now: nothing is running or queued. */
    canResend: !isChatLoading && !queuedJob && !isBusyElsewhere,
    isBusyElsewhere,
    resendFrom,
    regenerateReply,
    stopChat,
    cancelQueuedMessage,
  };
};

export default useSubmitMessage;
