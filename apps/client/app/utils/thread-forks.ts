import type { enabledModelsType } from 'utils';

import { getDefaultThread, type IMessage, type IThread, type ThreadId } from '@/store';

type Thread = IThread<enabledModelsType>;

/** Forks of forks go this deep. Forking a chat at the limit makes a sibling of it instead. */
export const MAX_FORK_DEPTH = 3;

const FORK_NAME_PREFIX = 'Fork of ';

/** A reply can be forked once it has finished: the fork copies it and everything before it. */
export const canForkMessage = (message: IMessage | undefined) =>
  Boolean(
    message &&
      message.role === 'assistant' &&
      message.type === 'text' &&
      message.content.trim() &&
      message.metadata.requestState !== 'queued' &&
      message.metadata.requestState !== 'streaming'
  );

/**
 * A new chat holding `source`'s messages up to and including the reply `messageId`, or null when
 * that reply can't be forked. Copies keep their message ids, which is how a reply finds the other
 * chats forked at it. A fork of an incognito chat is always incognito.
 */
export const createFork = (
  source: Thread,
  sourceMessages: readonly IMessage[],
  messageId: string,
  { incognito = false }: { incognito?: boolean } = {}
): { thread: Thread; messages: IMessage[] } | null => {
  const index = sourceMessages.findIndex(({ id }) => id === messageId);
  if (source.metadata.isDemo || !canForkMessage(sourceMessages[index])) return null;

  const sourceDepth = source.metadata.fork?.depth ?? 0;
  const atLimit = sourceDepth >= MAX_FORK_DEPTH && Boolean(source.metadata.fork);
  const base = getDefaultThread();
  const thread: Thread = {
    ...base,
    settings: structuredClone(source.settings),
    metadata: {
      ...base.metadata,
      name: `${FORK_NAME_PREFIX}${source.metadata.name.replace(/^(Fork of )+/, '')}`,
      fork: {
        rootId: source.metadata.fork?.rootId ?? source.id,
        parentId: atLimit && source.metadata.fork ? source.metadata.fork.parentId : source.id,
        messageId,
        depth: atLimit ? MAX_FORK_DEPTH : sourceDepth + 1,
      },
      ...(incognito || source.metadata.incognito ? { incognito: true } : {}),
    },
  };

  const messages = sourceMessages.slice(0, index + 1).map((message) => {
    // Live-stream fields describe a request in the source chat, not history.
    const { webActivity: _activity, pendingImages: _pending, ...copy } = structuredClone(message);
    return copy as IMessage;
  });

  return { thread, messages };
};

/** One sidebar row and the forks grouped under it, newest first. */
export interface ThreadGroup {
  thread: Thread;
  forks: Thread[];
}

/**
 * Groups forks under their root, keeping the order of `threads` for the roots. A fork whose root
 * is gone (deleted, or an incognito chat that ended) lists on its own.
 */
export const groupThreadsByRoot = (threads: readonly Thread[]): ThreadGroup[] => {
  const ids = new Set<string>(threads.map(({ id }) => id));
  const forksByRoot = new Map<ThreadId, Thread[]>();
  const groups: ThreadGroup[] = [];

  threads.forEach((thread) => {
    const rootId = thread.metadata.fork?.rootId;
    if (rootId && ids.has(rootId)) {
      forksByRoot.set(rootId, [...(forksByRoot.get(rootId) || []), thread]);
    } else {
      groups.push({ thread, forks: [] });
    }
  });

  return groups.map((group) => ({
    ...group,
    forks: (forksByRoot.get(group.thread.id) || []).sort(
      (a, b) => b.metadata.timestamp - a.metadata.timestamp
    ),
  }));
};

export interface ForkLink {
  id: ThreadId;
  name: string;
}

/**
 * The chats `thread` came from, root first. A null entry stands for an ancestor that is gone; the
 * walk stops there.
 */
export const getForkLineage = (
  thread: Thread,
  family: readonly Thread[]
): Array<ForkLink | null> => {
  const byId = new Map<string, Thread>(family.map((item) => [item.id, item]));
  const lineage: Array<ForkLink | null> = [];
  let parentId = thread.metadata.fork?.parentId;

  // Bounded by the depth cap; the extra steps guard against a malformed cycle.
  for (let step = 0; parentId && step <= MAX_FORK_DEPTH; step += 1) {
    const parent = byId.get(parentId);
    if (!parent) {
      lineage.unshift(null);
      break;
    }
    lineage.unshift({ id: parent.id, name: parent.metadata.name });
    parentId = parent.metadata.fork?.parentId;
  }

  return lineage;
};

/**
 * Message id to the other chats in `thread`'s family that branch at that reply: every fork made
 * there (copies keep ids, so the history up to it is the same), and for a fork, its parent at the
 * reply it was forked at. Keys this chat doesn't contain are simply never looked up.
 */
export const getForkLinksByMessage = (
  thread: Thread,
  family: readonly Thread[]
): Map<string, ForkLink[]> => {
  const links = new Map<string, ForkLink[]>();
  const add = (messageId: string, item: Thread) =>
    links.set(messageId, [
      ...(links.get(messageId) || []),
      { id: item.id, name: item.metadata.name },
    ]);

  const own = thread.metadata.fork;
  const parent = own && family.find(({ id }) => id === own.parentId);
  if (own && parent) add(own.messageId, parent);

  family.forEach((item) => {
    const fork = item.metadata.fork;
    if (fork && item.id !== thread.id && item.id !== parent?.id) add(fork.messageId, item);
  });

  return links;
};
