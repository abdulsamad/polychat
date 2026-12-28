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
import { holdReplacedReplies, listReplyUsage } from '@/utils/reply-usage';
import { getThreadStats } from '@/utils/thread-stats';

const liveAtom = atom((get) => ({
  threadId: get(threadAtom)?.id,
  messages: get(settledMessagesAtom),
  isReplying:
    get(threadLoadingAtom) || Boolean(get(threadQueuedJobAtom) && !get(threadQueuePausedAtom)),
}));

const countedAtom = selectAtom(
  liveAtom,
  holdReplacedReplies<IMessage>,
  (a, b) => a.threadId === b.threadId && a.messages === b.messages
);

/** What the open chat used. It changes once at the end of each reply. */
export const chatUsageAtom = atom((get) => {
  const messages = [...get(countedAtom).messages];
  return {
    stats: getThreadStats(messages),
    replyCount: messages.filter(({ role }) => role === 'assistant').length,
    /** Those that something is known of. */
    replies: listReplyUsage(messages),
  };
});
