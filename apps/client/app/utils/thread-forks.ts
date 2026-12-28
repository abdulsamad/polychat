import type { enabledModelsType } from 'utils';

import { getDefaultThread, type IMessage, type IThread, type ThreadId } from '@/store';
import { getPromptName } from '@/utils/prompt-name';

type Thread = IThread<enabledModelsType>;

/** Forks of forks go this deep. Forking a chat at the limit makes a sibling of it instead. */
export const MAX_FORK_DEPTH = 3;

const NUMBERED_FORK_NAME = /^Fork (\d+) of /;

/**
 * The name a chat takes from the first prompt sent in it (`history` is what the prompt follows),
 * or null to keep its name. Only a chat still on its default name is named: once named this way
 * (`nameSource: 'prompt'`) or by hand, a later prompt never renames it. A fork's first prompt is
 * the one after its copied messages.
 */
export const getNameFromPrompt = (thread: Thread, history: IMessage[], prompt: string) => {
  const { fork, nameSource } = thread.metadata;
  if (nameSource !== 'default') return null;
  const isFirstPrompt = fork
    ? history.at(-1)?.id === fork.messageId
    : !history.some(({ role }) => role === 'user');
  if (!isFirstPrompt) return null;
  return getPromptName(prompt);
};

/**
 * A fork listed under its chat reads "Fork 3": the rest of "Fork 3 of Trip plan" repeats the row
 * above it. Any other name is kept whole.
 */
export const getListedForkName = (name: string) => {
  const match = NUMBERED_FORK_NAME.exec(name);
  return match ? `Fork ${match[1]}` : name;
};

export const isNumberedForkName = (name: string) => NUMBERED_FORK_NAME.test(name);

/** "Fork 3 of Trip plan": the number keeps forks of one chat apart, even when names truncate. */
export const getForkName = (rootName: string, family: readonly Thread[]) => {
  const numbers = family.map(({ metadata }) => {
    const match = NUMBERED_FORK_NAME.exec(metadata.fork ? metadata.name : '');
    return match ? Number(match[1]) : 0;
  });
  const forks = family.filter(({ metadata }) => metadata.fork).length;
  return `Fork ${Math.max(forks, ...numbers) + 1} of ${rootName}`;
};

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
 * Whether nothing has been sent in the chat yet: it is empty, or holds only what a fork copied.
 * Until then it can still go incognito, or back, without losing anything.
 */
export const isUntouchedChat = (thread: Thread, messages: IMessage[]) =>
  !thread.metadata.isDemo &&
  (messages.length === 0 ||
    (Boolean(thread.metadata.fork) && messages.at(-1)?.id === thread.metadata.fork?.messageId));

/**
 * A new chat holding `source`'s messages up to and including the reply `messageId`, or null when
 * that reply can't be forked. Copies keep their message ids, which is how a reply finds the other
 * chats forked at it. A fork of an incognito chat is always incognito.
 */
export const createFork = (
  source: Thread,
  sourceMessages: readonly IMessage[],
  messageId: string,
  { incognito = false, name }: { incognito?: boolean; name?: string } = {}
): { thread: Thread; messages: IMessage[] } | null => {
  const index = sourceMessages.findIndex(({ id }) => id === messageId);
  if (source.metadata.isDemo || !canForkMessage(sourceMessages[index])) return null;

  const sourceDepth = source.metadata.fork?.depth ?? 0;
  const atLimit = sourceDepth >= MAX_FORK_DEPTH && Boolean(source.metadata.fork);
  const base = getDefaultThread();
  const settings = structuredClone(source.settings);
  delete settings.modelConfig.searchAllowedIn;
  const thread: Thread = {
    ...base,
    settings,
    metadata: {
      ...base.metadata,
      name: name ?? `Fork of ${source.metadata.name}`,
      fork: {
        rootId: source.metadata.fork?.rootId ?? source.id,
        parentId: atLimit && source.metadata.fork ? source.metadata.fork.parentId : source.id,
        sourceId: source.id,
        messageId,
        depth: atLimit ? MAX_FORK_DEPTH : sourceDepth + 1,
      },
      ...(source.metadata.projectId && { projectId: source.metadata.projectId }),
      ...(incognito || source.metadata.incognito ? { incognito: true } : {}),
    },
  };

  const messages = sourceMessages.slice(0, index + 1).map((message) => {
    // Live-stream fields describe a request in the source chat, not history.
    const {
      webActivity: _activity,
      pendingImages: _pending,
      editedPictures: _edited,
      projectActivity: _projectActivity,
      ...copy
    } = structuredClone(message);
    return copy as IMessage;
  });

  return { thread, messages };
};

/** The ids of a chat, the chat it was first forked from, and all forks of that one. */
export const getFamilyIds = (threads: readonly Thread[], threadId: ThreadId) => {
  const rootId = threads.find(({ id }) => id === threadId)?.metadata.fork?.rootId ?? threadId;
  const family = threads.filter(
    ({ id, metadata }) => id === rootId || metadata.fork?.rootId === rootId
  );
  return new Set<ThreadId>([threadId, ...family.map(({ id }) => id)]);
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
 * The chats `thread` came from, root first, ending with the chat it was copied from (which differs
 * from its parent when the depth cap made it a sibling). A null entry stands for ancestors that are
 * gone, after the root when the root is still there.
 */
export const getForkLineage = (
  thread: Thread,
  family: readonly Thread[]
): Array<ForkLink | null> => {
  const byId = new Map<string, Thread>(family.map((item) => [item.id, item]));
  const lineage: Array<ForkLink | null> = [];
  let nextId = thread.metadata.fork?.sourceId;

  // The source plus at most MAX_FORK_DEPTH ancestors; the bound also stops a malformed cycle.
  for (let step = 0; nextId && step <= MAX_FORK_DEPTH; step += 1) {
    const parent = byId.get(nextId);
    if (!parent) {
      // A middle chat was deleted: show the gap, still led by the root when it is there.
      const root = byId.get(thread.metadata.fork?.rootId ?? '');
      lineage.unshift(
        ...(root && root.id !== nextId ? [{ id: root.id, name: root.metadata.name }] : []),
        null
      );
      break;
    }
    lineage.unshift({ id: parent.id, name: parent.metadata.name });
    nextId = parent.metadata.fork?.parentId;
  }

  return lineage;
};

/**
 * Message id to the other chats in `thread`'s family that branch at that reply: every fork made
 * there (copies keep ids, so the history up to it is the same), and for a fork, the chat it was
 * copied from at the reply it was forked at. Keys this chat doesn't contain are never looked up.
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
  const source = own && family.find(({ id }) => id === own.sourceId);
  if (own && source) add(own.messageId, source);

  family.forEach((item) => {
    const fork = item.metadata.fork;
    if (fork && item.id !== thread.id && item.id !== source?.id) add(fork.messageId, item);
  });

  return links;
};
