import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { atom, useAtomValue, useStore } from 'jotai';
import { toast } from 'sonner';

import {
  enqueuePersistence,
  incognitoThreadsAtom,
  isKeptChat,
  refreshThreadsAtom,
  threadAtom,
  previousRepliesAtom,
  threadMessagesAtom,
  threadsRefreshAtom,
  waitForPersistence,
  withOwnModel,
  workspaceReadyAtom,
  type IThreads,
} from '@/store';
import { getActiveWorkspaceAccount, getThreads, updateThreads } from '@/utils/storage';
import {
  createFork,
  getFamilyIds,
  getForkLineage,
  getForkLinksByMessage,
  getForkName,
  isUntouchedChat,
} from '@/utils/thread-forks';

/**
 * Whether the open chat can still switch incognito or back: nothing sent in it yet. A boolean, so
 * subscribers re-render only when it flips, not on every streamed token.
 */
export const canToggleIncognitoAtom = atom((get) => {
  const thread = get(threadAtom);
  if (!thread || !isUntouchedChat(thread, get(threadMessagesAtom)[thread.id] ?? [])) return false;
  // Back on its copied reply, the fork still holds the one asked for since.
  if (get(previousRepliesAtom)[thread.id]) return false;
  // A fork of an incognito chat holds that chat's messages, so only "Save chat" may save it.
  const sourceId = thread.metadata.fork?.sourceId;
  return !(sourceId && get(incognitoThreadsAtom).some(({ id }) => id === sourceId));
});

/** The saved chats, or null until they are read, which can fail. */
export const useStoredThreads = (reloadKey?: unknown) => {
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const threadsRefresh = useAtomValue(threadsRefreshAtom);
  const [threads, setThreads] = useState<IThreads | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!workspaceReady) {
      setThreads(null);
      return;
    }
    let cancelled = false;
    const accountId = getActiveWorkspaceAccount();
    // Read after pending saves, or a chat just created could be missing.
    void waitForPersistence()
      .catch(() => undefined)
      .then(getThreads)
      .then((stored) => {
        if (cancelled || getActiveWorkspaceAccount() !== accountId) return;
        setThreads(stored);
        setHasFailed(false);
      })
      .catch((error) => {
        console.error('Failed to read the chats', error);
        if (!cancelled) setHasFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, threadsRefresh, reloadKey, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { threads, hasFailed, retry };
};

/** Saved chats plus this tab's incognito chats, newest incognito first. */
export const useAllThreads = (reloadKey?: unknown) => {
  const incognitoThreads = useAtomValue(incognitoThreadsAtom);
  const { threads: storedThreads } = useStoredThreads(reloadKey);

  return useMemo(() => {
    const incognitoIds = new Set(incognitoThreads.map(({ id }) => id));
    return [
      ...incognitoThreads,
      ...(storedThreads ?? []).filter(({ id }) => !incognitoIds.has(id)),
    ];
  }, [incognitoThreads, storedThreads]);
};

/** The open chat's fork family: where it came from, and the other chats that branch at its replies. */
export const useThreadFamily = () => {
  const thread = useAtomValue(threadAtom);
  const threads = useAllThreads(thread?.id);

  return useMemo(() => {
    if (!thread) return { lineage: [], linksByMessage: new Map() };
    // The open chat's own record is the freshest; the list may lag a rename.
    const familyIds = getFamilyIds([thread, ...threads], thread.id);
    const family = threads
      .filter(({ id }) => familyIds.has(id))
      .map((item) => (item.id === thread.id ? thread : item));
    return {
      lineage: getForkLineage(thread, family),
      linksByMessage: getForkLinksByMessage(thread, family),
    };
  }, [thread, threads]);
};

/** Forking replies, switching a new chat incognito, and keeping an incognito chat. */
export const useThreadForks = () => {
  const store = useStore();
  const navigate = useNavigate();

  const openThread = useCallback(
    (thread: IThreads[number], messages: Parameters<typeof createFork>[1]) => {
      // An incognito record goes in first, so the message save already leaves it out.
      if (thread.metadata.incognito && messages.length) {
        store.set(incognitoThreadsAtom, (threads) => [thread, ...threads]);
      }
      store.set(threadMessagesAtom, (current) => ({ ...current, [thread.id]: [...messages] }));
      store.set(threadAtom, thread);
      navigate(`/${thread.id}`);
    },
    [navigate, store]
  );

  /**
   * Copies the open chat up to the reply into a new chat and opens it. False if it can't, or if
   * the account or open chat changed while it waited on storage.
   */
  const forkThread = useCallback(
    async (messageId: string, options: { incognito?: boolean } = {}) => {
      const source = store.get(threadAtom);
      if (!source) return false;
      const accountId = getActiveWorkspaceAccount();
      const isStale = () =>
        getActiveWorkspaceAccount() !== accountId || store.get(threadAtom)?.id !== source.id;

      try {
        // Number the fork within its family, counting this tab's incognito forks too.
        const rootId = source.metadata.fork?.rootId ?? source.id;
        await waitForPersistence().catch(() => undefined);
        const threads = [...store.get(incognitoThreadsAtom), ...(await getThreads())];
        if (isStale()) return false;
        const family = threads.filter(({ metadata }) => metadata.fork?.rootId === rootId);
        const root =
          threads.find(({ id }) => id === rootId) ?? (rootId === source.id ? source : null);

        const fork = createFork(withOwnModel(source), store.get(threadMessagesAtom)[source.id] || [], messageId, {
          ...options,
          name: getForkName(root?.metadata.name ?? 'an earlier chat', family),
        });
        if (!fork) {
          toast.info("This reply can't be forked right now.");
          return false;
        }

        // The route loads a saved chat from storage, so it must be there before navigating. The
        // write goes to the active account, so it is skipped if that changed in the meantime.
        if (!fork.thread.metadata.incognito) {
          const saved = await enqueuePersistence(async () => {
            if (getActiveWorkspaceAccount() !== accountId) return false;
            await updateThreads((stored) => [fork.thread, ...stored]);
            return true;
          });
          if (!saved || isStale()) return false;
        }
        openThread(fork.thread, fork.messages);
      } catch (error) {
        console.error('Failed to fork the chat', error);
        toast.error("Couldn't fork this chat");
        return false;
      }

      // Forking is one tap, so the way back is right there.
      toast(
        options.incognito || source.metadata.incognito
          ? 'Forked into an incognito chat'
          : 'Forked into a new chat',
        {
          action: { label: 'Back', onClick: () => navigate(`/${source.id}`) },
        }
      );
      return true;
    },
    [navigate, openThread, store]
  );

  /** Saves an incognito chat to this device, with its messages (Save chat). */
  const keepChat = useCallback(
    async (threadId: string) => {
      const open = store.get(threadAtom);
      if (open?.id === threadId) {
        // The thread save moves it from memory to storage; the message save then includes it.
        const { incognito: _incognito, ...metadata } = open.metadata;
        store.set(threadAtom, { ...open, metadata });
      } else {
        const record = store.get(incognitoThreadsAtom).find(({ id }) => id === threadId);
        if (!record) return;
        const { incognito: _incognito, ...metadata } = record.metadata;
        try {
          await enqueuePersistence(() =>
            updateThreads((threads) => [{ ...record, metadata }, ...threads])
          );
        } catch (error) {
          console.error('Failed to save the chat', error);
          toast.error("Couldn't save this chat");
          return;
        }
        store.set(incognitoThreadsAtom, (threads) => threads.filter(({ id }) => id !== threadId));
      }
      store.set(refreshThreadsAtom);
      toast.success('Chat saved to this device');
    },
    [store]
  );

  /**
   * Turns the open chat incognito, or back, while nothing has been sent in it: an empty chat, or
   * a fork holding only its copied messages (the chat it came from still has them). Turning it on
   * removes its saved record, and the message save drops its copies; turning it off lets the
   * thread save write it again, once it has messages.
   */
  const setIncognito = useCallback(
    async (incognito: boolean) => {
      const open = store.get(threadAtom);
      if (!open || Boolean(open.metadata.incognito) === incognito) return;
      if (!store.get(canToggleIncognitoAtom)) return;

      const { incognito: _incognito, ...metadata } = open.metadata;
      if (!incognito) {
        store.set(threadAtom, { ...open, metadata });
        store.set(refreshThreadsAtom);
        return;
      }

      // The flag goes on first, so the thread save keeps it in memory from now on.
      store.set(threadAtom, { ...open, metadata: { ...metadata, incognito: true } });
      const accountId = getActiveWorkspaceAccount();
      try {
        await enqueuePersistence(async () => {
          if (getActiveWorkspaceAccount() !== accountId) return;
          await updateThreads((threads) =>
            // Turned off again while this waited its turn, the chat stays.
            isKeptChat(open.id) ? threads : threads.filter(({ id }) => id !== open.id)
          );
        });
      } catch (error) {
        console.error('Failed to remove the chat from storage', error);
      }
      store.set(refreshThreadsAtom);
    },
    [store]
  );

  return { forkThread, keepChat, setIncognito };
};
