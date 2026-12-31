import { useEffect, useRef, useState } from 'react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';

import {
  activeChatJobsAtom,
  assistantDraftsSessionEffect,
  assistantsSyncEffect,
  chatTabLocksEffect,
  chatsBusyElsewhereAtom,
  composerDraftSessionEffect,
  configSaveEffect,
  dequeueNextChatJobAtom,
  endChatJobAtom,
  messageSaveEffect,
  giveUpChatAtom,
  moreRunsQuestionsAtom,
  pictureQuestionsAtom,
  pauseChatQueueAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  queuedPromptsSessionEffect,
  reloadChatFromStorageAtom,
  resetChatQueueAtom,
  restoreSyncEffect,
  threadAtom,
  threadChatErrorsAtom,
  toPromptMessage,
  unseenRepliesAtom,
  upsertThreadMessageAtom,
  workspaceReadyAtom,
  type ChatJob,
} from '@/store';
import { memoriesSyncEffect } from '@/store/memories';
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
  createJobStarter,
  isDiscardedStream,
  registerActiveStream,
} from '@/utils/chat-stream-registry';
import { preloadProviderCode } from '@/utils/provider-code';
import { setPythonChat } from '@/utils/python';
import { REPLY_QUESTION_WAIT_MS } from '@/utils/reply-question';
import useHandleChatResponse from '@/hooks/useHandleChatResponse';
import useScreenWakeLock, { REPLY_AWAKE_LIMIT_MS } from '@/hooks/useScreenWakeLock';

/** The question is in its chat, where someone reading another chat or page wouldn't see it. */
const QuestionToast = ({
  question,
  text,
  chatName,
}: {
  question: { threadId: string };
  text: string;
  chatName?: string;
}) => {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);
  const { threadId } = question;
  const isOpen = useLocation().pathname === `/${threadId}`;
  useEffect(() => {
    if (isOpen) return;
    const id = toast.info(text, {
      description: chatName,
      duration: REPLY_QUESTION_WAIT_MS,
      action: { label: 'Open', onClick: () => navigateRef.current(`/${threadId}`) },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [chatName, isOpen, question, text, threadId]);
  return null;
};

/** The chat's name as its prompt went out, which may be the prompt that named it. */
const getChatName = (job: ChatJob) => job.rename?.to ?? job.thread.metadata.name;

const ChatQueueProvider = () => {
  const activeJobs = useAtomValue(activeChatJobsAtom);
  const moreRunsQuestions = useAtomValue(moreRunsQuestionsAtom);
  const pictureQuestions = useAtomValue(pictureQuestionsAtom);
  const questions = [
    ...moreRunsQuestions.map((question) => ({
      question,
      text: 'A reply needs your OK to keep running Python',
    })),
    ...pictureQuestions.map((question) => ({
      question,
      text: 'A reply asks which picture to edit',
    })),
  ];
  // A phone that locks would suspend the page and cut the reply off.
  useScreenWakeLock(
    activeJobs.some((job) => !questions.some(({ question }) => question.threadId === job.threadId)),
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
  useAtomValue(memoriesSyncEffect);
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
  const endChatJob = useSetAtom(endChatJobAtom);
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

  const [startNewJobs] = useState(createJobStarter);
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

          // The person may be reading another chat or page by now. A reply they stopped waiting
          // for has nothing to report.
          const isUnseen =
            !controller.signal.aborted && window.location.pathname !== `/${job.threadId}`;
          if (isUnseen && (result.status === 'completed' || result.status === 'failed')) {
            const ended = result.status === 'completed' ? 'ready' : 'failed';
            store.set(unseenRepliesAtom, (unseen) => ({ ...unseen, [job.threadId]: ended }));
          }
          // Only a video, which takes minutes, is worth a toast too.
          if (isUnseen && job.thread.settings.modelType === 'video') {
            const options = {
              id: `video-${job.id}`,
              description: getChatName(job),
              duration: 15_000,
              action: { label: 'Open', onClick: () => navigateRef.current(`/${job.threadId}`) },
            };
            if (result.status === 'completed') {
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
          endChatJob(job);
        });
    };
    startNewJobs(activeJobs, start);
  }, [activeJobs, endChatJob, pauseChatQueue, setErrors, startNewJobs, store, upsertThreadMessage]);

  const { pathname } = useLocation();
  useEffect(() => {
    store.set(unseenRepliesAtom, ({ [pathname.slice(1)]: _seen, ...rest }) => rest);
  }, [pathname, store]);

  const openThreadId = useAtomValue(threadAtom)?.id;
  useEffect(() => setPythonChat(openThreadId), [openThreadId]);
  useEffect(preloadProviderCode, []);

  useEffect(
    () => () => {
      abortAllStreams();
      setPythonChat();
      resetChatQueue();
    },
    [resetChatQueue]
  );

  return questions.map(({ question, text }) => {
    const job = activeJobs.find(({ threadId }) => threadId === question.threadId);
    return (
      <QuestionToast
        key={`${question.threadId} ${text}`}
        question={question}
        text={text}
        chatName={job && getChatName(job)}
      />
    );
  });
};

export default ChatQueueProvider;
