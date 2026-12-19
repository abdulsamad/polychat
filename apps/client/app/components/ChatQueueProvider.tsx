import { useEffect, useRef } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';

import {
  activeChatJobAtom,
  dequeueNextChatJobAtom,
  pauseChatQueueAtom,
  pausedChatQueuesAtom,
  queuedChatJobsAtom,
  queuedPromptsSessionEffect,
  resetChatQueueAtom,
  threadChatErrorsAtom,
  upsertThreadMessageAtom,
  type ChatJob,
} from '@/store';
import {
  abortAllStreams,
  clearActiveStream,
  isDiscardedStream,
  registerActiveStream,
} from '@/utils/chat-stream-registry';
import useHandleChatResponse from '@/hooks/useHandleChatResponse';

const ChatQueueProvider = () => {
  const [activeJob, setActiveJob] = useAtom(activeChatJobAtom);
  const queuedJobs = useAtomValue(queuedChatJobsAtom);
  const pausedQueues = useAtomValue(pausedChatQueuesAtom);
  // The queue runs on every page, so it is kept from every page.
  useAtomValue(queuedPromptsSessionEffect);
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

  // Paused chats are skipped, so resuming one has to look again.
  useEffect(() => {
    if (activeJob || !queuedJobs.length) return;
    dequeueNextChatJob();
  }, [activeJob, dequeueNextChatJob, queuedJobs.length, pausedQueues]);

  useEffect(() => {
    if (!activeJob) return;

    const job = activeJob as ChatJob;
    const controller = new AbortController();
    registerActiveStream(job.threadId, controller);

    upsertThreadMessage({
      threadId: job.threadId,
      message: {
        id: job.userMessageId,
        role: 'user',
        content: job.prompt,
        imageAttachments: job.imageAttachments.length ? job.imageAttachments : undefined,
        type: 'text',
        metadata: {
          model: job.thread.settings.model,
          profile: null,
          timestamp: job.createdAt,
          requestId: job.id,
          requestState: 'streaming',
        },
      },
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

        if (result.status === 'failed') {
          setErrors((current) => ({ ...current, [job.threadId]: result.error }));
          upsertThreadMessage({
            threadId: job.threadId,
            message: {
              id: job.userMessageId,
              role: 'user',
              content: job.prompt,
              imageAttachments: job.imageAttachments.length ? job.imageAttachments : undefined,
              type: 'text',
              metadata: {
                model: job.thread.settings.model,
                profile: null,
                timestamp: job.createdAt,
                requestId: job.id,
                requestState: 'failed',
              },
            },
          });
          return;
        }

        upsertThreadMessage({
          threadId: job.threadId,
          message: {
            id: job.userMessageId,
            role: 'user',
            content: job.prompt,
            imageAttachments: job.imageAttachments.length ? job.imageAttachments : undefined,
            type: 'text',
            metadata: {
              model: job.thread.settings.model,
              profile: null,
              timestamp: job.createdAt,
              requestId: job.id,
            },
          },
        });
      })
      .finally(() => {
        clearActiveStream(controller);
        setActiveJob((current) => (current?.id === job.id ? null : current));
      });
  }, [activeJob, pauseChatQueue, setActiveJob, setErrors, upsertThreadMessage]);

  useEffect(
    () => () => {
      abortAllStreams();
      resetChatQueue();
    },
    [resetChatQueue]
  );

  return null;
};

export default ChatQueueProvider;
