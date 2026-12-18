import {
  Fragment,
  useState,
  useEffect,
  useCallback,
  useTransition,
  useRef,
  useDeferredValue,
  useMemo,
} from 'react';
import { flushSync } from 'react-dom';
import { NavLink, useNavigate, useParams } from 'react-router';
import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai';
import clsx from 'clsx';
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  Clock3Icon,
  GitBranchIcon,
  HatGlassesIcon,
  PencilIcon,
  SaveIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
} from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';

import type { Route } from '@/react-router/types/root';
import {
  IThreads,
  type IMessage,
  clearThreadChatErrorAtom,
  enqueuePersistence,
  incognitoThreadsAtom,
  refreshThreadsAtom,
  removeThreadMessagesAtom,
  replaceMessagesAtom,
  threadAtom,
  threadChatErrorsAtom,
  threadChatStateAtom,
  threadMessagesAtom,
  threadsRefreshAtom,
  waitForPersistence,
  workspaceReadyAtom,
} from '@/store';
import { searchThreads, type SearchSnippet } from '@/utils/thread-search';
import { getListedForkName, groupThreadsByRoot, type ThreadGroup } from '@/utils/thread-forks';
import { useThreadForks } from '@/hooks/useThreadForks';
import {
  dismissDemoThreads,
  getActiveWorkspaceAccount,
  getMessages,
  getThreads,
  setMessages,
  setThreads as setStoredThreads,
} from '@/utils/lforage';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';

import DeleteAlert from './DeleteAlert';

// Search is built but hidden for now. Without the box the query stays empty, so nothing else
// runs: no messages load and the list shows every chat. Set to true to bring it back.
const SHOW_SEARCH = false;

const noMessagesAtom = atom<Record<string, IMessage[]>>({});

const ThreadsList = () => {
  const [thread, setThread] = useAtom(threadAtom);
  const replaceMessages = useSetAtom(replaceMessagesAtom);
  const [storedThreads, setThreads] = useState<IThreads>([]);
  const [incognitoThreads, setIncognitoThreads] = useAtom(incognitoThreadsAtom);
  // This tab's incognito chats first, then the saved ones.
  const threads = useMemo(() => {
    const incognitoIds = new Set(incognitoThreads.map(({ id }) => id));
    return [...incognitoThreads, ...storedThreads.filter(({ id }) => !incognitoIds.has(id))];
  }, [incognitoThreads, storedThreads]);
  // Fork groups the reader opened or closed; otherwise a group is open while it holds the open chat.
  const [expandedRoots, setExpandedRoots] = useState<Record<string, boolean>>({});
  // Closed until opened, except while one of the examples is the open chat.
  const [examplesOpen, setExamplesOpen] = useState<boolean | null>(null);
  const refreshThreads = useSetAtom(refreshThreadsAtom);
  const { keepChat } = useThreadForks();
  // Until the first load finishes, an empty list means "not known yet", not "no chats".
  const [hasLoaded, setHasLoaded] = useState(false);
  const [threadToDelete, setThreadToDelete] = useState<string | null>(null);
  const [threadToRename, setThreadToRename] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [isPending, startTransition] = useTransition();
  const params = useParams<Route.ClientLoaderArgs['params']>();
  // A group opened by visiting one of its forks stays open, so the list doesn't shift on leaving.
  const openRootId = threads.find(({ id }) => id === params.threadId)?.metadata.fork?.rootId;
  useEffect(() => {
    if (!openRootId) return;
    setExpandedRoots((current) =>
      openRootId in current ? current : { ...current, [openRootId]: true }
    );
  }, [openRootId]);
  const threadsRefresh = useAtomValue(threadsRefreshAtom);
  const threadChatState = useAtomValue(threadChatStateAtom);
  const threadChatErrors = useAtomValue(threadChatErrorsAtom);
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
  const removeThreadMessages = useSetAtom(removeThreadMessagesAtom);
  const navigate = useNavigate();

  const { open, isMobile, setOpenMobile } = useSidebar();

  // Search across chat titles and messages, all stored in this browser.
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isSearching = deferredQuery.trim().length > 0;
  // Every chat's messages are already in memory, but they change on each streamed token, so
  // the list follows them only while a search needs them.
  const messagesByThread = useAtomValue(isSearching ? threadMessagesAtom : noMessagesAtom);

  const fetchThreads = useCallback(() => {
    const accountId = getActiveWorkspaceAccount();
    startTransition(async () => {
      // Read after the pending thread save, or the list could show the chat as it was. A failed
      // save is reported where it happens; the list still loads what is stored.
      await waitForPersistence().catch(() => undefined);
      const newThreads = await getThreads();
      if (getActiveWorkspaceAccount() === accountId) {
        setThreads(newThreads || []);
        setHasLoaded(true);
      }
    });
  }, []);

  const listedThreadId = thread?.id;
  const listedThreadName = thread?.metadata.name;
  const listedThreadTimestamp = thread?.metadata.timestamp;

  useEffect(() => {
    if (!workspaceReady) {
      setThreads([]);
      setHasLoaded(false);
      return;
    }

    fetchThreads();
    // Only what the list shows: a settings change in the open chat does not reload it.
  }, [
    fetchThreads,
    listedThreadId,
    listedThreadName,
    listedThreadTimestamp,
    threadsRefresh,
    workspaceReady,
  ]);

  const searchResults = useMemo(() => {
    if (!isSearching) return null;
    return searchThreads(
      threads.map(({ id, metadata }) => ({ id, name: metadata.name || '' })),
      messagesByThread,
      deferredQuery
    );
  }, [deferredQuery, isSearching, messagesByThread, threads]);
  // Search lists matches on their own; otherwise forks sit under the chat they came from, and the
  // example chats wait in their own group below the person's chats.
  const exampleThreads = searchResults ? [] : threads.filter(({ metadata }) => metadata.isDemo);
  const groups: ThreadGroup[] = searchResults
    ? searchResults.flatMap(({ id }) =>
        threads.filter((thread) => thread.id === id).map((thread) => ({ thread, forks: [] }))
      )
    : groupThreadsByRoot(threads.filter(({ metadata }) => !metadata.isDemo));
  const isExamplesOpen = examplesOpen ?? exampleThreads.some(({ id }) => id === params.threadId);
  const snippets = new Map<string, SearchSnippet | undefined>(
    searchResults?.map(({ id, snippet }) => [id, snippet])
  );

  useEffect(() => {
    // Refetch threads when sidebar opens
    if (open && workspaceReady) {
      fetchThreads();
    }
  }, [open, fetchThreads, workspaceReady]);

  useEffect(() => {
    if (!threadToRename) return;

    const frame = requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });

    return () => cancelAnimationFrame(frame);
  }, [threadToRename]);

  const deleteChats = useCallback(
    async (threadId: string, deleteAllDemo = false) => {
      if (threadChatState[threadId]) {
        toast.info('Stop or cancel this chat before deleting it.');
        return;
      }

      // An incognito chat was never stored, so it only leaves memory.
      if (incognitoThreads.some(({ id }) => id === threadId)) {
        if (params.threadId === threadId) {
          setThread(null);
          navigate('/', { replace: true });
          setOpenMobile(false);
        }
        // Messages first: once the record is gone, the message save no longer filters its id.
        removeThreadMessages(threadId);
        setIncognitoThreads((current) => current.filter(({ id }) => id !== threadId));
        clearThreadChatError(threadId);
        return;
      }

      const { remainingMessages, nextThreads } = await enqueuePersistence(async () => {
        const [messages, storedThreads] = await Promise.all([getMessages(), getThreads()]);
        const remainingMessages = { ...(messages || {}) };
        const targetThread = (storedThreads || []).find(({ id }) => id === threadId);
        const deletedIds = targetThread?.metadata.isDemo && deleteAllDemo
          ? (storedThreads || []).filter((thread) => thread.metadata.isDemo).map(({ id }) => id)
          : [threadId];
        deletedIds.forEach((id) => delete remainingMessages[id]);
        const deletedIdSet = new Set(deletedIds);
        const nextThreads = (storedThreads || []).filter(({ id }) => !deletedIdSet.has(id));

        await Promise.all([setMessages(remainingMessages), setStoredThreads(nextThreads)]);
        // Removing an example chat is a choice: an empty list must not bring them all back.
        if (targetThread?.metadata.isDemo) await dismissDemoThreads();

        return { remainingMessages, nextThreads };
      });

      removeThreadMessages(threadId);
      clearThreadChatError(threadId);

      if (params.threadId === threadId) {
        const nextThread = nextThreads[0];

        if (nextThread) {
          setThread(nextThread);
          replaceMessages(remainingMessages[nextThread.id] || []);
          navigate(`/${nextThread.id}`, { replace: true });
        } else {
          setThread(null);
          replaceMessages([]);
          navigate('/', { replace: true });
        }

        setOpenMobile(false);
      }

      refreshThreads();
    },
    [
      clearThreadChatError,
      incognitoThreads,
      navigate,
      isMobile,
      params.threadId,
      refreshThreads,
      removeThreadMessages,
      replaceMessages,
      setIncognitoThreads,
      setOpenMobile,
      setThread,
      threadChatState,
    ]
  );

  const renameThread = useCallback(async () => {
    if (!threadToRename) return;
    const threadId = threadToRename;
    const name = renameValue.trim();
    if (!name || name.length > 80) return;

    const rename = <T extends IThreads[number]>(item: T): T =>
      item.id === threadId
        ? { ...item, metadata: { ...item.metadata, name, nameSource: 'custom' as const } }
        : item;

    if (incognitoThreads.some(({ id }) => id === threadId)) {
      setIncognitoThreads((current) => current.map(rename));
      if (thread?.id === threadId) setThread(rename(thread));
      setThreadToRename(null);
      return;
    }

    await enqueuePersistence(async () => {
      const storedThreads = (await getThreads()) || [];
      await setStoredThreads(storedThreads.map(rename));
    });

    if (thread?.id === threadId) {
      setThread({
        ...thread,
        metadata: { ...thread.metadata, name, nameSource: 'custom' },
      });
    }
    setThreadToRename(null);
    refreshThreads();
  }, [
    incognitoThreads,
    refreshThreads,
    renameValue,
    setIncognitoThreads,
    setThread,
    thread,
    threadToRename,
  ]);

  const renderThread = (
    item: IThreads[number],
    {
      isFork = false,
      forkCount = 0,
      isExpanded = false,
      onToggle,
    }: { isFork?: boolean; forkCount?: number; isExpanded?: boolean; onToggle?: () => void } = {}
  ) => {
    const {
      id,
      metadata: { name, timestamp, isDemo, incognito },
    } = item;
    const isSelected = id === params.threadId;
    const snippet = snippets.get(id);
    const activity = threadChatState[id];
    const error = threadChatErrors[id];

    return (
      <ContextMenu key={id}>
        <ContextMenuTrigger asChild>
          <SidebarMenuItem
            className={clsx(
              'flex w-full cursor-default items-center rounded-none hover:bg-transparent',
              threadToRename === id ? 'px-2' : isFork ? 'pr-4 pl-8' : 'px-4'
            )}>
            {threadToRename === id ? (
              <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_1.75rem_1.75rem] items-center gap-1">
                <Input
                  ref={renameInputRef}
                  autoFocus
                  value={renameValue}
                  maxLength={80}
                  aria-label="Chat name"
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void renameThread();
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setThreadToRename(null);
                    }
                  }}
                  className="h-8 min-w-0 flex-1 bg-background px-2"
                />
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label="Save chat name"
                  onClick={() => void renameThread()}>
                  <CheckIcon className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label="Cancel rename"
                  onClick={() => setThreadToRename(null)}>
                  <XIcon className="size-4" />
                </Button>
              </div>
            ) : (
              <SidebarMenuButton
                asChild
                // A search snippet adds a second line, more than the menu's fixed row height.
                className={snippet ? 'h-auto' : undefined}>
                <NavLink
                  to={`/${id}`}
                  onClick={(ev) => {
                    if (isSelected) {
                      ev.preventDefault();
                      return;
                    }

                    clearThreadChatError(id);
                    if (isMobile) {
                      flushSync(() => setOpenMobile(false));
                    } else {
                      setOpenMobile(false);
                    }
                  }}
                  preventScrollReset
                  className={({ isActive, isPending, isTransitioning }) =>
                    [
                      'relative flex w-0 min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden rounded-lg p-2',
                      isPending ? 'bg-primary/20' : '',
                      isActive
                        ? 'bg-sidebar-accent font-medium text-sidebar-foreground shadow-[inset_0_0_0_1px_hsl(var(--sidebar-primary)/0.3)]'
                        : 'text-sidebar-foreground',
                      isTransitioning ? 'transitioning' : '',
                    ].join(' ')
                  }
                  viewTransition>
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-1.5 left-0 w-1 rounded-full bg-sidebar-primary"
                    />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex w-full min-w-0 items-center gap-2 overflow-hidden">
                    {activity?.state === 'streaming' && (
                      <span
                        aria-label="Generating response"
                        className="size-1.5 shrink-0 rounded-full bg-sidebar-primary motion-safe:animate-pulse"
                      />
                    )}
                    {activity?.state === 'queued' && (
                      <Clock3Icon
                        aria-label={`Queued, position ${activity.position}`}
                        className="size-3.5 shrink-0 text-sidebar-primary"
                      />
                    )}
                    {!activity && error && (
                      <AlertCircleIcon aria-label="Response failed" className="size-3.5 shrink-0 text-destructive" />
                    )}
                    {/* One mark per row: the mask says incognito, which also covers a fork's. */}
                    {incognito ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <HatGlassesIcon
                            role="img"
                            aria-label="Incognito, not saved"
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                        </TooltipTrigger>
                        <TooltipContent side="right">Incognito - not saved</TooltipContent>
                      </Tooltip>
                    ) : (
                      isFork && (
                        <GitBranchIcon
                          aria-label="Fork"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      )
                    )}
                    <p
                      className="min-w-0 flex-1 truncate text-left text-sm"
                      title={name || format(new Date(timestamp), 'hh:mm A - DD/MM/YY')}>
                      {name
                        ? isFork
                          ? getListedForkName(name)
                          : name
                        : format(new Date(timestamp), 'hh:mm A - DD/MM/YY')}
                    </p>
                    {/* Outside search, the Examples group already says so. */}
                    {isDemo && searchResults && (
                      <Badge
                        variant="secondary"
                        className="shrink-0 whitespace-nowrap px-1.5 py-0 text-[10px]">
                        Demo
                      </Badge>
                    )}
                  </span>
                  {snippet && (
                    <span className="truncate text-left text-xs font-normal text-muted-foreground">
                      {snippet.before}
                      <mark className="rounded-sm bg-primary/20 px-0.5 text-foreground">
                        {snippet.match}
                      </mark>
                      {snippet.after}
                    </span>
                  )}
                  </span>
                </NavLink>
              </SidebarMenuButton>
            )}
            {forkCount > 0 && threadToRename !== id && (
              <Button
                size="icon"
                variant="ghost"
                className="ml-0.5 size-7 shrink-0 text-muted-foreground pointer-coarse:size-9"
                aria-expanded={isExpanded}
                aria-label={`${isExpanded ? 'Hide' : 'Show'} ${forkCount} ${forkCount === 1 ? 'fork' : 'forks'} of ${name}`}
                title={`${forkCount} ${forkCount === 1 ? 'fork' : 'forks'}`}
                onClick={onToggle}>
                <ChevronRightIcon
                  className={clsx(
                    'size-4 transition-transform duration-150 motion-reduce:transition-none',
                    isExpanded && 'rotate-90'
                  )}
                />
              </Button>
            )}
          </SidebarMenuItem>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            className="gap-2"
            onSelect={() => {
              setRenameValue(name || '');
              setThreadToRename(id);
            }}>
            <PencilIcon className="size-3.5" />
            Rename
          </ContextMenuItem>
          {incognito && (
            <ContextMenuItem className="gap-2" onSelect={() => void keepChat(id)}>
              <SaveIcon className="size-3.5" />
              Save chat
            </ContextMenuItem>
          )}
          <ContextMenuItem
            className="gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
            onSelect={() => {
              setThreadToDelete(id);
            }}>
            <TrashIcon className="size-3.5" />
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  if (!isPending && !threads.length) {
    if (!hasLoaded) return null;
    return (
      <div className="h-full flex items-center justify-center">
        <p className="text-center py-2 text-muted-foreground">No chats yet</p>
      </div>
    );
  }

  return (
    <ScrollArea className="threads-scroll h-[calc(100svh-210px)] overflow-hidden">
      {SHOW_SEARCH && (
        <div className="sticky top-0 z-10 bg-sidebar px-4 pt-2 pb-1">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  setQuery('');
                }
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              className="h-8 bg-background pr-8 pl-8 text-sm"
            />
            {query && (
              <Button
                size="icon"
                variant="ghost"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute top-1/2 right-0.5 size-7 -translate-y-1/2 text-muted-foreground">
                <XIcon className="size-3.5" />
              </Button>
            )}
          </div>
          {/* Always present, so screen readers announce the count when it first appears. */}
          <p role="status" className="sr-only">
            {searchResults &&
              (searchResults.length === 1 ? '1 chat found' : `${searchResults.length} chats found`)}
          </p>
        </div>
      )}
      <SidebarGroup>
        {/* A first visit has only the examples, so "Chats" waits for the first chat. */}
        {(groups.length > 0 || searchResults || !hasLoaded) && (
          <SidebarGroupLabel>{searchResults ? 'Results' : 'Chats'}</SidebarGroupLabel>
        )}
        <SidebarGroupContent>
          <SidebarMenu>
            {/* Placeholders only until the first load; a reload keeps the current list. */}
            {isPending && !hasLoaded
              ? Array.from({ length: 5 }).map((_, i) => (
                <SidebarMenuItem key={i} className="flex w-full px-4">
                  <div className="w-full animate-pulse flex items-center gap-3 p-2 rounded-lg bg-muted">
                    <div className="flex-1">
                      <div className="h-3 w-full rounded-md bg-muted-foreground/10 dark:bg-muted-foreground/20"></div>
                    </div>
                  </div>
                </SidebarMenuItem>
              ))
              : groups.map(({ thread: item, forks }) => {
                const isExpanded = expandedRoots[item.id] ?? forks.some(({ id }) => id === params.threadId);
                return (
                  <Fragment key={item.id}>
                    {renderThread(item, {
                      forkCount: forks.length,
                      isExpanded,
                      onToggle: () =>
                        setExpandedRoots((current) => ({ ...current, [item.id]: !isExpanded })),
                    })}
                    {isExpanded && forks.map((fork) => renderThread(fork, { isFork: true }))}
                  </Fragment>
                );
              })}
          </SidebarMenu>
          {searchResults && !searchResults.length && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              No chats match &ldquo;{query.trim()}&rdquo;
            </p>
          )}
          <DeleteAlert
            open={threadToDelete !== null}
            isDemo={threads.some(({ id, metadata }) => id === threadToDelete && metadata.isDemo)}
            forkCount={
              threads.filter(
                ({ metadata: { fork } }) =>
                  fork && (fork.rootId === threadToDelete || fork.parentId === threadToDelete)
              ).length
            }
            onOpenChange={(open) => {
              if (!open) setThreadToDelete(null);
            }}
            onDelete={(deleteAllDemo) => {
              if (threadToDelete) void deleteChats(threadToDelete, deleteAllDemo);
              setThreadToDelete(null);
            }}
          />
        </SidebarGroupContent>
      </SidebarGroup>
      {exampleThreads.length > 0 && (
        <SidebarGroup>
          <SidebarGroupLabel asChild>
            <button
              type="button"
              aria-expanded={isExamplesOpen}
              onClick={() => setExamplesOpen(!isExamplesOpen)}
              className="w-full justify-between hover:bg-sidebar-accent hover:text-sidebar-foreground">
              Examples
              <ChevronRightIcon
                aria-hidden="true"
                className={clsx(
                  'transition-transform duration-150 motion-reduce:transition-none',
                  isExamplesOpen && 'rotate-90'
                )}
              />
            </button>
          </SidebarGroupLabel>
          {isExamplesOpen && (
            <SidebarGroupContent>
              <SidebarMenu>{exampleThreads.map((item) => renderThread(item))}</SidebarMenu>
            </SidebarGroupContent>
          )}
        </SidebarGroup>
      )}
    </ScrollArea>
  );
};

export default ThreadsList;
