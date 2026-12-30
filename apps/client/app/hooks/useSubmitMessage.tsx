import { useCallback, useEffect, useRef } from 'react';
import { getTime } from 'date-fns';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useUser } from '@/hooks/useAccount';
import { toast } from 'sonner';
import { getVideoSettings } from '@/utils/video-settings';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';
import { DemoFileError } from '@/utils/demo-files';
import { isTurnTaken, takeTurn } from '@/utils/take-turn';

import {
  getDefaultThreadName,
  assistantsAtom,
  byokProviderRequestAtom,
  cancelQueuedChatJobAtom,
  clearThreadChatErrorAtom,
  configAtom,
  composerAttachmentsAtom,
  editorAtom,
  threadBusyElsewhereAtom,
  enqueueChatJobAtom,
  forgetPreviousReplyAtom,
  getSettingsForModel,
  moveWaitingPromptsAtom,
  previousRepliesAtom,
  messagesAtom,
  removeThreadMessageAtom,
  resumeChatQueueAtom,
  retryRunAtom,
  threadAtom,
  threadLoadingAtom,
  threadQueuedJobAtom,
  threadQueuedJobsAtom,
  threadQueuePausedAtom,
  withOwnModel,
} from '@/store';
import type { ChatJob, IMessage, IThreadSettings } from '@/store';
import { loadProjectsAtom, projectWithFilesAtom, threadProjectAtom } from '@/store/projects';
import type { enabledModelsType, ImageAttachment } from 'utils';
import { abortThreadStream } from '@/utils/chat-stream-registry';
import { getProviderKey, getProviderKeyStatus } from '@/utils/byok-vault';
import { providerForModel } from '@/utils/byok-providers';
import { getRequestProblem } from '@/utils/offline-account';
import {
  canRunPython,
  describeMissingKey,
  getMissingKeyProvider,
  getRequestKeys,
  hasLockedRequestKey,
} from '@/utils/request-keys';
import { findAssistant, getActiveProfile } from '@/utils/assistants';
import { getProjectInstructions, getProjectWithFiles, isProjectSearchOn } from '@/utils/projects';
import { canModelReadFiles, isPaidVideo } from '@/utils/message-actions';
import { findMissingFiles, isPointer } from '@/utils/stored-files';
import { describeLargePdfs, getLargePdfs } from '@/utils/pdf';
import { keepReplacedReply, toReplySettings, type ReplacedAnswer } from '@/utils/previous-reply';
import { getActiveWorkspaceAccount, getAnonymousWorkspaceAccount } from '@/utils/storage';
import { keepStorageOnce } from '@/utils/keep-storage';
import { getNameFromPrompt } from '@/utils/thread-forks';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import { MAX_IMAGE_ATTACHMENTS } from '@/utils';
import { useByokModelAvailability, type ModelOption } from './useByokModelAvailability';
import { useSettingsPanel } from './useUrlPanel';
import { useVaultUnlock } from './useVaultUnlock';

const EARLIER_PROMPT_WAITS =
  "Earlier prompts that weren't sent go first, and one can't go yet. Send or delete it, then send this again.";

/** Another model to answer with, and the chat's settings on it. */
interface ModelSwitch {
  option: ModelOption;
  settings: IThreadSettings<enabledModelsType>;
}

const useSubmitMessage = () => {
  const thread = useAtomValue(threadAtom);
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
  const setPreviousReplies = useSetAtom(previousRepliesAtom);
  const forgetPreviousReply = useSetAtom(forgetPreviousReplyAtom);
  const store = useStore();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { findModel } = useByokModelAvailability();
  const { unlockProviders } = useVaultUnlock();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  // Nothing is offered again while another tab is sending: what it left is its own to send.
  const { retryableMessage, unsentAfter } = useAtomValue(retryRunAtom);

  /** Says why a request can't go now, before anything in the chat changes for it. */
  const isRefused = useCallback(
    (
      settings: Pick<IThreadSettings<enabledModelsType>, 'model' | 'modelProvider' | 'modelType'>,
      isOnHold = false
    ) => {
      const provider = providerForModel(settings.model, settings.modelProvider);
      const hasKey = getProviderKeyStatus(accountId, provider) !== 'missing';
      const problem = getRequestProblem(provider, hasKey);
      // Each sets the button, as a toast shown again under its id keeps the one it had.
      if (problem) {
        toast.info(problem, { id: 'request-refused', action: undefined, duration: undefined });
        return true;
      }
      const missing = getMissingKeyProvider(accountId, settings);
      if (!missing) return false;
      toast.info(describeMissingKey(missing, isOnHold), {
        id: 'request-refused',
        duration: 10_000,
        action: {
          label: missing === 'ollama' ? 'Add address' : 'Add key',
          onClick: () => {
            setByokProviderRequest(missing);
            openSettings('byok');
          },
        },
      });
      return true;
    },
    [accountId, openSettings, setByokProviderRequest]
  );

  // What sends reads the chat from the store: a press before it may have changed the chat since
  // this was last drawn.

  /**
   * Validates and queues a prompt; `history` is the conversation the request continues.
   * `isNewPrompt` is false when an earlier question is sent again unchanged, which must not name
   * a fork: regenerating in a fresh fork would give it the question it was copied with.
   * `retry` sends a prompt again in place, reusing its message: ahead of the prompts waiting after
   * it, or right after the prompt sent again just before it (`after`).
   * `switchTo` answers with another model, which the chat moves to once the prompt is queued.
   * Returns the prompt's message id, or null when it can't be sent.
   */
  const enqueuePrompt = useCallback(
    (
      rawPrompt: string,
      imageAttachments: ImageAttachment[],
      history: IMessage[],
      isNewPrompt: boolean,
      {
        retry,
        switchTo,
        replaces,
        videoKey,
        isLeftOut,
      }: {
        retry?: { of: IMessage['id']; after?: IMessage['id'] };
        switchTo?: ModelSwitch;
        /** The answer this asks for again, put back if the request is cancelled while it waits. */
        replaces?: ReplacedAnswer;
        /** Of the prompt this sends again, if the provider never answered it. */
        videoKey?: string;
        /** Of the prompt this sends again: its document stays out of later questions. */
        isLeftOut?: true;
      } = {}
    ): IMessage['id'] | null => {
      const prompt = rawPrompt.trim();
      const thread = store.get(threadAtom);

      if (!thread) {
        toast.error('This chat is still loading. Try again in a moment.');
        return null;
      }

      if (!prompt && imageAttachments.length === 0) return null;

      // Two tabs sending in one chat would each save over the other's replies.
      if (store.get(threadBusyElsewhereAtom)) {
        toast.info(BUSY_ELSEWHERE_REFUSAL);
        return null;
      }

      // A saved key that is still locked: this press opens the unlock prompt instead. The
      // composer unlocks before it gets here, so this covers resend, regenerate and retry.
      const requestSettings = switchTo?.settings ?? thread.settings;
      const model = switchTo?.option ?? findModel(requestSettings.model);
      const request = [
        accountId,
        requestSettings,
        model?.supportsTools,
        store.get(projectWithFilesAtom),
      ] as const;
      if (hasLockedRequestKey(...request)) {
        void unlockProviders(getRequestKeys(...request));
        return null;
      }

      if (model?.type === 'video' && !getProviderKey(accountId, 'openrouter')) {
        toast.error('Video generation needs your own OpenRouter key.');
        return null;
      }
      if (model?.type === 'video' && model.videoCapabilities) {
        const capabilities = model.videoCapabilities;
        // As they are shown and sent, which corrects a length older chats may hold.
        const settings = getVideoSettings(requestSettings.modelConfig, capabilities);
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
          return null;
        }
      }
      const runsPython = canRunPython(...request);
      if (!canModelReadFiles(model, imageAttachments, runsPython)) {
        toast.error(
          describeLargePdfs(getLargePdfs(imageAttachments, model?.provider), model?.provider) ??
            "This model can't read some of these files. Remove them or pick a model that can."
        );
        return null;
      }

      clearThreadChatError(thread.id);

      // A chat takes its name from the first thing asked in it, so the list reads apart.
      const promptName = isNewPrompt ? getNameFromPrompt(thread, history, prompt) : null;
      const id = crypto.randomUUID();
      const assistantMessageId = crypto.randomUUID();
      const createdAt = getTime(new Date());
      const isFirstMessage = isNewPrompt && !store.get(messagesAtom).length;
      const assistants = store.get(assistantsAtom);
      const assistant = findAssistant(assistants, requestSettings);
      const project = store.get(threadProjectAtom);
      const accepted = enqueueChatJob(
        {
          id,
          accountId,
          threadId: thread.id,
          prompt,
          imageAttachments,
          userMessageId: retry?.of ?? id,
          assistantMessageId,
          thread: {
            ...thread,
            // A chat whose assistant was deleted answers as Normal.
            settings: {
              ...requestSettings,
              profile: getActiveProfile(assistants, requestSettings),
            },
          },
          assistant: assistant && {
            name: assistant.name,
            instructions: assistant.instructions,
          },
          projectInstructions: getProjectInstructions(project),
          ...(project?.files && { projectFiles: project.files }),
          ...(project && isProjectSearchOn(project) && { searchedProjectId: project.id }),
          messages: history,
          config,
          createdAt,
          replaces,
          videoKey: videoKey ?? (model?.type === 'video' ? id : undefined),
          isLeftOut,
          rename: promptName ? { from: thread.metadata.name, to: promptName } : undefined,
          // An edited first message also has no history, but its chat had content before. One
          // sent again in place (`retry`) with nothing before it is still the first thing asked,
          // so cancelling it empties the chat like any first prompt.
          isFirstPrompt: !history.length && (Boolean(retry) || isFirstMessage),
        },
        { ahead: Boolean(retry), afterPrompt: retry?.after }
      );

      if (accepted) {
        // Nothing of an incognito chat is kept.
        if (!thread.metadata.incognito) keepStorageOnce();
        if (switchTo) {
          setThread((current) =>
            current?.id === thread.id ? { ...current, settings: requestSettings } : current
          );
        }
        if (isFirstMessage) {
          // An empty chat can stay open for days: it begins now, and the list goes by this date. So
          // does the name of one that only gets a file.
          setThread((current) =>
            current?.id === thread.id
              ? {
                  ...current,
                  metadata: {
                    ...current.metadata,
                    timestamp: createdAt,
                    ...(current.metadata.nameSource === 'default' && {
                      name: getDefaultThreadName(new Date(createdAt)),
                    }),
                  },
                }
              : current
          );
        }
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
      return accepted ? (retry?.of ?? id) : null;
    },
    [
      accountId,
      clearThreadChatError,
      config,
      enqueueChatJob,
      findModel,
      setThread,
      store,
      unlockProviders,
    ]
  );

  /** The keys of a waiting prompt's request, by the settings and files it was sent with. */
  const getWaitingKeys = useCallback(
    ({ thread: { settings, metadata }, projectFiles }: ChatJob) =>
      getRequestKeys(
        accountId,
        settings,
        findModel(settings.model)?.supportsTools,
        getProjectWithFiles(metadata.projectId, projectFiles)
      ),
    [accountId, findModel]
  );

  /**
   * Unlocks the saved keys that the thread's request uses, and those of the prompts on hold, which go
   * out before it, all at once. False if they stay locked, or if the first prompt on hold or the
   * thread's own model lacks its key: a later prompt fails by itself when its turn comes.
   */
  const unlockThreadKey = useCallback(async () => {
    if (!thread) return true;
    const onHold = store.get(threadQueuePausedAtom) ? store.get(threadQueuedJobsAtom) : [];
    // Both before the unlock, which would be asked for nothing.
    if (onHold[0] && isRefused(onHold[0].thread.settings, true)) return false;
    if (isRefused(thread.settings)) return false;
    return unlockProviders([
      ...onHold.flatMap(getWaitingKeys),
      ...getRequestKeys(
        accountId,
        thread.settings,
        findModel(thread.settings.model)?.supportsTools,
        store.get(projectWithFilesAtom)
      ),
    ]);
  }, [accountId, findModel, getWaitingKeys, isRefused, store, thread, unlockProviders]);

  /**
   * Sends a user message again, as written or with `content` in its place, with the thread's
   * current settings. It and everything after it are replaced only once the new request is
   * queued, so a rejected resend keeps the conversation as it was. When that would replace a
   * video the person paid for, it goes at the end of the chat instead.
   */
  const resendFrom = useCallback(
    (userMessageId: string, content?: string, switchTo?: ModelSwitch) => {
      // Replacing the conversation under a running or waiting request would cut it from its reply.
      const thread = store.get(threadAtom);
      if (!thread || store.get(threadLoadingAtom) || store.get(threadQueuedJobAtom)) return false;

      const messages = store.get(messagesAtom);
      const index = messages.findIndex(({ id }) => id === userMessageId);
      const userMessage = messages[index];
      if (!userMessage || userMessage.role !== 'user') return false;

      const staleMessages = messages.slice(index);
      if (staleMessages.some(isPaidVideo)) {
        return Boolean(
          enqueuePrompt(
            content ?? userMessage.content,
            userMessage.imageAttachments ?? [],
            messages,
            true,
            { switchTo, isLeftOut: userMessage.isLeftOut }
          )
        );
      }
      const isEdited = content !== undefined && content.trim() !== userMessage.content.trim();
      // The same question asked again keeps the answer it replaces, unless later prompts went too.
      const keepsAnswer = !isEdited && !staleMessages.slice(1).some(({ role }) => role === 'user');
      // Taken first, as sending ends the standing in.
      const ownSettings = toReplySettings(withOwnModel(thread).settings);
      const sentId = enqueuePrompt(
        content ?? userMessage.content,
        userMessage.imageAttachments ?? [],
        messages.slice(0, index),
        isEdited,
        {
          switchTo,
          videoKey: userMessage.metadata.videoKey,
          isLeftOut: userMessage.isLeftOut,
          replaces: keepsAnswer
            ? {
                messages: staleMessages,
                settings: ownSettings,
                previous: store.get(previousRepliesAtom)[thread.id],
              }
            : undefined,
        }
      );
      if (!sentId) return false;

      staleMessages.forEach(({ id }) => removeThreadMessage({ threadId: thread.id, id }));
      if (!keepsAnswer) forgetPreviousReply(thread.id);
      else {
        setPreviousReplies((current) => ({
          ...current,
          [thread.id]: keepReplacedReply(
            current[thread.id],
            staleMessages,
            ownSettings,
            sentId,
            toReplySettings(switchTo?.settings ?? thread.settings)
          ),
        }));
      }
      return true;
    },
    [enqueuePrompt, forgetPreviousReply, removeThreadMessage, setPreviousReplies, store]
  );

  /**
   * Asks again for a reply, by resending the user message it answered. Only for the chat's last
   * reply: a message sent after it would be replaced too. `switchTo` asks another model.
   */
  const regenerate = useCallback(
    (assistantMessageId: string, switchTo?: ModelSwitch) => {
      const messages = store.get(messagesAtom);
      const index = messages.findIndex(({ id }) => id === assistantMessageId);
      if (index === -1 || messages.slice(index + 1).some(({ role }) => role === 'user')) {
        return false;
      }
      const question = messages.slice(0, index).findLast(({ role }) => role === 'user');
      // A prompt never sent goes with Send, after the ones before it, not on its own.
      if (question?.metadata.requestState === 'unsent') return false;
      return question ? resendFrom(question.id, undefined, switchTo) : false;
    },
    [resendFrom, store]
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
    (run: readonly IMessage[], content?: string, switchTo?: ModelSwitch) => {
      const thread = store.get(threadAtom);
      if (!thread) return 0;
      const messages = store.get(messagesAtom);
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
          {
            retry: { of: message.id, after: previous },
            switchTo,
            videoKey: message.metadata.videoKey,
            isLeftOut: message.isLeftOut,
          }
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
    [enqueuePrompt, removeThreadMessage, store]
  );

  const retry = useCallback(
    /** `content` sends the first one edited; `switchTo` asks another model. */
    (content?: string, switchTo?: ModelSwitch) => {
      const { retryableMessage, unsentAfter } = store.get(retryRunAtom);
      const queuedJobs = store.get(threadQueuedJobsAtom);
      if (!retryableMessage || store.get(threadLoadingAtom)) return false;
      const inPlace =
        queuedJobs.length > 0 ||
        unsentAfter.length > 0 ||
        retryableMessage.metadata.requestState === 'unsent';
      if (!inPlace) return resendFrom(retryableMessage.id, undefined, switchTo);
      if (queuedJobs.length && !store.get(threadQueuePausedAtom)) return false;
      return sendInPlace([retryableMessage, ...unsentAfter], content, switchTo) > 0;
    },
    [resendFrom, sendInPlace, store]
  );

  const submit = useCallback(
    (rawPrompt: string, imageAttachments: ImageAttachment[] = []) => {
      // As with prompts on hold, a new prompt sends the ones not sent first, so they are
      // answered in order rather than reaching the model as questions without answers. If they
      // can't all go, neither does this one: the composer keeps it.
      const messages = store.get(messagesAtom);
      const { unsentRun } = store.get(retryRunAtom);
      if (unsentRun.length && sendInPlace(unsentRun) < unsentRun.length) {
        toast.info(EARLIER_PROMPT_WAITS);
        return false;
      }
      if (!enqueuePrompt(rawPrompt, imageAttachments, messages, true)) return false;
      const thread = store.get(threadAtom);
      if (thread) forgetPreviousReply(thread.id);
      return true;
    },
    [enqueuePrompt, forgetPreviousReply, sendInPlace, store]
  );

  /**
   * Edits a sent prompt. The first of a run never sent goes in place with the rest following;
   * any other prompt is sent again with what came after it replaced.
   */
  const edit = useCallback(
    (userMessageId: string, content: string) => {
      const { retryableMessage, unsentRun } = store.get(retryRunAtom);
      return unsentRun.length && userMessageId === retryableMessage?.id
        ? retry(content)
        : resendFrom(userMessageId, content);
    },
    [resendFrom, retry, store]
  );

  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  /**
   * Sends once these prompts are known to have their files, after any earlier press in this chat.
   * An image or video model can't be told that a file is gone, so it would fail once the replies
   * are removed: it is said now, and the chat stays as it is.
   */
  const sendWithFiles = useCallback(
    async (
      getPrompts: () => readonly (IMessage | undefined)[],
      send: () => boolean,
      {
        switchTo,
        onWait,
        onMissing,
      }: { switchTo?: ModelSwitch; onWait?: () => void; onMissing?: () => void } = {}
    ) => {
      const open = store.get(threadAtom);
      const chatId = open?.id;
      if (!chatId) return send();
      if (isRefused(switchTo?.settings ?? open.settings)) return false;
      let hasWaited = isTurnTaken(chatId);
      if (hasWaited) onWait?.();
      const isOpen = () =>
        !hasWaited ||
        (isMounted.current &&
          store.get(threadAtom)?.id === chatId &&
          getActiveWorkspaceAccount() === accountId);

      return takeTurn(chatId, async () => {
        if (!isOpen()) return false;
        if (store.get(threadProjectAtom)) {
          if (!hasWaited) onWait?.();
          hasWaited = true;
          // Another tab may have changed it a moment ago.
          await store.set(loadProjectsAtom);
          if (!isOpen()) return false;
        }
        const settings = store.get(threadAtom)?.settings;
        const type =
          switchTo?.option.type ??
          (settings && findModel(settings.model)?.type) ??
          settings?.modelType;
        const files =
          type === 'image' || type === 'video'
            ? getPrompts().flatMap((prompt) => prompt?.imageAttachments ?? [])
            : [];
        if (files.some(isPointer)) {
          if (!hasWaited) onWait?.();
          hasWaited = true;
          try {
            const problem = await findMissingFiles(files);
            if (problem) {
              toast.error(problem);
              onMissing?.();
              return false;
            }
          } catch (error) {
            console.error('Failed to look for the files of a prompt', error);
            toast.error(
              error instanceof DemoFileError
                ? error.message
                : "The files of this message couldn't be read. Try again."
            );
            return false;
          }
        }
        return isOpen() && send();
      });
    },
    [accountId, findModel, isRefused, store]
  );

  const findMessage = useCallback(
    (messageId: string) => store.get(messagesAtom).find(({ id }) => id === messageId),
    [store]
  );

  const submitMessage = useCallback(
    /** `onWait` is called if it can't go at once, when the person may go on typing. */
    async (rawPrompt: string, imageAttachments?: ImageAttachment[], onWait?: () => void) => {
      // Prompts on hold go out before a new one, each to the model it was written for.
      const onHold = store.get(threadQueuePausedAtom) && store.get(threadQueuedJobsAtom)[0];
      if (onHold && isRefused(onHold.thread.settings, true)) return false;
      return sendWithFiles(
        () => store.get(retryRunAtom).unsentRun,
        () => submit(rawPrompt, imageAttachments),
        { onWait, onMissing: () => toast.info(EARLIER_PROMPT_WAITS) }
      );
    },
    [isRefused, sendWithFiles, store, submit]
  );

  const editMessage = useCallback(
    (userMessageId: string, content: string) =>
      sendWithFiles(
        () => {
          const { retryableMessage, unsentRun } = store.get(retryRunAtom);
          return unsentRun.length && userMessageId === retryableMessage?.id
            ? unsentRun
            : [findMessage(userMessageId)];
        },
        () => edit(userMessageId, content)
      ),
    [edit, findMessage, sendWithFiles, store]
  );

  const retryMessage = useCallback(
    (switchTo?: ModelSwitch) =>
      sendWithFiles(
        () => {
          const { retryableMessage, unsentAfter } = store.get(retryRunAtom);
          return [retryableMessage, ...unsentAfter];
        },
        () => retry(undefined, switchTo),
        { switchTo }
      ),
    [retry, sendWithFiles, store]
  );

  const regenerateReply = useCallback(
    (assistantMessageId: string, switchTo?: ModelSwitch) =>
      sendWithFiles(
        () => {
          const messages = store.get(messagesAtom);
          const index = messages.findIndex(({ id }) => id === assistantMessageId);
          return [messages.slice(0, index).findLast(({ role }) => role === 'user')];
        },
        () => regenerate(assistantMessageId, switchTo),
        { switchTo }
      ),
    [regenerate, sendWithFiles, store]
  );

  /**
   * Moves the chat to another model as `send` asks it. A locked key is unlocked first and the
   * request then goes out; refused or cancelled, nothing changes. Resolves true once queued.
   */
  const sendWithModel = useCallback(
    async (option: ModelOption, send: (switchTo: ModelSwitch) => Promise<boolean>) => {
      if (!thread) return false;
      if (isBusyElsewhere) {
        toast.info(BUSY_ELSEWHERE_REFUSAL);
        return false;
      }
      const settingsFor = (settings: IThreadSettings<enabledModelsType>) =>
        // The chat's own model keeps the settings chosen for it.
        settings.model === option.name
          ? settings
          : getSettingsForModel(settings, option.name, option);
      const keys = getRequestKeys(
        accountId,
        settingsFor(thread.settings),
        option.supportsTools,
        store.get(projectWithFilesAtom)
      );
      if (isRefused(settingsFor(thread.settings))) return false;
      if (!(await unlockProviders(keys))) return false;
      // Another page, chat or account may have opened meanwhile; the request was not for it.
      const open = store.get(threadAtom);
      if (!isMounted.current || open?.id !== thread.id) return false;
      if (getActiveWorkspaceAccount() !== accountId) return false;
      return send({ option, settings: settingsFor(open.settings) });
    },
    [accountId, isBusyElsewhere, isRefused, store, thread, unlockProviders]
  );

  /** Asks another model for a reply. */
  const regenerateReplyWith = useCallback(
    (assistantMessageId: string, option: ModelOption) =>
      sendWithModel(option, (switchTo) => regenerateReply(assistantMessageId, switchTo)),
    [regenerateReply, sendWithModel]
  );

  /** Sends the failed prompt to another model, and those waiting for the failed model with it. */
  const retryMessageWith = useCallback(
    (promptId: string, option: ModelOption) =>
      sendWithModel(option, async (switchTo) => {
        const { retryableMessage: failed } = store.get(retryRunAtom);
        // Another prompt may have failed while a key was being unlocked.
        if (!thread || failed?.id !== promptId || !(await retryMessage(switchTo))) return false;
        // The model that failed, which the composer may have moved on from since.
        const from = failed.metadata.model;
        // Picked again, it leaves the waiting prompts with the settings they were sent with.
        if (from && from !== option.name) {
          store.set(moveWaitingPromptsAtom, {
            threadId: thread.id,
            from,
            ...switchTo,
            runsPython: canRunPython(
              accountId,
              switchTo.settings,
              option.supportsTools,
              store.get(projectWithFilesAtom)
            ),
          });
        }
        return true;
      }),
    [accountId, retryMessage, sendWithModel, store, thread]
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
      // A regeneration taken back leaves the chat as it was, so its prompt isn't a draft.
      if (job.replaces) return true;
      const { prompt } = job;
      if (prompt) {
        // After any draft, so the caret lands at its end in view, and prompts taken back one by
        // one keep the order they were sent in.
        setEditorState((draft) => appendToDraft(draft, textToEditorHtml(prompt)));
      }
      // The composer drops files a model can't take, so they'd vanish without a word.
      const model = thread ? findModel(thread.settings.model) : undefined;
      const canTakeFiles =
        model?.type === 'text' ||
        model?.supportsImageReferences ||
        (model?.type === 'video' && model.supportsVideoReferences);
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
    // The prompts go out with the settings they were sent with, one after another. A saved key
    // locked since then (the Lock button, say) asks to unlock from this press, rather than failing
    // once sent.
    if (isRefused(next.thread.settings, true)) return;
    const keys = queuedJobs.flatMap(getWaitingKeys);
    if (keys.some((key) => getProviderKeyStatus(accountId, key) === 'locked')) {
      const threadId = thread.id;
      unlockProviders(keys).then(
        (unlocked) => unlocked && resumeChatQueue(threadId),
        () => {
          // The unlock prompt reports its own problems.
        }
      );
      return;
    }
    resumeChatQueue(thread.id);
  }, [accountId, getWaitingKeys, isRefused, queuedJobs, resumeChatQueue, thread, unlockProviders]);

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
    retryMessageWith,
    editMessage,
    /** Whether an edit or regeneration can be sent now: nothing is running or queued. */
    canResend: !isChatLoading && !queuedJob && !isBusyElsewhere,
    isBusyElsewhere,
    regenerateReply,
    regenerateReplyWith,
    stopChat,
    cancelQueuedMessage,
  };
};

export default useSubmitMessage;
