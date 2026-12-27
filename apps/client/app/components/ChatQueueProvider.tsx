import { useEffect, useRef } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';

import {
  activeChatJobsAtom,
  assistantDraftsSessionEffect,
  assistantsSyncEffect,
  chatTabLocksEffect,
  chatsBusyElsewhereAtom,
  composerDraftSessionEffect,
  configSaveEffect,
  dequeueNextChatJobAtom,
  messageSaveEffect,
  giveUpChatAtom,
  moreRunsQuestionsAtom,
  pauseChatQueueAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  queuedPromptsSessionEffect,
  readyVideoChatsAtom,
  reloadChatFromStorageAtom,
  resetChatQueueAtom,
  restoreSyncEffect,
  threadAtom,
  threadChatErrorsAtom,
  toPromptMessage,
  upsertThreadMessageAtom,
  workspaceReadyAtom,
  type ChatJob,
} from '@/store';
import { projectsSyncEffect } from '@/store/projects';
import {
  getChatsBusyElsewhere,
  onChatBusyElsewhere,
  onChatLockLost,
  type ChatLockLoss,
  waitUntilChatFree,
} from '@/utils/chat-tab-locks';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import {
  abortAllStreams,
  clearActiveStream,
  isDiscardedStream,
  registerActiveStream,
} from '@/utils/chat-stream-registry';
import { setPythonChat } from '@/utils/python';
import { MORE_RUNS_WAIT_MS, type MoreRunsQuestion } from '@/utils/python/more-runs';
import useHandleChatResponse from '@/hooks/useHandleChatResponse';
import useScreenWakeLock, { REPLY_AWAKE_LIMIT_MS } from '@/hooks/useScreenWakeLock';

/** The question is in its chat, where someone reading another chat or page wouldn't see it. */
const MoreRunsToast = ({ question }: { question: MoreRunsQuestion }) => {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);
  const { threadId } = question;
  const isOpen = useLocation().pathname === `/${threadId}`;
  useEffect(() => {
    if (isOpen) return;
    const id = toast.info('A reply needs your OK to keep running Python', {
      duration: MORE_RUNS_WAIT_MS,
      action: { label: 'Open', onClick: () => navigateRef.current(`/${threadId}`) },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [isOpen, question, threadId]);
  return null;
};

const ChatQueueProvider = () => {
  const [activeJobs, setActiveJobs] = useAtom(activeChatJobsAtom);
  const moreRunsQuestions = useAtomValue(moreRunsQuestionsAtom);
  // A phone that locks would suspend the page and cut the reply off.
  useScreenWakeLock(
    activeJobs.some((job) => !moreRunsQuestions.some(({ threadId }) => threadId === job.threadId)),
    REPLY_AWAKE_LIMIT_MS,
    activeJobs.at(-1)?.id
  );
  const queuedJobs = useAtomValue(queuedChatJobsAtom);
  const pausedQueues = useAtomValue(pausedChatQueuesAtom);
  const busyElsewhere = useAtomValue(chatsBusyElsewhereAtom);
  // The queue runs on every page, so it is kept from every page.
  useAtomValue(queuedPromptsSessionEffect);
  useAtomValue(chatTabLocksEffect);
  // Saved from every page: a reply that ends on another page is kept, and its chat's lock is let
  // go only once it is.
  useAtomValue(messageSaveEffect);
  // Settings opens from every page.
  useAtomValue(configSaveEffect);
  useAtomValue(assistantsSyncEffect);
  useAtomValue(projectsSyncEffect);
  useAtomValue(restoreSyncEffect);
  useAtomValue(assistantDraftsSessionEffect);
  useAtomValue(composerDraftSessionEffect);
  const store = useStore();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);
  const workspaceReady = useAtomValue(workspaceReadyAtom);

  // Chats another tab is sending in wait here until it's done, then load again from storage.
  useEffect(() => {
    const accountId = getActiveWorkspaceAccount();
    if (!workspaceReady || !accountId) return;
    const controller = new AbortController();
    const watching = new Set<string>();
    const clearBusy = (threadId: string) =>
      store.set(chatsBusyElsewhereAtom, ({ [threadId]: _done, ...rest }) => rest);
    const watch = (threadId: string) => {
      if (watching.has(threadId) || controller.signal.aborted) return;
      watching.add(threadId);
      store.set(chatsBusyElsewhereAtom, (busy) => ({ ...busy, [threadId]: true }));
      void waitUntilChatFree(accountId, threadId, controller.signal).then(async (free) => {
        watching.delete(threadId);
        if (controller.signal.aborted) return;
        if (!free) {
          clearBusy(threadId);
          return;
        }
        const { wasOpen } = await store.set(reloadChatFromStorageAtom, threadId);
        // One notice per chat: a tab giving a chat up saves it once more, so it can reload twice.
        if (wasOpen)
          toast('Updated from the other tab.', { id: `updated-${threadId}`, duration: 2500 });
        // It may have been taken again while loading.
        const busyAgain = await getChatsBusyElsewhere(accountId);
        if (busyAgain.includes(threadId)) watch(threadId);
      });
    };
    // Another tab is sending in it: prompts this tab had there stop, so none goes out twice.
    const inUseElsewhere = (threadId: string, reason: ChatLockLoss = 'in-use') => {
      if (store.set(giveUpChatAtom, threadId)) {
        toast.info(
          reason === 'taken-over'
            ? 'This chat was opened in another tab, so it stopped here.'
            : 'Another tab is sending in this chat. Your prompt waits here as Not sent.'
        );
      }
      watch(threadId);
    };
    void getChatsBusyElsewhere(accountId).then((threadIds) =>
      threadIds.forEach((threadId) => inUseElsewhere(threadId))
    );
    const stopListening = onChatBusyElsewhere(accountId, (threadId) => inUseElsewhere(threadId));
    const stopLost = onChatLockLost((lockAccountId, threadId, reason) => {
      if (lockAccountId === accountId) inUseElsewhere(threadId, reason);
    });
    return () => {
      controller.abort();
      stopListening();
      stopLost();
      store.set(chatsBusyElsewhereAtom, {});
    };
  }, [store, workspaceReady]);
  const dequeueNextChatJob = useSetAtom(dequeueNextChatJobAtom);
  const pauseChatQueue = useSetAtom(pauseChatQueueAtom);
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const setErrors = useSetAtom(threadChatErrorsAtom);
  const upsertThreadMessage = useSetAtom(upsertThreadMessageAtom);
  const { handleChatResponse } = useHandleChatResponse();
  const handleChatResponseRef = useRef(handleChatResponse);
  useEffect(() => {
    handleChatResponseRef.current = handleChatResponse;
  }, [handleChatResponse]);

  // Starts one at a time, and looks again as each start changes the active ones. Paused chats are
  // skipped, so resuming one has to look again too.
  useEffect(() => {
    if (!queuedJobs.length) return;
    dequeueNextChatJob();
  }, [activeJobs, dequeueNextChatJob, queuedJobs.length, pausedQueues, busyElsewhere]);

  // The effect runs again as other chats' replies start and end; each job is sent once.
  const startedJobs = useRef(new WeakSet<ChatJob>());
  useEffect(() => {
    const start = (job: ChatJob) => {
      const controller = new AbortController();
      registerActiveStream(job.threadId, controller);

      upsertThreadMessage({
        threadId: job.threadId,
        message: toPromptMessage(job, {
          requestState: 'streaming',
          videoKey: job.videoKey,
        }),
      });

      void handleChatResponseRef
        .current({ job, signal: controller.signal })
        .then((result) => {
          if (isDiscardedStream(controller.signal)) return;
          if (result.status === 'discarded') return;
          // Prompts queued after a reply that was stopped or failed were written expecting it, so
          // they wait for the person instead of going out on their own.
          if (result.status === 'failed' || result.status === 'cancelled') {
            pauseChatQueue(job.threadId, result.status === 'failed' ? 'failed' : 'stopped');
          }

          // A video takes minutes, so the person may be reading another chat or page by now. One
          // they stopped waiting for has nothing to report.
          if (
            job.thread.settings.modelType === 'video' &&
            !controller.signal.aborted &&
            window.location.pathname !== `/${job.threadId}`
          ) {
            const options = {
              id: `video-${job.id}`,
              description: job.rename?.to ?? job.thread.metadata.name,
              duration: 15_000,
              action: { label: 'Open', onClick: () => navigateRef.current(`/${job.threadId}`) },
            };
            if (result.status === 'completed') {
              store.set(readyVideoChatsAtom, (chats) => ({ ...chats, [job.threadId]: true }));
              toast.success('Your video is ready', options);
            } else if (result.status === 'failed') {
              toast.error("Your video couldn't be made", options);
            } else {
              toast.info("Your video isn't here yet. Checking it is free.", options);
            }
          }

          if (result.status === 'failed') {
            setErrors((current) => ({ ...current, [job.threadId]: result.error }));
            upsertThreadMessage({
              threadId: job.threadId,
              message: toPromptMessage(job, {
                requestState: 'failed',
                videoKey: result.videoKey,
              }),
            });
            return;
          }

          upsertThreadMessage({
            threadId: job.threadId,
            message: toPromptMessage(job, {
              videoKey: 'videoKey' in result ? result.videoKey : undefined,
            }),
          });
        })
        .finally(() => {
          clearActiveStream(job.threadId, controller);
          setActiveJobs((current) => current.filter(({ id }) => id !== job.id));
        });
    };
    activeJobs.forEach((job) => {
      if (startedJobs.current.has(job)) return;
      startedJobs.current.add(job);
      start(job);
    });
  }, [activeJobs, pauseChatQueue, setActiveJobs, setErrors, store, upsertThreadMessage]);

  const { pathname } = useLocation();
  useEffect(() => {
    store.set(readyVideoChatsAtom, ({ [pathname.slice(1)]: _seen, ...rest }) => rest);
  }, [pathname, store]);

  const openThreadId = useAtomValue(threadAtom)?.id;
  useEffect(() => setPythonChat(openThreadId), [openThreadId]);

  useEffect(
    () => () => {
      abortAllStreams();
      setPythonChat();
      resetChatQueue();
    },
    [resetChatQueue]
  );

  return moreRunsQuestions.map((question) => (
    <MoreRunsToast key={question.threadId} question={question} />
  ));
};

export default ChatQueueProvider;
