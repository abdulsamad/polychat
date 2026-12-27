import { useDeferredValue, useEffect, useMemo } from 'react';
import { atom, useAtomValue, useStore } from 'jotai';

import {
  areChatsLoadingAtom,
  loadOtherChatsAtom,
  threadMessagesAtom,
  type IMessage,
  type IThreads,
} from '@/store';
import { projectsAtom } from '@/store/projects';
import { findProject } from '@/utils/projects';
import { searchThreads, toSearchTerms } from '@/utils/thread-search';

const noMessagesAtom = atom<Record<string, IMessage[]>>({});

/** Searches chat titles and messages, all stored in this browser. Null results mean no search. */
export const useChatSearch = (threads: IThreads, query: string) => {
  const store = useStore();
  const projects = useAtomValue(projectsAtom);
  const deferredQuery = useDeferredValue(query);
  const searchTerms = useMemo(() => toSearchTerms(deferredQuery), [deferredQuery]);
  const isSearching = searchTerms.length > 0;
  // Every chat's messages are already in memory, but they change on each streamed token, so
  // the list follows them only while a search needs them.
  const messagesByThread = useAtomValue(isSearching ? threadMessagesAtom : noMessagesAtom);
  // Until then only their titles are searched.
  const areChatsLoading = useAtomValue(areChatsLoadingAtom);
  useEffect(() => {
    // The list may have chats another tab made since, which memory lacks.
    if (isSearching) {
      void store.set(
        loadOtherChatsAtom,
        threads.filter(({ metadata }) => !metadata.incognito).map(({ id }) => id)
      );
    }
  }, [isSearching, store, threads]);

  const searchResults = useMemo(() => {
    if (!isSearching || !threads.length) return null;
    return searchThreads(
      threads.map(({ id, metadata }) => ({
        id,
        name: metadata.name || '',
        project: findProject(projects, metadata)?.name,
        copiedUpTo: metadata.fork?.messageId,
      })),
      messagesByThread,
      deferredQuery
    );
  }, [deferredQuery, isSearching, messagesByThread, projects, threads]);

  return { deferredQuery, searchTerms, isSearching, areChatsLoading, searchResults };
};
