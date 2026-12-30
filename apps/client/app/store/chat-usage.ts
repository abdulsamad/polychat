import { atom } from 'jotai';
import { selectAtom } from 'jotai/utils';

import {
  settledMessagesAtom,
  threadAtom,
  threadLoadingAtom,
  threadQueuedJobAtom,
  threadQueuePausedAtom,
  type IMessage,
} from '@/store';
import type { LiveFigures } from '@/utils/live-usage';
import { getModelUsage } from '@/utils/model-usage';
import { holdReplacedReplies, listReplyUsage } from '@/utils/reply-usage';
import { getThreadStats } from '@/utils/thread-stats';

/** Without a video that is still being made, which is in the chat from its start. */
export const endedMessagesAtom = selectAtom(
  settledMessagesAtom,
  (messages) =>
    messages.filter(
      (message) => message.type !== 'video_url' || message.video_url.status !== 'generating'
    ),
  (a, b) => a.length === b.length && a.every((message, at) => message === b[at])
);

const liveAtom = atom((get) => ({
  threadId: get(threadAtom)?.id,
  messages: get(endedMessagesAtom),
  isReplying:
    get(threadLoadingAtom) || Boolean(get(threadQueuedJobAtom) && !get(threadQueuePausedAtom)),
}));

const countedAtom = selectAtom(
  liveAtom,
  holdReplacedReplies<IMessage>,
  (a, b) => a.threadId === b.threadId && a.messages === b.messages
);

const getChatUsage = (counted: readonly IMessage[]) => {
  const messages = [...counted];
  return {
    stats: getThreadStats(messages),
    models: getModelUsage(messages),
    replyCount: messages.filter(({ role }) => role === 'assistant').length,
    /** Those that something is known of. */
    replies: listReplyUsage(messages),
  };
};

/** What the open chat used. It changes once at the end of each reply. */
export const chatUsageAtom = atom((get) => getChatUsage(get(countedAtom).messages));

/** The same, without a reply that is being written again. */
export const settledUsageAtom = atom((get) => getChatUsage(get(endedMessagesAtom)));

export interface LiveReply {
  id: IMessage['id'];
  read: () => LiveFigures;
}

/** The reply being written in each chat, by the chat's id. */
export const liveRepliesAtom = atom<Record<string, LiveReply | undefined>>({});

/** The open chat's, until it is among the finished ones. Only an open usage card reads it. */
export const liveReplyAtom = atom((get) => {
  const reply = get(liveRepliesAtom)[get(threadAtom)?.id ?? ''];
  return get(endedMessagesAtom).some(({ id }) => id === reply?.id) ? undefined : reply;
});
