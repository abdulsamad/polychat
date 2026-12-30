import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
} from 'react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useUser } from '@/hooks/useAccount';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownIcon, HistoryIcon, KeyRoundIcon, RotateCcwIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  threadActiveJobAtom,
  byokHintAtom,
  editorAtom,
  MAX_ACTIVE_CHATS,
  threadAtom,
  threadChatErrorsAtom,
  threadLoadingAtom,
  messagesAtom,
  showPreviousReplyAtom,
  threadPreviousReplyAtom,
  threadQueuedJobAtom,
  threadQueuedJobsAtom,
  threadQueuePausedAtom,
  threadQueuePauseReasonAtom,
  type IMessage,
  pictureQuestionsAtom,
} from '@/store';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useSidebar } from '@/components/ui/sidebar';
import Message from '@/components/Message';
import { describeReplaced } from '@/components/Message/MessageEditor';
import RegenerateWith from '@/components/Message/RegenerateWith';
import { CodeRunContext, type CodeRunSource } from '@/components/Message/code-run';
import { Button } from '@/components/ui/button';
import useFollowLatest from '@/hooks/useFollowLatest';
import useMessageJump from '@/hooks/useMessageJump';
import useSubmitMessage from '@/hooks/useSubmitMessage';
import { getName } from '@/utils';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import { features } from '@/utils/features';
import { findMissingIds, withProjectFiles } from '@/utils/project-files';
import { getProjectFiles } from '@/utils/projects';
import { threadProjectAtom } from '@/store/projects';
import { isPythonFile } from '@/utils/python/chat-files';
import { withFiles } from '@/utils/stored-files';
import { useMissingFiles } from '@/hooks/useIsFileMissing';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { getProviderKey } from '@/utils/byok-vault';
import { providerForModel } from '@/utils/byok-providers';
import { type ImageAttachment, profiles, type profilesType } from 'utils';
import { supportedImageModels } from 'utils';

import { MESSAGE_CLASS_NAMES } from './message-class-names';
import Empty from './Empty';
import Typing from './Typing';
import ImageGenerating from './ImageGenerating';
import ByokHint from './ByokHint';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useThreadFamily, useThreadForks } from '@/hooks/useThreadForks';
import { canForkMessage } from '@/utils/thread-forks';
import { canEditPrompt, getRegenerableId, isPaidVideo } from '@/utils/message-actions';
import { getVideoPrice, withPrice } from '@/utils/video-settings';
import { getRetryRun } from '@/utils/retry-run';
import { BUSY_ELSEWHERE_TEXT, takeOverChat } from '@/utils/chat-tab-locks';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import ForkDivider from './ForkDivider';
import { ChatViewers } from './ChatViewers';
import { getDisplayName } from '@/components/ModelCombobox';
import type { ModelOption } from '@/hooks/useByokModelAvailability';

type Participant = {
  name: string | undefined | null;
  messageClassNames: HTMLAttributes<HTMLSpanElement>['className'];
};

export type UserInfo = {
  user: Participant & { avatarImageSrc: string };
  assistant: Participant & { assistantProfile: profilesType };
};

const NO_FILES: ImageAttachment[] = [];

const WAITING_TURN_TEXT = `Up to ${MAX_ACTIVE_CHATS} chats can reply at once, not counting videos. This one is waiting for its turn.`;

interface ThreadProps {
  className?: HTMLAttributes<HTMLDivElement>['className'];
  /** Looks up a reply's model in the listed models, so the reply can show its maker's mark. */
  findModel: (modelName: string) => ModelOption | undefined;
  /** Every listed model, for asking another one for the last reply. */
  models: readonly ModelOption[];
}

/**
 * After an action that removed the button it came from. Only with a mouse: on touch screens this
 * would open the keyboard unasked.
 */
const focusComposerWithMouse = () => {
  if (document.activeElement && document.activeElement !== document.body) return;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  document.querySelector<HTMLElement>('.composer-editor')?.focus({ preventScroll: true });
};

const Thread = ({ className, findModel, models }: ThreadProps) => {
  const messages = useAtomValue(messagesAtom);
  const thread = useAtomValue(threadAtom);
  const isChatResponseLoading = useAtomValue(threadLoadingAtom);
  const chatError = useAtomValue(threadChatErrorsAtom)[thread?.id || ''];
  const byokHint = useAtomValue(byokHintAtom);
  const openByokSettings = useOpenByokSettings();
  const queuedJob = useAtomValue(threadQueuedJobAtom);
  const activeJob = useAtomValue(threadActiveJobAtom);
  const queuedJobs = useAtomValue(threadQueuedJobsAtom);
  const isQueuePaused = useAtomValue(threadQueuePausedAtom);
  const pauseReason = useAtomValue(threadQueuePauseReasonAtom);
  const {
    canRetry,
    retryableMessageId,
    isBusyElsewhere,
    retryFollowers,
    unsentFollowerIds,
    editMessage: editFrom,
    retryMessage,
    retryMessageWith,
    canResend,
    regenerateReply,
    regenerateReplyWith,
    cancelQueuedMessage,
    resumeQueue,
  } = useSubmitMessage();
  const store = useStore();
  const threadId = thread?.id;
  const isDemo = Boolean(thread?.metadata.isDemo);
  const codeRunSource = useMemo<CodeRunSource>(
    () => ({
      threadId,
      getFiles: async () => {
        const projectFiles = getProjectFiles(store.get(threadProjectAtom));
        return withProjectFiles(
          await withFiles(store.get(messagesAtom), isPythonFile),
          projectFiles,
          await findMissingIds(projectFiles)
        );
      },
      canSaveReport: features.savedReports,
      // An example has no composer to add it to.
      addToMessage: isDemo
        ? undefined
        : (text) => {
            if (!document.querySelector('.composer-editor')) {
              toast.info('Sign in or add your own key to ask about this result.');
              return false;
            }
            store.set(editorAtom, (draft) => appendToDraft(draft, textToEditorHtml(text)));
            toast.success('Added to your message');
            return true;
          },
    }),
    [isDemo, store, threadId]
  );
  // Messages are memoized; stable callbacks keep a streaming reply from re-rendering them all.
  const resendActions = useRef({ editFrom, regenerateReply, regenerateReplyWith });
  resendActions.current = { editFrom, regenerateReply, regenerateReplyWith };
  const editMessage = useCallback(
    (id: string, content: string) => resendActions.current.editFrom(id, content),
    []
  );
  // What the last press did to the answer, for screen readers.
  const [replyNotice, setReplyNotice] = useState('');
  // It ends with the request it reported, so the same words are announced again next time.
  useEffect(() => {
    if (!isChatResponseLoading) setReplyNotice('');
  }, [isChatResponseLoading, thread?.id]);
  // Called with no arguments: a click event would read as edited text.
  const retryRun = useCallback(() => {
    const isUnsent =
      messages.find(({ id }) => id === retryableMessageId)?.metadata.requestState === 'unsent';
    void retryMessage().then((sent) => {
      if (!sent) return;
      setReplyNotice(isUnsent ? 'Sending' : 'Trying again');
      // Its button goes with the error.
      requestAnimationFrame(focusComposerWithMouse);
    });
  }, [messages, retryMessage, retryableMessageId]);
  const regenerate = useCallback(
    async (id: string) => {
      const sent = await resendActions.current.regenerateReply(id);
      if (sent) {
        setReplyNotice(
          store.get(threadAtom)?.settings.modelType === 'video'
            ? 'Making another video'
            : 'Regenerating the reply'
        );
        // Its button goes with the reply it replaces.
        requestAnimationFrame(focusComposerWithMouse);
      }
      return sent;
    },
    [store]
  );
  const regenerateWith = useCallback((id: string, model: ModelOption) => {
    void resendActions.current.regenerateReplyWith(id, model).then((sent) => {
      if (sent) setReplyNotice(`Regenerating with ${getDisplayName(model)}`);
      focusComposerWithMouse();
    });
  }, []);
  // The failed prompt whose model picker is open.
  const [tryingId, setTryingId] = useState<string | null>(null);
  const retryWith = (id: string, model: ModelOption) => {
    void retryMessageWith(id, model).then((sent) => {
      if (sent) setReplyNotice(`Trying again with ${getDisplayName(model)}`);
      focusComposerWithMouse();
    });
  };
  const previousReply = useAtomValue(threadPreviousReplyAtom);
  const showPreviousReply = useSetAtom(showPreviousReplyAtom);
  const previousReplyRef = useRef<HTMLButtonElement>(null);
  const swapReply = () => {
    if (!previousReply || !showPreviousReply()) return;
    setReplyNotice(
      previousReply.isNewer ? 'Showing the newer reply' : 'Showing the previous reply'
    );
    if (!isDetached) jumpToLatest();
    // The button stays to swap back, unless the version put away had no reply.
    requestAnimationFrame(() => {
      if (!previousReplyRef.current) focusComposerWithMouse();
    });
  };
  const { forkThread } = useThreadForks();
  const forkAction = useRef(forkThread);
  forkAction.current = forkThread;
  const fork = useCallback((id: string, incognito = false) => {
    // The hook reports its own outcome.
    void forkAction.current(id, { incognito });
  }, []);
  const { lineage, linksByMessage } = useThreadFamily();
  const { user } = useUser();
  // Hints send a prompt, so they follow the composer: signed in, or a key for this chat's model.
  const showHints = Boolean(
    user?.id ||
    (thread &&
      getProviderKey(
        getAnonymousWorkspaceAccount(),
        providerForModel(thread.settings.model, thread.settings.modelProvider)
      ))
  );
  const hasMessages = messages.length > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const { isMobile, openMobile } = useSidebar();
  const jump = useMessageJump(contentRef, thread?.id);
  const { isDetached, jumpToLatest } = useFollowLatest({
    rootRef,
    contentRef,
    threadId: thread?.id,
    hasMessages,
    isDemo: Boolean(thread?.metadata.isDemo),
    isCovered: isMobile && openMobile,
    isReplying: isChatResponseLoading,
    queuedCount: queuedJobs.length,
    jump,
  });

  const userInfo = useCallback(
    ({
      profile,
      assistantName,
    }: Pick<IMessage['metadata'], 'profile' | 'assistantName'>): UserInfo => {
      // Saved replies keep their profile as written, which may be one the catalog has since dropped.
      const known = profiles.find((item) => item.code === profile);
      return {
        user: {
          name: getName(user),
          avatarImageSrc: user?.imageUrl || '/user.svg',
          messageClassNames: MESSAGE_CLASS_NAMES.user,
        },
        assistant: {
          name: assistantName || known?.text || 'Assistant',
          assistantProfile: thread?.metadata.isDemo || !known ? 'normal' : known.code,
          messageClassNames: MESSAGE_CLASS_NAMES.assistant,
        },
      };
    },
    [thread, user]
  );
  const latestAssistantId = messages.reduce<string | undefined>(
    (latest, { id, role }) => (role === 'assistant' ? id : latest),
    undefined
  );
  // Demo chats are read-only.
  const canEditMessages = Boolean(thread) && !thread?.metadata.isDemo;
  const regenerableId = getRegenerableId(messages);
  const isImageModel =
    thread?.settings.modelType === 'image' ||
    supportedImageModels.some(({ name }) => name === thread?.settings.model);

  const isVideoModel = thread?.settings.modelType === 'video';
  /** What the chat's next video costs with these files, for the actions that pay for one. */
  const getNextVideoPrice = (files?: ImageAttachment[]) =>
    isVideoModel
      ? getVideoPrice(
          thread.settings.modelConfig,
          findModel?.(thread.settings.model)?.videoCapabilities,
          files
        )
      : undefined;
  const lastPromptFiles = messages.findLast(({ role }) => role === 'user')?.imageAttachments;
  /** The video the alert is about, whatever model the chat has moved to since. */
  const failedReply =
    chatError && retryableMessageId
      ? messages[messages.findIndex(({ id }) => id === retryableMessageId) + 1]
      : undefined;
  const failedVideoId = failedReply?.type === 'video_url' ? failedReply.id : undefined;
  // A model that works from files only fails again once one is gone. Looked for from the start of the
  // request, so a failure never shows a Retry that then goes.
  const triedPrompt =
    isImageModel || isVideoModel
      ? messages.find(({ id }) => id === (retryableMessageId ?? activeJob?.userMessageId))
      : undefined;
  const lacksFiles = useMissingFiles(triedPrompt?.imageAttachments ?? NO_FILES).length > 0;
  const canOnlyFail = lacksFiles && triedPrompt?.metadata.requestState !== 'unsent';
  const offersRetry = Boolean(retryableMessageId) && !canOnlyFail;
  const describeEdit = (index: number, replaced: number) => {
    const keepsVideo = messages.slice(index + 1).some(isPaidVideo);
    if (!isVideoModel)
      return keepsVideo ? 'Sending adds a new message. Your video stays.' : undefined;
    const price = getNextVideoPrice(messages[index].imageAttachments);
    return [
      `Sending makes a new video${price ? `, ${price}` : ''}.`,
      keepsVideo ? 'The old one stays.' : replaced > 0 && describeReplaced(replaced, 'It'),
    ]
      .filter(Boolean)
      .join(' ');
  };

  // Queue controls per waiting prompt, kept stable so streamed tokens don't re-render them.
  const queuedProps = useMemo(
    () =>
      new Map(
        queuedJobs.map((job, index) => [
          // Looked up by a message's request id, which is a plain string.
          job.id as string,
          {
            paused: isQueuePaused,
            onCancel: () => cancelQueuedMessage(job.id),
            onSendNow: isQueuePaused && index === 0 ? resumeQueue : undefined,
            hasFollowers: index < queuedJobs.length - 1,
          },
        ])
      ),
    [cancelQueuedMessage, isQueuePaused, queuedJobs, resumeQueue]
  );
  const waitingCount = queuedJobs.length;
  const promptsWord = waitingCount === 1 ? 'prompt' : 'prompts';
  const waitingPrompts = waitingCount === 1 ? 'prompt' : `${waitingCount} prompts`;
  // After a reload, a reply cut short above the waiting prompts would be left unanswered by
  // sending them, so Retry is offered first.
  const onHoldText =
    pauseReason === 'reloaded'
      ? offersRetry
        ? `A reload cut the last reply short. Retry it first, or send the waiting ${waitingPrompts} now.`
        : `Your waiting ${waitingPrompts} ${waitingCount === 1 ? 'is' : 'are'} on hold after the reload. ${
            waitingCount === 1 ? 'Send it now or cancel it.' : 'Send them now or cancel any.'
          }`
      : `${pauseReason === 'failed' ? 'Reply failed' : 'Reply stopped'}, so the ${waitingPrompts} after it ${
          waitingCount === 1 ? 'is' : 'are'
        } on hold. ${
          waitingCount === 1
            ? 'Send it now or cancel it - a new prompt sends it first.'
            : 'Send them now or cancel any - a new prompt sends them first.'
        }`;

  // Prompts a closed page never sent: one press sends them, in order, after any reply cut off
  // before them. Said here too, since the button on the message may be out of view.
  const unsentFollowerSet = useMemo(() => new Set<string>(unsentFollowerIds), [unsentFollowerIds]);
  // While another tab uses the chat, the prompts it left pending here are its own: they're
  // badged, from where they start, and nothing is offered on them.
  const elsewhereIds = useMemo(() => {
    if (!isBusyElsewhere) return new Set<string>();
    const { retryableMessage, unsentAfter } = getRetryRun(
      messages,
      new Set<string>(queuedJobs.map(({ id }) => id))
    );
    return new Set<string>(
      retryableMessage ? [retryableMessage.id, ...unsentAfter.map(({ id }) => id)] : []
    );
  }, [isBusyElsewhere, messages, queuedJobs]);
  const useHere = useCallback(() => {
    const accountId = getActiveWorkspaceAccount();
    if (thread && accountId) void takeOverChat(accountId, thread.id);
  }, [thread]);
  const retryIndex = messages.findIndex(({ id }) => id === retryableMessageId);
  const retryState = messages[retryIndex]?.metadata.requestState;
  const notSentCount = unsentFollowerIds.length + (retryState === 'unsent' ? 1 : 0);
  const hasUnsentRun = notSentCount > 0;
  const nextPromptIndex = messages.findIndex(
    ({ role }, index) => index > retryIndex && role === 'user'
  );
  const cutOffReplies =
    retryIndex === -1
      ? 0
      : (nextPromptIndex === -1 ? messages.length : nextPromptIndex) - retryIndex - 1;
  const notSentPrompts = notSentCount === 1 ? 'prompt' : `${notSentCount} prompts`;
  const showNotSent = hasUnsentRun && !queuedJob && !chatError && !isChatResponseLoading;
  const notSentText = !showNotSent
    ? ''
    : retryState === 'unsent'
      ? `${notSentCount === 1 ? "A prompt wasn't" : `${notSentCount} prompts weren't`} sent. A new prompt sends ${notSentCount === 1 ? 'it' : 'them'} first.`
      : `A reply ${retryState === 'failed' ? 'failed' : 'was cut off'}, and the ${notSentPrompts} after it ${notSentCount === 1 ? "wasn't" : "weren't"} sent. ${
          canOnlyFail
            ? `A new prompt sends ${notSentCount === 1 ? 'it' : 'them'} first.`
            : `Retry it - ${notSentCount === 1 ? 'the prompt follows' : 'they follow'} in order.`
        }`;
  const notSentAction = canOnlyFail
    ? undefined
    : retryState === 'unsent'
      ? notSentCount === 1
        ? 'Send it'
        : 'Send them'
      : 'Retry';
  // The typing dots and any error belong to the request they report on, not below the prompts
  // still waiting after it: after the running request's last message, otherwise after the last
  // message that has gone out.
  const statusAnchorIndex = isChatResponseLoading
    ? messages.findLastIndex(({ metadata }) => metadata.requestId === activeJob?.id)
    : messages.findLastIndex(({ metadata }) => !queuedProps.has(metadata.requestId ?? ''));

  // As when regenerating, videos offer no choice of model.
  const tryAnotherModel = thread && models && chatError && retryableMessageId && !isVideoModel && (
    <RegenerateWith
      messageId={retryableMessageId}
      type={isImageModel ? 'image' : 'text'}
      value={thread.settings.model}
      models={models}
      open={tryingId === retryableMessageId}
      onOpenChange={(open) => setTryingId(open ? retryableMessageId : null)}
      followerIds={unsentFollowerIds}
      onPick={retryWith}
      canResend={canRetry}
      trigger="failure"
    />
  );

  // Gone with its error or its chat, the picker must not open by itself when one comes back.
  const canTryAnotherModel = Boolean(tryAnotherModel);
  useEffect(() => () => setTryingId(null), [canTryAnotherModel, retryableMessageId]);

  const isAskingAboutPicture = useAtomValue(pictureQuestionsAtom).some(
    ({ threadId }) => threadId === thread?.id
  );
  const requestStatus = (
    <>
      {(isChatResponseLoading || (isImageModel && Boolean(chatError))) &&
        (isImageModel ? (
          <ImageGenerating
            error={isChatResponseLoading ? undefined : chatError?.message}
            onRetry={offersRetry ? retryRun : undefined}
            canRetry={canRetry}
            retryAlternative={tryAnotherModel}
            size={
              thread?.settings.modelConfig &&
              'size' in thread.settings.modelConfig &&
              typeof thread.settings.modelConfig.size === 'string'
                ? thread.settings.modelConfig.size
                : undefined
            }
          />
        ) : // A video's card shows its own progress.
        messages[statusAnchorIndex]?.type === 'video_url' ||
          messages[statusAnchorIndex]?.webActivity ||
          messages[statusAnchorIndex]?.projectActivity ||
          messages[statusAnchorIndex]?.pythonProgress ||
          isAskingAboutPicture ||
          messages[statusAnchorIndex]?.pythonRuns?.length ? null : (
          <Typing />
        ))}
      {chatError && !isImageModel && (
        <Alert variant="destructive" className="my-4">
          <AlertTitle>
            {failedVideoId ? "Your video couldn't be made" : 'Generation failed'}
          </AlertTitle>
          <AlertDescription>
            <p>{chatError.message}</p>
            {isQueuePaused && waitingCount > 0 && (
              <p className="mt-1">
                {waitingCount} {promptsWord} {waitingCount === 1 ? 'is' : 'are'} waiting.{' '}
                {offersRetry
                  ? 'Retry this one first, or send the next one now.'
                  : 'Send the next one now.'}
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {offersRetry && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-foreground pointer-coarse:h-11"
                  disabled={!canRetry}
                  onClick={retryRun}>
                  <RotateCcwIcon />
                  {withPrice('Retry', getNextVideoPrice(lastPromptFiles))}
                </Button>
              )}
              {tryAnotherModel}
              {chatError.sharedServer && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-foreground pointer-coarse:h-11"
                  onClick={openByokSettings}>
                  <KeyRoundIcon />
                  Use your own key
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}
    </>
  );

  return (
    <CodeRunContext value={codeRunSource}>
      <ChatViewers messages={messages} chatId={threadId} onAsk={codeRunSource.addToMessage}>
        <div className={clsx('relative min-w-0', className)}>
          <ScrollArea
            ref={rootRef}
            className="thread-scroll box-border h-full min-w-0 px-2 sm:px-4 lg:px-7">
            <div
              ref={contentRef}
              className={clsx(
                // Holds its own hidden status lines, which could otherwise scroll the box around the thread.
                // The side padding is the last 4px of the thread's own, kept inside the clip so focus
                // rings aren't cut.
                'relative mx-auto w-full min-w-0 max-w-[64.5rem] flex-1 overflow-x-clip px-1 pb-5',
                // Messages stay in block flow so their margins collapse; the empty state fills the height.
                !hasMessages && 'flex flex-col'
              )}>
              {hasMessages ? (
                <>
                  {messages.map((chat, index) => {
                    const { role, metadata } = chat;
                    // The error banner offers Retry while the failure is live; after a reload or
                    // thread switch only the failed message itself can. Other messages get no retry
                    // props, so their memo is not invalidated.
                    const isRetryTarget =
                      offersRetry && !chatError && chat.id === retryableMessageId;
                    // A prompt still waiting to go out can be taken back, and a paused chat's next one
                    // sent; editing waits until it has gone.
                    const queued =
                      role === 'user' ? queuedProps.get(metadata.requestId ?? '') : undefined;
                    // The alert below it says why it failed and offers Retry.
                    // The first of a run not sent replaces only its own cut-off reply.
                    const messagesAfter =
                      hasUnsentRun && chat.id === retryableMessageId
                        ? cutOffReplies
                        : messages.length - index - 1;
                    const isToldByAlert = chat.id === failedVideoId;
                    // Said once: by the alert while it shows, later by the reply that was cut off.
                    const nextMessage = messages[index + 1];
                    const isFailureTold =
                      (Boolean(chatError) &&
                        (chat.id === retryableMessageId || chat.id === failedReply?.id)) ||
                      (role === 'user' &&
                        nextMessage?.role === 'assistant' &&
                        nextMessage.metadata.finishReason === 'error');
                    return (
                      <Fragment key={chat.id}>
                        {!isToldByAlert && (
                          <Message
                            {...userInfo(metadata)[role]}
                            {...chat}
                            modelOption={
                              role === 'assistant' ? findModel?.(metadata.model) : undefined
                            }
                            {...(isRetryTarget
                              ? {
                                  onRetry: retryRun,
                                  canRetry,
                                  retryFollowers,
                                  retryPrice: getNextVideoPrice(chat.imageAttachments),
                                }
                              : {})}
                            {...(chat.id === latestAssistantId ? { isLatest: true } : {})}
                            {...(queued ? { queued } : {})}
                            {...(chat.type === 'video_url' &&
                            queuedProps.has(metadata.requestId ?? '')
                              ? { isWaitingTurn: true }
                              : {})}
                            {...(elsewhereIds.has(chat.id) ? { inAnotherTab: true } : {})}
                            {...(isFailureTold ? { isFailureTold: true } : {})}
                            {...(canEditMessages &&
                            canEditPrompt(chat, queuedProps, unsentFollowerSet)
                              ? {
                                  onEdit: editMessage,
                                  editNote: describeEdit(index, messagesAfter),
                                  messagesAfter,
                                  canResend,
                                }
                              : {})}
                            {...(canEditMessages && chat.id === regenerableId
                              ? {
                                  onRegenerate: regenerate,
                                  ...(isVideoModel && {
                                    regenerateLabel: withPrice(
                                      'Make another video',
                                      getNextVideoPrice(lastPromptFiles)
                                    ),
                                  }),
                                  onRegenerateWith: regenerateWith,
                                  regenerateModels: models,
                                  canResend,
                                }
                              : {})}
                            {...(canEditMessages && canForkMessage(chat)
                              ? { onFork: fork, canForkIncognito: !thread?.metadata.incognito }
                              : {})}
                            {...(linksByMessage.has(chat.id)
                              ? { forkLinks: linksByMessage.get(chat.id) }
                              : {})}
                          />
                        )}
                        {thread?.metadata.fork?.messageId === chat.id && (
                          <ForkDivider lineage={lineage} />
                        )}
                        {byokHint?.threadId === thread?.id && byokHint?.messageId === chat.id && (
                          <ByokHint />
                        )}
                        {index === statusAnchorIndex && requestStatus}
                      </Fragment>
                    );
                  })}
                  {statusAnchorIndex === -1 && requestStatus}
                  {previousReply && canEditMessages && (
                    <Button
                      ref={previousReplyRef}
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 rounded-full text-muted-foreground hover:text-foreground active:scale-[0.97] sm:ml-14 pointer-coarse:h-11"
                      onClick={swapReply}>
                      <HistoryIcon className="size-3.5" />
                      {previousReply.isNewer ? 'Newer reply' : 'Previous reply'}
                    </Button>
                  )}
                  <p role="status" className="sr-only">
                    {replyNotice}
                  </p>
                  {isBusyElsewhere && (
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-2 py-3 text-center text-sm text-muted-foreground">
                      <span>{BUSY_ELSEWHERE_TEXT}</span>
                      {/* A tab left in the background can hold the chat for good; this takes it. */}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 rounded-full pointer-coarse:h-11"
                        title="Stops it in the other tab and opens it here"
                        onClick={useHere}>
                        Use it here
                      </Button>
                    </div>
                  )}
                  {notSentText && (
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-2 py-3 text-center text-sm text-muted-foreground">
                      <span>{notSentText}</span>
                      {notSentAction && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-full pointer-coarse:h-11"
                          disabled={!canRetry}
                          onClick={(event) => {
                            retryRun();
                            if (event.detail === 0) {
                              document.querySelector<HTMLElement>('.composer-editor')?.focus();
                            }
                          }}>
                          {notSentAction}
                        </Button>
                      )}
                    </div>
                  )}
                  {/* A text model's failure says so in its alert. This covers a stopped reply, a
                  failure whose alert was dismissed or shows as an image, and another chat's turn. */}
                  {queuedJob &&
                    (!chatError || isImageModel) &&
                    (isQueuePaused || !isChatResponseLoading) && (
                      <p className="px-2 py-3 text-center text-sm text-balance text-muted-foreground">
                        {isQueuePaused ? onHoldText : WAITING_TURN_TEXT}
                      </p>
                    )}
                  {/* Always mounted, so a change to the queue is announced. */}
                  <p role="status" className="sr-only">
                    {isBusyElsewhere
                      ? BUSY_ELSEWHERE_TEXT
                      : waitingCount === 0
                        ? notSentText
                          ? `${notSentText}${notSentAction ? ` ${notSentAction}.` : ''}`
                          : ''
                        : isQueuePaused
                          ? `${waitingCount} ${promptsWord} on hold.`
                          : isChatResponseLoading
                            ? `${waitingCount} ${promptsWord} queued. ${waitingCount === 1 ? 'It sends' : 'They send'} after the current reply.`
                            : WAITING_TURN_TEXT}
                  </p>
                </>
              ) : (
                <Empty
                  name={user?.emailAddresses.length ? getName(user) : ''}
                  showHints={showHints}
                  models={models}
                  findModel={findModel}
                />
              )}
            </div>
          </ScrollArea>
          <AnimatePresence>
            {hasMessages && isDetached && (
              <motion.div
                key="jump-to-latest"
                className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  title="Jump to latest message"
                  className="pointer-events-auto size-9 rounded-full border-border/70 bg-background/85 shadow-md backdrop-blur-md active:scale-[0.97] pointer-coarse:size-11"
                  onClick={jumpToLatest}>
                  <ArrowDownIcon className="size-4" />
                  <span className="sr-only">Jump to latest message</span>
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </ChatViewers>
    </CodeRunContext>
  );
};

export default Thread;
