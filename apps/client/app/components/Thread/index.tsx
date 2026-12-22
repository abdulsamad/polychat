import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
} from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownIcon, HistoryIcon, KeyRoundIcon, RotateCcwIcon } from 'lucide-react';

import {
  activeChatJobAtom,
  byokHintAtom,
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
} from '@/store';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useSidebar } from '@/components/ui/sidebar';
import Message from '@/components/Message';
import RegenerateWith from '@/components/Message/RegenerateWith';
import { Button } from '@/components/ui/button';
import useSubmitMessage from '@/hooks/useSubmitMessage';
import { getName } from '@/utils';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { getProviderKey } from '@/utils/byok-vault';
import { providerForModel } from '@/utils/byok-providers';
import { profiles, type profilesType } from 'utils';
import { supportedImageModels } from 'utils';

import { MESSAGE_CLASS_NAMES } from './message-class-names';
import Empty from './Empty';
import Typing from './Typing';
import UsageStatus from './UsageStatus';
import ImageGenerating from './ImageGenerating';
import ByokHint from './ByokHint';
import useOpenByokSettings from '@/hooks/useOpenByokSettings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useThreadFamily, useThreadForks } from '@/hooks/useThreadForks';
import { canForkMessage } from '@/utils/thread-forks';
import { canEditPrompt, getRegenerableId } from '@/utils/message-actions';
import { getRetryRun } from '@/utils/retry-run';
import { BUSY_ELSEWHERE_TEXT, takeOverChat } from '@/utils/chat-tab-locks';
import { getActiveWorkspaceAccount } from '@/utils/lforage';
import ForkDivider from './ForkDivider';
import { ChatImageViewer } from './ChatImageViewer';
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

interface ThreadProps {
  className?: HTMLAttributes<HTMLDivElement>['className'];
  /** Looks up a reply's model in the listed models, so the reply can show its maker's mark. */
  findModel?: (modelName: string) => ModelOption | undefined;
  /** Every listed model, for asking another one for the last reply. */
  models?: readonly ModelOption[];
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
  const activeJob = useAtomValue(activeChatJobAtom);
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
    resendFrom,
    regenerateReply,
    regenerateReplyWith,
    cancelQueuedMessage,
    resumeQueue,
  } = useSubmitMessage();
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
    if (!retryMessage()) return;
    setReplyNotice(isUnsent ? 'Sending' : 'Trying again');
    // Its button goes with the error.
    requestAnimationFrame(focusComposerWithMouse);
  }, [messages, retryMessage, retryableMessageId]);
  const regenerate = useCallback((id: string) => {
    const sent = resendActions.current.regenerateReply(id);
    if (sent) {
      setReplyNotice('Regenerating the reply');
      // Its button goes with the reply it replaces.
      requestAnimationFrame(focusComposerWithMouse);
    }
    return sent;
  }, []);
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
  const shouldStickToBottom = useRef(true);
  // Mirrors the ref for rendering: true once the reader scrolls away from the newest message.
  const [isDetached, setIsDetached] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const bottomSentinelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScrollAtRef = useRef(0);
  const pendingScrollRef = useRef(false);
  const initialScrollThreadIdRef = useRef<string | null>(null);
  const initialScrollReadyRef = useRef(false);
  const autoScrollInProgressRef = useRef(false);
  const autoScrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set once the reader clicks, taps, scrolls or types in the thread. From then until the next
  // reply starts, content growth is theirs (a preview opening, thinking expanding), so the view
  // stays where they are instead of following the bottom.
  const readerChangedContentRef = useRef(false);
  const isResponseLoadingRef = useRef(isChatResponseLoading);
  useEffect(() => {
    isResponseLoadingRef.current = isChatResponseLoading;
  }, [isChatResponseLoading]);
  const reducedMotion = useReducedMotion();
  const { isMobile, openMobile } = useSidebar();

  const setStickToBottom = useCallback((stick: boolean) => {
    shouldStickToBottom.current = stick;
    setIsDetached(!stick);
  }, []);

  // The reader's input always wins over a programmatic scroll. Whether to keep following is
  // then decided by where they end up, so a tap at the bottom does not stop following.
  const cancelAutoScroll = useCallback(() => {
    autoScrollInProgressRef.current = false;
    pendingScrollRef.current = false;
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    if (autoScrollTimeoutRef.current !== null) {
      clearTimeout(autoScrollTimeoutRef.current);
      autoScrollTimeoutRef.current = null;
    }
  }, []);

  /** Scrolls to the newest message, ignoring the scroll events it causes while it runs. */
  const scrollToLatest = useCallback(
    (behavior: ScrollBehavior) => {
      const sentinel = bottomSentinelRef.current;
      if (!sentinel) return;

      autoScrollInProgressRef.current = true;
      sentinel.scrollIntoView({ behavior, block: 'end' });
      lastScrollAtRef.current = Date.now();
      if (autoScrollTimeoutRef.current !== null) clearTimeout(autoScrollTimeoutRef.current);
      autoScrollTimeoutRef.current = setTimeout(
        () => {
          autoScrollInProgressRef.current = false;
          autoScrollTimeoutRef.current = null;
          // A scroll event racing late layout can mark the view as away while it sits at the
          // bottom; settle on where it actually ended up.
          const viewport = rootRef.current?.querySelector<HTMLElement>(
            '[data-slot="scroll-area-viewport"]'
          );
          if (
            viewport &&
            viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 24
          ) {
            setStickToBottom(true);
          }
        },
        behavior === 'smooth' ? 650 : 100
      );
    },
    [setStickToBottom]
  );

  const scheduleScrollToBottom = useCallback(
    (behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth') => {
      if (!shouldStickToBottom.current || !bottomSentinelRef.current) return;
      // While an earlier prompt is edited, a phone's keyboard shrinks the thread and a reply may
      // stream: following the end would take the field being typed in out of view.
      const isEditingPrompt = () =>
        document.activeElement instanceof HTMLTextAreaElement &&
        contentRef.current?.contains(document.activeElement);
      if (isEditingPrompt()) return;

      const elapsed = Date.now() - lastScrollAtRef.current;
      const delay = Math.max(0, 110 - elapsed);
      pendingScrollRef.current = true;

      if (scrollTimerRef.current !== null) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        scrollTimerRef.current = null;
        pendingScrollRef.current = false;
        if (!shouldStickToBottom.current || isEditingPrompt()) return;

        scrollToLatest(behavior);
      }, delay);
    },
    [reducedMotion, scrollToLatest]
  );

  useEffect(() => {
    const viewport = rootRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    );
    const sentinel = bottomSentinelRef.current;
    const content = contentRef.current;
    if (!viewport || !sentinel || !content) return;

    const handleViewportInteraction = () => {
      readerChangedContentRef.current = true;
      cancelAutoScroll();
    };

    const handleViewportScroll = () => {
      if (autoScrollInProgressRef.current) return;

      const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (distanceFromBottom <= 24) {
        setStickToBottom(true);
        return;
      }

      setStickToBottom(false);
      pendingScrollRef.current = false;
      if (scrollTimerRef.current !== null) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };

    viewport.addEventListener('pointerdown', handleViewportInteraction);
    viewport.addEventListener('touchstart', handleViewportInteraction, { passive: true });
    viewport.addEventListener('wheel', handleViewportInteraction, { passive: true });
    viewport.addEventListener('keydown', handleViewportInteraction);
    viewport.addEventListener('scroll', handleViewportScroll, { passive: true });

    const viewportBounds = viewport.getBoundingClientRect();
    const sentinelBounds = sentinel.getBoundingClientRect();
    setStickToBottom(
      sentinelBounds.top < viewportBounds.bottom + 24 && sentinelBounds.bottom > viewportBounds.top
    );

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setStickToBottom(true);
        } else if (!pendingScrollRef.current && !autoScrollInProgressRef.current) {
          // New content pushes the sentinel out of view before the follow-up scroll lands;
          // only a reader scrolling away should stop following.
          setStickToBottom(false);
          if (scrollTimerRef.current !== null) {
            clearTimeout(scrollTimerRef.current);
            scrollTimerRef.current = null;
          }
        }
      },
      { root: viewport, threshold: 0.8, rootMargin: '0px 0px 24px' }
    );
    observer.observe(sentinel);

    // Content growing, or the viewport shrinking (a taller composer), keeps a following reader
    // at the bottom. Resize callbacks run before intersection ones, so the pending scroll also
    // stops the sentinel briefly leaving view from reading as the reader scrolling away.
    const resizeObserver = new ResizeObserver((entries) => {
      if (!initialScrollReadyRef.current) return;
      const viewportResized = entries.some(({ target }) => target === viewport);
      if (!viewportResized && readerChangedContentRef.current && !isResponseLoadingRef.current) {
        return;
      }
      scheduleScrollToBottom('auto');
    });
    resizeObserver.observe(content);
    resizeObserver.observe(viewport);

    return () => {
      observer.disconnect();
      resizeObserver.disconnect();
      viewport.removeEventListener('pointerdown', handleViewportInteraction);
      viewport.removeEventListener('touchstart', handleViewportInteraction);
      viewport.removeEventListener('wheel', handleViewportInteraction);
      viewport.removeEventListener('keydown', handleViewportInteraction);
      viewport.removeEventListener('scroll', handleViewportScroll);
    };
  }, [hasMessages, scheduleScrollToBottom, cancelAutoScroll, setStickToBottom]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) clearTimeout(scrollTimerRef.current);
      if (autoScrollTimeoutRef.current !== null) clearTimeout(autoScrollTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!thread || (isMobile && openMobile)) return;
    if (initialScrollThreadIdRef.current === thread.id) return;

    initialScrollReadyRef.current = false;
    readerChangedContentRef.current = false;

    const initialScrollTimer = setTimeout(() => {
      initialScrollThreadIdRef.current = thread.id;
      initialScrollReadyRef.current = true;
      // An example chat is read from its question down, and nothing streams into it, so it opens
      // at the top and a late preview or image doesn't pull it to the bottom.
      if (thread.metadata.isDemo) {
        readerChangedContentRef.current = true;
        rootRef.current
          ?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')
          ?.scrollTo({ top: 0 });
        return;
      }
      setStickToBottom(true);
      scrollToLatest('auto');
    }, 0);

    return () => clearTimeout(initialScrollTimer);
  }, [thread, isMobile, openMobile, setStickToBottom, scrollToLatest]);

  // Starting a request (send, retry or a queued message) brings the reader back to the newest
  // message, even from far up the thread. Runs before the scroll effect below.
  useEffect(() => {
    if (!isChatResponseLoading) return;
    readerChangedContentRef.current = false;
    setStickToBottom(true);
  }, [isChatResponseLoading, setStickToBottom]);

  // Queuing a prompt is consent to follow too: it lands at the bottom, maybe out of view.
  const queuedCountRef = useRef(queuedJobs.length);
  useEffect(() => {
    if (queuedJobs.length > queuedCountRef.current) {
      readerChangedContentRef.current = false;
      setStickToBottom(true);
    }
    queuedCountRef.current = queuedJobs.length;
  }, [queuedJobs.length, setStickToBottom]);

  useEffect(() => {
    if (thread && initialScrollThreadIdRef.current === thread.id) {
      scheduleScrollToBottom();
    }
  }, [messages, thread, scheduleScrollToBottom]);

  const jumpToLatest = () => {
    readerChangedContentRef.current = false;
    setStickToBottom(true);
    scrollToLatest(reducedMotion ? 'auto' : 'smooth');
  };

  const userInfo = useCallback(
    (profile: profilesType | null | undefined): UserInfo => {
      // Saved replies keep their profile as written, which may be one the catalog has since dropped.
      const known = profiles.find((item) => item.code === profile);
      return {
        user: {
          name: getName(user),
          avatarImageSrc: user?.imageUrl || '/user.svg',
          messageClassNames: MESSAGE_CLASS_NAMES.user,
        },
        assistant: {
          name: known?.text || 'Assistant',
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
      ? retryableMessageId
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
      : `A reply ${retryState === 'failed' ? 'failed' : 'was cut off'}, and the ${notSentPrompts} after it ${notSentCount === 1 ? "wasn't" : "weren't"} sent. Retry it - ${notSentCount === 1 ? 'the prompt follows' : 'they follow'} in order.`;
  const notSentAction =
    retryState === 'unsent' ? (notSentCount === 1 ? 'Send it' : 'Send them') : 'Retry';
  // The typing dots and any error belong to the request they report on, not below the prompts
  // still waiting after it: after the running request's last message, otherwise after the last
  // message that has gone out.
  const statusAnchorIndex = isChatResponseLoading
    ? messages.findLastIndex(({ metadata }) => metadata.requestId === activeJob?.id)
    : messages.findLastIndex(({ metadata }) => !queuedProps.has(metadata.requestId ?? ''));

  // As when regenerating, videos offer no choice of model.
  const tryAnotherModel = thread &&
    models &&
    chatError &&
    retryableMessageId &&
    thread.settings.modelType !== 'video' && (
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

  // Gone with its error, the picker must not open by itself when the next one comes.
  const canTryAnotherModel = Boolean(tryAnotherModel);
  useEffect(() => {
    if (!canTryAnotherModel) setTryingId(null);
  }, [canTryAnotherModel]);

  const requestStatus = (
    <>
      {(isChatResponseLoading || (isImageModel && Boolean(chatError))) &&
        (isImageModel ? (
          <ImageGenerating
            error={isChatResponseLoading ? undefined : chatError?.message}
            onRetry={retryableMessageId ? retryRun : undefined}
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
        ) : // The reply's own web status says what is happening; dots would repeat it.
        messages[statusAnchorIndex]?.webActivity ? null : (
          <Typing />
        ))}
      {chatError && !isImageModel && (
        <Alert variant="destructive" className="my-4">
          <AlertTitle>Generation failed</AlertTitle>
          <AlertDescription>
            <p>{chatError.message}</p>
            {isQueuePaused && waitingCount > 0 && (
              <p className="mt-1">
                {waitingCount} {promptsWord} {waitingCount === 1 ? 'is' : 'are'} waiting. Retry this
                one first, or send the next one now.
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {retryableMessageId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-foreground pointer-coarse:h-11"
                  disabled={!canRetry}
                  onClick={retryRun}>
                  <RotateCcwIcon />
                  Retry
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
    <ChatImageViewer messages={messages}>
      <div className={clsx('relative min-w-0', className)}>
        <ScrollArea
          ref={rootRef}
          className="thread-scroll box-border h-full min-w-0 px-3 sm:px-5 lg:px-8">
          <div
            ref={contentRef}
            className={clsx(
              'mx-auto w-full min-w-0 max-w-5xl flex-1 overflow-x-clip pb-5',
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
                  const isRetryTarget = !chatError && chat.id === retryableMessageId;
                  // A prompt still waiting to go out can be taken back, and a paused chat's next one
                  // sent; editing waits until it has gone.
                  const queued =
                    role === 'user' ? queuedProps.get(metadata.requestId ?? '') : undefined;
                  return (
                    <Fragment key={chat.id}>
                      <Message
                        {...userInfo(metadata.profile)[role]}
                        {...chat}
                        modelOption={role === 'assistant' ? findModel?.(metadata.model) : undefined}
                        {...(isRetryTarget ? { onRetry: retryRun, canRetry, retryFollowers } : {})}
                        {...(chat.id === latestAssistantId ? { isLatest: true } : {})}
                        {...(queued ? { queued } : {})}
                        {...(elsewhereIds.has(chat.id) ? { inAnotherTab: true } : {})}
                        {...(canEditMessages && canEditPrompt(chat, queuedProps, unsentFollowerSet)
                          ? {
                              onEdit: editMessage,
                              // The first of a run not sent replaces only its own cut-off reply.
                              messagesAfter:
                                hasUnsentRun && chat.id === retryableMessageId
                                  ? cutOffReplies
                                  : messages.length - index - 1,
                              canResend,
                            }
                          : {})}
                        {...(canEditMessages && chat.id === regenerableId
                          ? {
                              onRegenerate: regenerate,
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
                  </div>
                )}
                {/* A text model's failure says so in its alert. This covers a stopped reply, a
                  failure whose alert was dismissed or shows as an image, and another chat's turn. */}
                {queuedJob &&
                  (!chatError || isImageModel) &&
                  (isQueuePaused || !isChatResponseLoading) && (
                    <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                      {isQueuePaused
                        ? onHoldText
                        : 'Waiting for a reply in another chat to finish.'}
                    </p>
                  )}
                {/* Always mounted, so a change to the queue is announced. */}
                <p role="status" className="sr-only">
                  {isBusyElsewhere
                    ? BUSY_ELSEWHERE_TEXT
                    : waitingCount === 0
                      ? notSentText
                        ? `${notSentText} ${notSentAction}.`
                        : ''
                      : isQueuePaused
                        ? `${waitingCount} ${promptsWord} on hold.`
                        : `${waitingCount} ${promptsWord} queued. ${waitingCount === 1 ? 'It sends' : 'They send'} after the current reply.`}
                </p>
                <UsageStatus />
                <div ref={bottomSentinelRef} aria-hidden="true" className="h-1" />
              </>
            ) : (
              <Empty name={user ? getName(user) : ''} showHints={showHints} />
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
    </ChatImageViewer>
  );
};

export default Thread;
