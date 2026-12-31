import {
  Fragment,
  type ReactNode,
  useState,
  useEffect,
  useCallback,
  useTransition,
  useRef,
  useLayoutEffect,
  useMemo,
} from 'react';
import { flushSync } from 'react-dom';
import { NavLink, useMatches, useNavigate, useParams } from 'react-router';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import clsx from 'clsx';
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  Clock3Icon,
  DownloadIcon,
  EllipsisIcon,
  FolderIcon,
  FolderInputIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GitBranchIcon,
  AppWindowIcon,
  HatGlassesIcon,
  PauseIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  ShareIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';

import type { Route } from '@/react-router/types/root';
import {
  IThreads,
  type IMessage,
  chatSearchAtom,
  chatsBusyElsewhereAtom,
  clearThreadChatErrorAtom,
  hasMessagesAtom,
  incognitoThreadsAtom,
  loadChatAtom,
  NO_CHAT_SEARCH,
  refreshThreadsAtom,
  removeThreadMessagesAtom,
  replaceMessagesAtom,
  threadAtom,
  threadChatErrorsAtom,
  unseenRepliesAtom,
  threadChatStateAtom,
  threadsRefreshAtom,
  waitForPersistence,
  noteStoredChat,
  withOwnModel,
  readRecords,
  saveChatMetadata,
  withUnsavedChats,
  workspaceErrorAtom,
  workspaceReadyAtom,
} from '@/store';
import { deleteStoredChatsAtom } from '@/store/delete-chats';
import { movedChatAtom, projectFormAtom, projectsAtom } from '@/store/projects';
import { noteRemovedChats } from '@/utils/tab-chats';
import { splitByTerms, type ThreadSearchResult } from '@/utils/thread-search';
import {
  exportThreadJson,
  exportThreadMarkdown,
  formatThreadForSharing,
  getJsonExportNote,
  getJsonExportProblem,
  hasMediaToSave,
} from '@/utils/thread-export';
import { cn, isTouchDevice } from '@/utils';
import { getMessageLink } from '@/utils/message-link';
import { groupByDate } from '@/utils/chat-dates';
import { getDeviceStorage, type StoredKeyName } from '@/utils/storage-keys';
import {
  getForksOf,
  getForksToExport,
  getListedForkName,
  groupThreadsByRoot,
  isNumberedForkName,
  type ThreadGroup,
} from '@/utils/thread-forks';
import { useConnectionProblem } from '@/hooks/useConnectionProblem';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { useChatSearch } from '@/hooks/useChatSearch';
import { useProjects } from '@/hooks/useProjects';
import { useAuth } from '@/hooks/useAccount';
import { useThreadForks } from '@/hooks/useThreadForks';
import { useToday } from '@/hooks/useToday';
import { getActiveWorkspaceAccount } from '@/utils/storage';
import { findProject, sortProjectChats, type Project } from '@/utils/projects';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
import ExportItem from '@/components/ExportItem';
import { flatTitle } from '@/components/SettingsCard';
import DeleteProject from '@/components/Projects/DeleteProject';

import ExportJsonDialog, { type JsonExport } from './ExportJsonDialog';
import ExportMarkdownDialog, { type MarkdownExport } from './ExportMarkdownDialog';
import ExportPageDialog, { describeForksLeftOut, type PageExport } from './ExportPageDialog';
import { focusMovedChat, getMoreButton } from './chat-row';
import { ChatListSkeleton } from './rows';
import SearchResultsMotion, { getListViewport } from './SearchResultsMotion';

// A chat's or project's actions open from a right click or long press on its row, and from its More button.
const contextMenuParts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubContent: ContextMenuSubContent,
  SubTrigger: ContextMenuSubTrigger,
};
const dropdownMenuParts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubContent: DropdownMenuSubContent,
  SubTrigger: DropdownMenuSubTrigger,
};
type MenuParts = typeof contextMenuParts | typeof dropdownMenuParts;

const MoreMenu = ({ name, children }: { name: string; children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          data-more-button=""
          aria-label={`More options for ${name}`}
          title="More options"
          // The menu opens as soon as it is pressed, which on touch is how a scroll starts. There
          // it waits for the tap instead.
          onPointerDown={(event) => {
            if (event.pointerType !== 'mouse') event.preventDefault();
          }}
          onClick={(event) => {
            const { pointerType } = event.nativeEvent as PointerEvent;
            if (pointerType === 'touch' || pointerType === 'pen') setIsOpen(true);
          }}
          className="absolute top-1/2 right-1 size-7 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/chat:opacity-100 group-has-[:focus-visible]/chat:opacity-100 data-[state=open]:opacity-100 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:opacity-100">
          <EllipsisIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      {/* Starts at the button, which leaves room beside it for Export's submenu on a phone. React
          passes presses here up to the row, whose own menu would open too: it skips a press that
          is already handled. Stopping the press instead would hide it from the menu's own check
          for presses outside. */}
      <DropdownMenuContent
        align="start"
        onPointerDown={(event) => event.preventDefault()}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const Match = ({ children }: { children: ReactNode }) => (
  <mark className="rounded-sm bg-primary/25 text-foreground dark:bg-primary/45">{children}</mark>
);

interface FoldedState {
  isReplying: boolean;
  result?: 'ready' | 'failed';
}

/** On the row that chats are folded under: that one is replying, and how a reply ended. */
const FoldedMarks = ({ isReplying, result, place }: FoldedState & { place: string }) => (
  <>
    {isReplying && (
      <span
        role="img"
        aria-label={`Generating response in ${place}`}
        className="size-1.5 shrink-0 rounded-full bg-sidebar-primary motion-safe:animate-pulse"
      />
    )}
    {result === 'failed' && (
      <AlertCircleIcon
        role="img"
        aria-label={`Response failed in ${place}`}
        className="size-3.5 shrink-0 text-destructive"
      />
    )}
    {result === 'ready' && (
      <CircleCheckIcon
        role="img"
        aria-label={`New reply in ${place}`}
        className="size-3.5 shrink-0 text-sidebar-primary"
      />
    )}
  </>
);

/** A search can't find what is in them yet. */
const STILL_LOADING = 'Still loading older chats';

const SUBMENU_WIDTH = 'max-w-[min(16rem,var(--radix-popper-available-width))]';
/** A long list of projects scrolls, and their names are cut to the room beside the menu. */
const PROJECT_MENU = `max-h-[60dvh] overflow-y-auto ${SUBMENU_WIDTH}`;
/**
 * A phone has too little room beside the menu, so there it covers part of it. Never with a mouse: it
 * would open under the pointer, which closes it again.
 */
const TOUCH_SUBMENU_OFFSET = -96;

/** A row of the list that isn't a chat. */
const PLAIN_ROW = 'w-0 min-w-0 flex-1 rounded-xl text-sidebar-foreground pointer-coarse:h-11';

/** Room for the More button while it shows, and always on touch. Marks the row its menu is open for. */
const MORE_BUTTON_ROOM = clsx(
  'group-hover/chat:pr-9 group-has-[:focus-visible]/chat:pr-9 group-has-[button[data-state=open]]/chat:pr-9',
  'pointer-coarse:pr-11 pointer-coarse:group-has-[:focus-visible]/chat:pr-11 pointer-coarse:group-has-[button[data-state=open]]/chat:pr-11',
  'group-has-[button[data-state=open]]/chat:bg-sidebar-accent group-has-[button[data-state=open]]/chat:shadow-[inset_0_0_0_1px_hsl(var(--sidebar-ring)/0.4)]'
);

const GROUP_LABEL = cn(flatTitle, 'pointer-coarse:h-9');
/** The heading of a group that folds. */
const GROUP_TOGGLE = cn(
  flatTitle,
  'w-full justify-between hover:bg-sidebar-accent hover:text-sidebar-foreground pointer-coarse:h-11'
);

/** How many projects show before "Show all", so they don't push the chats off the screen. */
const PROJECTS_SHOWN = 5;
const PROJECTS_SHOWN_ON_PHONES = 3;

const PROJECTS_FOLDED_KEY = 'projects-folded' satisfies StoredKeyName;
const readProjectsFolded = () => {
  try {
    return getDeviceStorage().getItem(PROJECTS_FOLDED_KEY) === '1';
  } catch {
    return false;
  }
};

const showExportNote = (note: ReturnType<typeof getJsonExportNote>) => {
  if (!note) return;
  const { title, description, isWarning } = note;
  (isWarning ? toast.warning : toast.info)(title, { description, duration: 10_000 });
};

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
  const projects = useAtomValue(projectsAtom);
  const setProjectForm = useSetAtom(projectFormAtom);
  const { startChat, moveChat } = useProjects();
  const { keepChat } = useThreadForks();
  const { isLoaded, isSignedIn } = useAuth();
  const isSignedOut = isLoaded && !isSignedIn;
  // Until the first load finishes, an empty list means "not known yet", not "no chats".
  const [hasLoaded, setHasLoaded] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const hasNoAccount = Boolean(useAtomValue(workspaceErrorAtom));
  // Page not found opens no account, so nothing would ever come.
  const isNotFound = useMatches().some(({ id }) => id === 'routes/not-found');
  const isFirstLoad = !hasLoaded && !hasFailed && !hasNoAccount && !isNotFound;
  const [threadToDelete, setThreadToDelete] = useState<string | null>(null);
  // The project stays named while the window closes.
  const [projectToDelete, setProjectToDelete] = useState<{ project: Project; open: boolean }>();
  const [pageExport, setPageExport] = useState<PageExport | null>(null);
  const [markdownExport, setMarkdownExport] = useState<MarkdownExport | null>(null);
  const [jsonExport, setJsonExport] = useState<JsonExport | null>(null);
  const [threadToRename, setThreadToRename] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  // Ends the rename, as its Cancel does, and leaves the sidebar open.
  useBackDismiss(() => setThreadToRename(null), threadToRename !== null);
  const [isPending, startTransition] = useTransition();
  const params = useParams<Route.ClientLoaderArgs['params'] & { projectId?: string }>();
  // A group opened by visiting one of its forks stays open, so the list doesn't shift on leaving.
  const openRootId = threads.find(({ id }) => id === params.threadId)?.metadata.fork?.rootId;
  useEffect(() => {
    if (!openRootId) return;
    setExpandedRoots((current) =>
      openRootId in current ? current : { ...current, [openRootId]: true }
    );
  }, [openRootId]);
  // The same for projects. An empty chat isn't listed, so the open one is looked at itself.
  const openChat = thread?.id === params.threadId ? thread : undefined;
  const openProjectId = openChat && findProject(projects, openChat.metadata)?.id;
  const isOpenChatEmpty = !useAtomValue(hasMessagesAtom);
  const [areProjectsOpen, setAreProjectsOpen] = useState(() => !readProjectsFolded());
  const foldProjects = (isOpen: boolean) => {
    setAreProjectsOpen(isOpen);
    try {
      getDeviceStorage().setItem(PROJECTS_FOLDED_KEY, isOpen ? '0' : '1');
    } catch {
      // Site storage is blocked: it lasts until the sidebar closes.
    }
  };
  const [areAllProjectsShown, setAreAllProjectsShown] = useState(false);
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!openProjectId) return;
    setExpandedProjects((current) =>
      openProjectId in current ? current : { ...current, [openProjectId]: true }
    );
  }, [openProjectId]);
  const threadsRefresh = useAtomValue(threadsRefreshAtom);
  const threadChatState = useAtomValue(threadChatStateAtom);
  const unseenReplies = useAtomValue(unseenRepliesAtom);
  const busyElsewhere = useAtomValue(chatsBusyElsewhereAtom);
  const threadChatErrors = useAtomValue(threadChatErrorsAtom);
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const { problem: connectionProblem } = useConnectionProblem();
  const clearThreadChatError = useSetAtom(clearThreadChatErrorAtom);
  const removeThreadMessages = useSetAtom(removeThreadMessagesAtom);
  const navigate = useNavigate();
  const store = useStore();

  const { open, isMobile, setOpenMobile } = useSidebar();
  /** For a press that opens another page: on phones the sheet goes before the page changes. */
  const closeSidebar = () => {
    if (isMobile) flushSync(() => setOpenMobile(false));
    else setOpenMobile(false);
  };

  const [{ isOpen: isSearchOpen, query }, setSearch] = useAtom(chatSearchAtom);
  const { deferredQuery, searchTerms, isSearching, areChatsLoading, searchResults } = useChatSearch(
    threads,
    query
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const [isSearchInstant, setIsSearchInstant] = useState(false);
  const canSearch = threads.length > 0;
  // Search leaves with the last chat, or its old query would hide the next one.
  useLayoutEffect(() => {
    if (hasLoaded && !canSearch) setSearch(NO_CHAT_SEARCH);
  }, [canSearch, hasLoaded, setSearch]);
  // On phones back closes the search before it closes the sidebar. The desktop sidebar is part of
  // the page, where a layer would let an Escape pressed anywhere close it.
  useBackDismiss(() => closeSearch(), isMobile && isSearchOpen);

  const fetchThreads = useCallback(() => {
    const accountId = getActiveWorkspaceAccount();
    startTransition(async () => {
      // Read after the pending thread save, or the list could show the chat as it was. A failed
      // save is reported where it happens; the list still loads what is stored.
      await waitForPersistence().catch(() => undefined);
      // Thrown in here, it would take the whole page down. Loading the open chat says what is wrong.
      const records = await readRecords().catch((error) =>
        console.error('Failed to list the chats', error)
      );
      setHasFailed(!records);
      if (records && getActiveWorkspaceAccount() === accountId) {
        setThreads(records.chats);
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
      setHasFailed(false);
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

  const isSimilarOnly = Boolean(searchResults?.[0]?.isSimilar);
  // Search lists matches on their own; otherwise forks sit under the chat they came from, and the
  // example chats wait in their own group below the person's chats.
  const exampleThreads = searchResults ? [] : threads.filter(({ metadata }) => metadata.isDemo);
  const groups: ThreadGroup[] = searchResults
    ? searchResults.flatMap(({ id }) =>
        threads.filter((thread) => thread.id === id).map((thread) => ({ thread, forks: [] }))
      )
    : groupThreadsByRoot(
        threads.filter(({ metadata }) => !metadata.isDemo && !findProject(projects, metadata))
      );
  const projectGroups = searchResults
    ? []
    : projects.map((project) => ({
        project,
        groups: groupThreadsByRoot(
          sortProjectChats(threads.filter(({ metadata }) => findProject([project], metadata)))
        ),
      }));
  const shownCount = isMobile ? PROJECTS_SHOWN_ON_PHONES : PROJECTS_SHOWN;
  const firstProjects = projectGroups.filter(
    ({ project: { id } }, index) =>
      index < shownCount || id === params.projectId || id === openProjectId
  );
  // A row that says one more is hidden takes the room of that one.
  const canFoldProjects = projectGroups.length - firstProjects.length > 1;
  const shownProjects = canFoldProjects && !areAllProjectsShown ? firstProjects : projectGroups;
  // Pinned chats wait above the rest with their forks; search lists matches on their own.
  const pinnedGroups = searchResults ? [] : groups.filter(({ thread }) => thread.metadata.pinned);
  const today = useToday();
  const dateGroups = searchResults
    ? []
    : groupByDate(
        groups.filter(({ thread }) => !thread.metadata.pinned),
        today
      );
  const isExamplesOpen = examplesOpen ?? exampleThreads.some(({ id }) => id === params.threadId);
  const resultsById = new Map<string, ThreadSearchResult>(
    searchResults?.map((result) => [result.id, result])
  );

  useEffect(() => {
    // Refetch threads when sidebar opens
    if (open && workspaceReady) {
      fetchThreads();
    }
  }, [open, fetchThreads, workspaceReady]);

  // The rename field and the delete dialog take the focused control with them when they close, so
  // focus goes back to the chat they were for.
  const renamedIdRef = useRef<string | null>(null);
  const returnFocusIdRef = useRef<string | undefined>(undefined);
  // A chat whose new name may take it out of the results, once the list has loaded again.
  const renamedResultRef = useRef<string | null>(null);
  // Not on phones, where it would open the keyboard.
  const focusSearch = () => {
    if (!isMobile && query) searchInputRef.current?.focus({ preventScroll: true });
  };
  const returnFocusToChat = (event: Event) => {
    const button = getMoreButton(returnFocusIdRef.current);
    if (!button && !query) return;
    event.preventDefault();
    if (button) button.focus({ preventScroll: true });
    else focusSearch();
  };
  const changeQuery = (value: string) => {
    // A rename left open would come back with its row and take focus from the search box.
    renamedIdRef.current = null;
    renamedResultRef.current = null;
    setThreadToRename(null);
    setSearch((current) => ({ ...current, query: value }));
  };
  const clearSearch = () => {
    changeQuery('');
    searchInputRef.current?.focus();
  };
  const openSearch = (isInstant: boolean) => {
    // An inert field refuses focus, and iPhones open the keyboard only within the tap.
    flushSync(() => {
      setIsSearchInstant(isInstant);
      setSearch((current) => ({ ...current, isOpen: true }));
    });
    searchInputRef.current?.focus({ preventScroll: true });
  };
  const closeSearch = (isInstant = false) => {
    setIsSearchInstant(isInstant);
    changeQuery('');
    setSearch(NO_CHAT_SEARCH);
    searchToggleRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const renamedId = renamedResultRef.current;
    if (!renamedId || searchResults?.some(({ id }) => id === renamedId)) return;
    renamedResultRef.current = null;
    if (document.activeElement === document.body) focusSearch();
  }, [searchResults]);
  useEffect(() => {
    if (!threadToRename) {
      const renamedId = renamedIdRef.current;
      renamedIdRef.current = null;
      if (!renamedId) return;
      const button = getMoreButton(renamedId);
      if (button) button.focus();
      else focusSearch();
      if (isSearching) renamedResultRef.current = renamedId;
      return;
    }
    renamedIdRef.current = threadToRename;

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
      if (store.get(chatsBusyElsewhereAtom)[threadId]) {
        toast.info(BUSY_ELSEWHERE_REFUSAL);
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
        noteRemovedChats(new Set([threadId]));
        removeThreadMessages(threadId);
        setIncognitoThreads((current) => current.filter(({ id }) => id !== threadId));
        setThread((current) => (current?.id === threadId ? null : current));
        clearThreadChatError(threadId);
        return;
      }

      const { threads: nextThreads, deletedIds } = await store.set(
        deleteStoredChatsAtom,
        (stored) => {
          const isDemo = stored.find(({ id }) => id === threadId)?.metadata.isDemo;
          return isDemo && deleteAllDemo
            ? stored.filter(({ metadata }) => metadata.isDemo).map(({ id }) => id)
            : [threadId];
        },
        params.threadId
      );

      if (params.threadId && deletedIds.has(params.threadId)) {
        const nextThread = withUnsavedChats(nextThreads)[0];

        if (nextThread) {
          // If this fails its page loads it again, and says so. Until then it isn't open, or it would
          // pass for an empty chat.
          const messages = await store.set(loadChatAtom, nextThread.id).catch(() => undefined);
          setThread(messages ? nextThread : null);
          if (messages) replaceMessages(messages);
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
      store,
      threadChatState,
    ]
  );

  // Changes a listed chat's metadata where it lives: memory for an incognito chat, storage
  // otherwise. The open chat is updated too, or its next save would write the old metadata back.
  const updateThreadMetadata = useCallback(
    async (threadId: string, changes: Partial<IThreads[number]['metadata']>) => {
      // The other tab saves the chat's whole record, which would undo a rename or pin made here.
      if (store.get(chatsBusyElsewhereAtom)[threadId]) {
        toast.info(BUSY_ELSEWHERE_REFUSAL);
        return;
      }
      const update = <T extends IThreads[number]>(item: T): T =>
        item.id === threadId ? { ...item, metadata: { ...item.metadata, ...changes } } : item;

      if (incognitoThreads.some(({ id }) => id === threadId)) {
        setIncognitoThreads((current) => current.map(update));
      } else {
        await saveChatMetadata(threadId, changes);
        noteStoredChat(threadId);
        refreshThreads();
      }
      // From the current value: during the write the person may have opened another chat or
      // changed this one's settings, and a copy from before the await would undo that.
      setThread((current) => (current?.id === threadId ? update(current) : current));
    },
    [incognitoThreads, refreshThreads, setIncognitoThreads, setThread, store]
  );

  // Pin and Unpin move a chat between sections, possibly out of view, so the list follows it there.
  const listRef = useRef<HTMLDivElement>(null);
  // The phone's sidebar opens again with its results where they were left.
  const isListPlacedRef = useRef(false);
  useLayoutEffect(() => {
    if (!hasLoaded || isListPlacedRef.current) return;
    isListPlacedRef.current = true;
    const viewport = getListViewport(listRef.current);
    if (viewport && query) viewport.scrollTop = store.get(chatSearchAtom).scrollTop;
  }, [hasLoaded, query, store]);
  useLayoutEffect(
    () => () => {
      const scrollTop = getListViewport(listRef.current)?.scrollTop ?? 0;
      setSearch((current) => (current.query ? { ...current, scrollTop } : current));
    },
    [setSearch]
  );
  const setMoved = useSetAtom(movedChatAtom);
  useEffect(() => () => setMoved(null), [setMoved]);
  useEffect(() => {
    const moved = store.get(movedChatAtom);
    if (!moved) return;
    const listed = threads.find(({ id }) => id === moved.id);
    // The list re-reads storage after the change; wait for the copy that has it.
    const keys = Object.keys(moved.metadata) as (keyof typeof moved.metadata)[];
    if (listed && keys.some((key) => listed.metadata[key] !== moved.metadata[key])) return;
    setMoved(null);
    if (!listed) return;
    requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const row = listRef.current?.querySelector<HTMLElement>(
        `[data-thread-id="${CSS.escape(moved.id)}"]`
      );
      row?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      focusMovedChat(moved.id, listed.metadata.projectId);
    });
  }, [setMoved, store, threads]);

  const renameThread = useCallback(async () => {
    if (!threadToRename) return;
    const name = renameValue.trim();
    if (!name || name.length > 80) return;

    try {
      await updateThreadMetadata(threadToRename, { name, nameSource: 'custom' });
    } catch (error) {
      // The field stays open with the name typed.
      console.error('Failed to rename chat:', error);
      toast.error("Couldn't rename the chat");
      return;
    }
    setThreadToRename(null);
  }, [renameValue, threadToRename, updateThreadMetadata]);

  const togglePinned = useCallback(
    async (threadId: string, pinned: boolean) => {
      setMoved({ id: threadId, metadata: { pinned: pinned || undefined } });
      try {
        await updateThreadMetadata(threadId, { pinned: pinned || undefined });
      } catch (error) {
        setMoved(null);
        console.error('Failed to pin chat:', error);
        toast.error(pinned ? "Couldn't pin the chat" : "Couldn't unpin the chat");
      }
    },
    [setMoved, updateThreadMetadata]
  );

  const moveToProject = useCallback(
    async (threadId: string, project: Project | undefined, from?: Project) => {
      setMoved({ id: threadId, metadata: { projectId: project?.id } });
      if (!(await moveChat(threadId, project, from))) setMoved(null);
    },
    [moveChat, setMoved]
  );

  /** Runs `use` with the chat's messages, which may still be on their way. */
  const withMessages = useCallback(
    async <T,>(threadId: string, use: (messages: IMessage[]) => T) => {
      let messages: IMessage[];
      try {
        messages = await store.set(loadChatAtom, threadId);
      } catch (error) {
        console.error('Failed to load a chat:', error);
        toast.error("Couldn't load the chat");
        return undefined;
      }
      return use(messages);
    },
    [store]
  );

  /** Every chat as it is now: another tab may have forked one since the list was read. */
  const readAllThreads = async () => {
    try {
      const { chats } = await readRecords();
      const incognito = store.get(incognitoThreadsAtom);
      const incognitoIds = new Set(incognito.map(({ id }) => id));
      return [...incognito, ...chats.filter(({ id }) => !incognitoIds.has(id))];
    } catch (error) {
      console.error('Failed to read the chats:', error);
      return threads;
    }
  };

  /** The open chat's own record: the list does not reload on settings changes. */
  const getRecord = (item: IThreads[number]) =>
    thread?.id === item.id ? withOwnModel(thread) : item;

  const exportJson = async (item: IThreads[number], name: string, messages: IMessage[]) => {
    const isBackedUp = !item.metadata.incognito && !item.metadata.isDemo;
    const { forks, incognitoForkCount } = getForksToExport(await readAllThreads(), item.id);
    // One that can't be read doesn't keep the others in.
    const loaded = await Promise.allSettled(forks.map(({ id }) => store.set(loadChatAtom, id)));
    const readForks = forks.flatMap((fork, index) => {
      const result = loaded[index];
      return result.status === 'fulfilled' && result.value.length
        ? [{ thread: getRecord(fork), messages: result.value }]
        : [];
    });
    const unreadForkCount = loaded.filter(({ status }) => status === 'rejected').length;
    if (readForks.length || incognitoForkCount || unreadForkCount) {
      setJsonExport({
        exportId: crypto.randomUUID(),
        name,
        thread: getRecord(item),
        messages,
        forks: readForks,
        incognitoForkCount,
        unreadForkCount,
        isBackedUp,
      });
      return;
    }
    try {
      const result = await exportThreadJson(name, getRecord(item), messages);
      showExportNote(getJsonExportNote(result, { isBackedUp }));
    } catch (error) {
      console.error('Failed to export the chat as JSON:', error);
      toast.error("Couldn't export this chat", {
        description: getJsonExportProblem(error, { isBackedUp }).text,
      });
    }
  };

  const exportMarkdown = async (threadId: string, name: string, messages: IMessage[]) => {
    const forkCount = getForksOf(await readAllThreads(), threadId).length;
    if (hasMediaToSave(messages)) {
      setMarkdownExport({ name, messages, forkCount });
      return;
    }
    exportThreadMarkdown(name, messages);
    if (forkCount) {
      toast.success('Your Markdown file is ready', {
        description: describeForksLeftOut({ count: forkCount }),
        duration: 10_000,
      });
    }
  };

  // Chats live in this browser, so sharing sends the conversation as text rather than a link.
  const shareThread = useCallback(async (name: string, messages: IMessage[]) => {
    const text = formatThreadForSharing(name, messages);

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: name, text });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // Too long for the share sheet, or refused: copying still gets the chat out.
        console.error('Failed to share chat, copying it instead:', error);
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      toast.success('Chat copied as text');
    } catch (error) {
      console.error('Failed to copy chat:', error);
      toast.error("Couldn't copy the chat");
    }
  }, []);

  const renderThread = (
    item: IThreads[number],
    {
      isFork = false,
      forkCount = 0,
      isExpanded = false,
      folded,
      onToggle,
    }: {
      isFork?: boolean;
      forkCount?: number;
      isExpanded?: boolean;
      /** Of the forks folded away under it. */
      folded?: FoldedState;
      onToggle?: () => void;
    } = {}
  ) => {
    const {
      id,
      metadata: { name, timestamp, isDemo, incognito, pinned },
    } = item;
    const displayName = name || format(new Date(timestamp), 'hh:mm a - dd/MM/yy');
    const isSelected = id === params.threadId;
    const { snippet, messageId } = resultsById.get(id) ?? {};
    // To the message the snippet is from, or else just the chat.
    const messageLink =
      messageId && snippet && getMessageLink(id, messageId, { snippet, query: deferredQuery });
    const activity = threadChatState[id];
    const error = threadChatErrors[id];
    // Not `isFork`: search lists a fork on its own row, and it still can't be pinned.
    const rootId = item.metadata.fork?.rootId;
    const root = threads.find((other) => other.id === rootId && !other.metadata.isDemo);
    const isListedFork = Boolean(searchResults && item.metadata.fork);
    // A numbered fork's name already says so.
    const forkOf = isListedFork && root && !isNumberedForkName(name) ? root.metadata.name : null;
    const project = findProject(projects, item.metadata);

    const renderMenuItems = (Menu: MenuParts) => (
      <>
        {/* Changes to the chat, then ways to send it out, then Delete on its own. */}
        {/* Forks stay under their chat, examples in their own group, and an incognito chat's pin
              would not outlive it, so only saved chats pin. */}
        {!root && !isDemo && !incognito && (
          <Menu.Item className="gap-2" onSelect={() => void togglePinned(id, !pinned)}>
            {pinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
            {pinned ? 'Unpin' : 'Pin'}
          </Menu.Item>
        )}
        <Menu.Item
          className="gap-2"
          onSelect={() => {
            setRenameValue(name || '');
            setThreadToRename(id);
          }}>
          <PencilIcon className="size-3.5" />
          Rename
        </Menu.Item>
        {!isDemo && !incognito && (
          <Menu.Sub>
            <Menu.SubTrigger className="gap-2">
              <FolderInputIcon className="size-3.5" />
              Move to project
            </Menu.SubTrigger>
            <Menu.SubContent
              className={PROJECT_MENU}
              collisionPadding={8}
              sideOffset={isMobile && isTouchDevice() ? TOUCH_SUBMENU_OFFSET : undefined}>
              <Menu.Item className="gap-2" onSelect={() => setProjectForm({ threadId: id })}>
                <FolderPlusIcon className="size-3.5" />
                New project
              </Menu.Item>
              {project && (
                <Menu.Item
                  className="gap-2"
                  onSelect={() => void moveToProject(id, undefined, project)}>
                  <XIcon className="size-3.5" />
                  Remove from project
                </Menu.Item>
              )}
              {projects.length > 0 && <Menu.Separator />}
              {projects.map((other) => (
                <Menu.Item
                  key={other.id}
                  className="gap-2"
                  onSelect={() => {
                    if (other !== project) void moveToProject(id, other);
                  }}>
                  <span className="min-w-0 flex-1 truncate">{other.name}</span>
                  {other === project && (
                    <CheckIcon aria-label="Current project" className="size-3.5 shrink-0" />
                  )}
                </Menu.Item>
              ))}
            </Menu.SubContent>
          </Menu.Sub>
        )}
        {incognito && (
          <Menu.Item className="gap-2" onSelect={() => void keepChat(id)}>
            <SaveIcon className="size-3.5" />
            Save chat
          </Menu.Item>
        )}
        <Menu.Separator />
        <Menu.Item
          className="gap-2"
          onSelect={() => void withMessages(id, (messages) => shareThread(displayName, messages))}>
          <ShareIcon className="size-3.5" />
          Share
        </Menu.Item>
        <Menu.Sub>
          <Menu.SubTrigger className="gap-2">
            <DownloadIcon className="size-3.5" />
            Export
          </Menu.SubTrigger>
          <Menu.SubContent
            className={SUBMENU_WIDTH}
            collisionPadding={8}
            sideOffset={isMobile && isTouchDevice() ? TOUCH_SUBMENU_OFFSET : undefined}>
            <ExportItem
              Item={Menu.Item}
              format="HTML"
              onSelect={() => {
                returnFocusIdRef.current = id;
                void withMessages(id, async (messages) => {
                  const forkCount = getForksOf(await readAllThreads(), id).length;
                  setPageExport({
                    name: displayName,
                    thread: thread?.id === id ? thread : item,
                    messages,
                    forkCount,
                  });
                });
              }}>
              A page anyone can open
            </ExportItem>
            <ExportItem
              Item={Menu.Item}
              format="Markdown"
              onSelect={() => {
                returnFocusIdRef.current = id;
                void withMessages(id, (messages) => exportMarkdown(id, displayName, messages));
              }}>
              Text for notes and documents
            </ExportItem>
            <ExportItem
              Item={Menu.Item}
              format="JSON"
              onSelect={() => {
                returnFocusIdRef.current = id;
                void withMessages(id, (messages) => exportJson(item, displayName, messages));
              }}>
              A copy you can import later
            </ExportItem>
          </Menu.SubContent>
        </Menu.Sub>
        <Menu.Separator />
        <Menu.Item
          className="gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive dark:text-red-400 dark:focus:text-red-400"
          onSelect={() => {
            returnFocusIdRef.current = id;
            setThreadToDelete(id);
          }}>
          <Trash2Icon className="size-3.5" />
          Delete
        </Menu.Item>
      </>
    );

    return (
      <ContextMenu key={id}>
        {/* While renaming, right-click and long press open the field's own menu, with Paste. */}
        <ContextMenuTrigger asChild disabled={threadToRename === id}>
          <SidebarMenuItem
            data-thread-id={id}
            className={clsx(
              'flex w-full cursor-default items-center rounded-none hover:bg-transparent',
              threadToRename === id ? 'px-1' : isFork && 'pl-4'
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
              <div className="group/chat relative flex min-w-0 flex-1">
                <SidebarMenuButton
                  asChild
                  // All here, not on the link: the wrapper joins the two as plain text, so a function
                  // there would reach the page as its source, and clashing classes would not merge.
                  className={clsx(
                    'relative w-0 min-w-0 flex-1 justify-between rounded-xl text-sidebar-foreground pointer-coarse:h-11',
                    // NavLink adds this class while the chat loads.
                    '[&.pending]:bg-primary/20',
                    isSelected &&
                      'bg-accent font-medium shadow-[inset_0_0_0_1px_hsl(var(--sidebar-primary)/0.3)] hover:bg-accent active:bg-accent',
                    MORE_BUTTON_ROOM,
                    // The row a menu is open for, so it's clear which chat it acts on.
                    'group-data-[state=open]/menu-item:bg-sidebar-accent group-data-[state=open]/menu-item:shadow-[inset_0_0_0_1px_hsl(var(--sidebar-ring)/0.4)]',
                    // A search result adds lines, more than the menu's fixed row height. It always
                    // leaves room for the More button, so they don't wrap anew when it shows.
                    (snippet || forkOf || (searchResults && project)) &&
                      'h-auto items-start py-2 pr-9 pointer-coarse:h-auto'
                  )}>
                  <NavLink
                    to={messageLink ? messageLink.to : `/${id}`}
                    state={messageLink ? messageLink.state : undefined}
                    replace={isSelected}
                    onClick={(ev) => {
                      if (isSelected) {
                        if (!messageLink) ev.preventDefault();
                        setOpenMobile(false);
                        return;
                      }

                      // One that failed while they were elsewhere still has to say why.
                      if (unseenReplies[id] !== 'failed') clearThreadChatError(id);
                      closeSidebar();
                    }}
                    preventScrollReset
                    // On phones its snapshot would freeze the sidebar as it slides away.
                    viewTransition={!isSelected && !isMobile}>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex w-full min-w-0 items-center gap-2 overflow-hidden">
                        {!activity && busyElsewhere[id] && (
                          <AppWindowIcon
                            aria-label="In use in another tab"
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                        )}
                        {activity?.state === 'streaming' && (
                          <span
                            role="img"
                            aria-label="Generating response"
                            className="size-1.5 shrink-0 rounded-full bg-sidebar-primary motion-safe:animate-pulse"
                          />
                        )}
                        {/* On hold reads apart from a queue that will move on its own. */}
                        {activity?.state === 'queued' &&
                          (activity.paused ? (
                            <PauseIcon
                              aria-label="Prompts on hold"
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                          ) : (
                            <Clock3Icon
                              aria-label={`Queued, position ${activity.position}`}
                              className="size-3.5 shrink-0 text-sidebar-primary"
                            />
                          ))}
                        {!activity && !error && unseenReplies[id] === 'ready' && (
                          <CircleCheckIcon
                            role="img"
                            aria-label="New reply"
                            className="size-3.5 shrink-0 text-sidebar-primary"
                          />
                        )}
                        {!activity && error && (
                          <AlertCircleIcon
                            aria-label="Response failed"
                            className="size-3.5 shrink-0 text-destructive"
                          />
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
                          (isFork || isListedFork) && (
                            <GitBranchIcon
                              aria-label="Fork"
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                          )
                        )}
                        <p
                          className="min-w-0 flex-1 truncate text-left text-sm"
                          title={displayName}>
                          {searchResults && name
                            ? markTerms(displayName)
                            : name && isFork
                              ? getListedForkName(name)
                              : displayName}
                        </p>
                        {/* After the name: about the forks inside, not this chat. */}
                        {folded && <FoldedMarks {...folded} place="a fork" />}
                        {/* The main list has a group for them. */}
                        {pinned && project && !searchResults && (
                          <PinIcon
                            aria-label="Pinned"
                            className="size-3 shrink-0 text-muted-foreground"
                          />
                        )}
                        {/* Outside search, the Examples group already says so. */}
                        {isDemo && searchResults && (
                          <Badge
                            variant="secondary"
                            className="shrink-0 whitespace-nowrap px-1.5 py-0 text-[10px]">
                            Demo
                          </Badge>
                        )}
                      </span>
                      {forkOf && (
                        <span className="truncate text-left text-xs/4 font-normal text-muted-foreground">
                          Fork of {forkOf}
                        </span>
                      )}
                      {searchResults && project && (
                        <span className="flex min-w-0 items-center gap-1 text-xs/4 font-normal text-muted-foreground">
                          <FolderIcon aria-label="Project" className="size-3 shrink-0" />
                          <span className="truncate">{markTerms(project.name)}</span>
                        </span>
                      )}
                      {snippet && (
                        // Two lines, so the match stays in view in a narrow sidebar.
                        <span className="line-clamp-2 text-left text-xs/4 font-normal wrap-anywhere whitespace-normal text-muted-foreground">
                          {markTerms(snippet.before + snippet.match + snippet.after)}
                        </span>
                      )}
                    </span>
                  </NavLink>
                </SidebarMenuButton>
                <MoreMenu name={displayName}>{renderMenuItems(dropdownMenuParts)}</MoreMenu>
              </div>
            )}
            {forkCount > 0 && threadToRename !== id && (
              <Button
                size="icon"
                variant="ghost"
                className="ml-0.5 size-7 shrink-0 text-muted-foreground pointer-coarse:size-11"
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
        <ContextMenuContent>{renderMenuItems(contextMenuParts)}</ContextMenuContent>
      </ContextMenu>
    );
  };

  const markTerms = (text: string) =>
    splitByTerms(text, searchTerms).map((part, index) =>
      part.isMatch ? <Match key={index}>{part.text}</Match> : part.text
    );

  /** What the marks on chats folded away would say, for the row they are under. */
  const getFoldedState = (rows: IThreads): FoldedState => {
    const results = rows.map(({ id }) => unseenReplies[id]);
    return {
      isReplying: rows.some(({ id }) => threadChatState[id]?.state === 'streaming'),
      result: results.find((result) => result === 'failed') ?? results.find(Boolean),
    };
  };
  const getProjectChats = (hidden: typeof projectGroups) =>
    hidden.flatMap(({ groups: chats }) => chats.flatMap(({ thread, forks }) => [thread, ...forks]));

  const renderGroup = ({ thread: item, forks }: ThreadGroup) => {
    const isExpanded = expandedRoots[item.id] ?? forks.some(({ id }) => id === params.threadId);
    return (
      <Fragment key={item.id}>
        {renderThread(item, {
          forkCount: forks.length,
          isExpanded,
          folded: isExpanded ? undefined : getFoldedState(forks),
          onToggle: () => setExpandedRoots((current) => ({ ...current, [item.id]: !isExpanded })),
        })}
        {forks.length > 0 && (
          <Collapsible open={isExpanded} asChild>
            {/* The gap above the forks opens with them, and a closed group takes no room. */}
            <li className="-mt-1 has-[>[hidden]]:hidden">
              <CollapsibleContent className="pt-1">
                <SidebarMenu>
                  {forks.map((fork) => renderThread(fork, { isFork: true }))}
                </SidebarMenu>
              </CollapsibleContent>
            </li>
          </Collapsible>
        )}
      </Fragment>
    );
  };

  const renderProject = (group: (typeof projectGroups)[number]) => {
    const { project, groups: chats } = group;
    const isExpanded = expandedProjects[project.id] ?? openProjectId === project.id;
    const isSelected = params.projectId === project.id;
    const isInNewChat = openProjectId === project.id && isOpenChatEmpty;
    const Folder = isExpanded ? FolderOpenIcon : FolderIcon;
    const openNewChat = () => {
      closeSidebar();
      void startChat(project.id);
    };

    const renderMenuItems = (Menu: MenuParts) => (
      <>
        <Menu.Item className="gap-2" onSelect={openNewChat}>
          <PlusIcon className="size-3.5" />
          New chat
        </Menu.Item>
        <Menu.Item className="gap-2" onSelect={() => setProjectForm({ id: project.id })}>
          <PencilIcon className="size-3.5" />
          Edit
        </Menu.Item>
        <Menu.Separator />
        <Menu.Item
          className="gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive dark:text-red-400 dark:focus:text-red-400"
          disabled={!hasLoaded}
          onSelect={() => setProjectToDelete({ project, open: true })}>
          <Trash2Icon className="size-3.5" />
          Delete
        </Menu.Item>
      </>
    );

    return (
      <SidebarMenuItem key={project.id} data-project-id={project.id}>
        <Collapsible open={isExpanded}>
          <ContextMenu>
            {/* Only this row: its chats have menus of their own. */}
            <ContextMenuTrigger asChild>
              <div className="group/project flex items-center">
                <div className="group/chat relative flex min-w-0 flex-1">
                  <SidebarMenuButton
                    asChild
                    className={clsx(
                      PLAIN_ROW,
                      isSelected &&
                        'bg-accent font-medium shadow-[inset_0_0_0_1px_hsl(var(--sidebar-primary)/0.3)] hover:bg-accent active:bg-accent',
                      MORE_BUTTON_ROOM,
                      'group-data-[state=open]/project:bg-sidebar-accent group-data-[state=open]/project:shadow-[inset_0_0_0_1px_hsl(var(--sidebar-ring)/0.4)]'
                    )}>
                    <NavLink
                      to={`/project/${project.id}`}
                      onClick={(event) => {
                        if (isSelected) event.preventDefault();
                        closeSidebar();
                      }}>
                      <Folder aria-hidden="true" className="text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate" title={project.name}>
                        {project.name}
                      </span>
                      {!isExpanded && (
                        <FoldedMarks
                          {...getFoldedState(getProjectChats([group]))}
                          place="this project"
                        />
                      )}
                    </NavLink>
                  </SidebarMenuButton>
                  <MoreMenu name={project.name}>{renderMenuItems(dropdownMenuParts)}</MoreMenu>
                </div>
                <CollapsibleTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="ml-0.5 size-7 shrink-0 text-muted-foreground pointer-coarse:size-11"
                    aria-label={`Chats in ${project.name}`}
                    onClick={() =>
                      setExpandedProjects((current) => ({ ...current, [project.id]: !isExpanded }))
                    }>
                    <ChevronRightIcon
                      className={clsx(
                        'size-4 transition-transform duration-150 motion-reduce:transition-none',
                        isExpanded && 'rotate-90'
                      )}
                    />
                  </Button>
                </CollapsibleTrigger>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>{renderMenuItems(contextMenuParts)}</ContextMenuContent>
          </ContextMenu>
          <CollapsibleContent>
            <SidebarMenu className="pt-1 pl-3">
              <SidebarMenuItem className="flex">
                <SidebarMenuButton
                  className={clsx(PLAIN_ROW, 'text-muted-foreground')}
                  isActive={isInNewChat}
                  aria-current={isInNewChat ? 'page' : undefined}
                  aria-label={`New chat in ${project.name}`}
                  onClick={openNewChat}>
                  <PlusIcon aria-hidden="true" />
                  <span>New chat</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {chats.map(renderGroup)}
            </SidebarMenu>
          </CollapsibleContent>
        </Collapsible>
      </SidebarMenuItem>
    );
  };

  const header = (
    <div className="relative z-10 shrink-0 px-2 pt-2 pb-1">
      <div
        className="chat-search relative flex h-9 items-center pointer-coarse:h-11"
        data-open={isSearchOpen ? '' : undefined}
        data-instant={isSearchInstant ? '' : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && isSearchOpen && !event.nativeEvent.isComposing) {
            event.preventDefault();
            closeSearch(true);
          }
        }}>
        <h2 className="chat-search-title px-2 text-sm font-semibold">Chats</h2>
        {hasLoaded && (
          <Button
            size="icon"
            variant="ghost"
            aria-label="New project"
            title="New project"
            inert={isSearchOpen}
            className="chat-search-title ml-auto rounded-xl text-muted-foreground pointer-coarse:size-11"
            onClick={() => {
              setOpenMobile(false);
              setProjectForm({});
            }}>
            <FolderPlusIcon className="icon-move pointed:scale-110" />
          </Button>
        )}
        {(canSearch || isSearchOpen) && (
          <>
            <div className="chat-search-field absolute inset-0" inert={!isSearchOpen}>
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(event) => changeQuery(event.target.value)}
                // Tells the phone sidebar's sheet to stay open for this Escape.
                data-escape-clears=""
                onKeyDown={(event) => {
                  // Results show as you type, so on phones Enter puts the keyboard away.
                  if (event.key === 'Enter' && isMobile && !event.nativeEvent.isComposing) {
                    event.currentTarget.blur();
                  }
                }}
                placeholder="Search chats"
                aria-label="Search chats"
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                className="h-full rounded-xl border-transparent bg-muted pr-9 pl-9 text-sm shadow-none focus-visible:ring-inset pointer-coarse:pr-11"
              />
            </div>
            <Button
              ref={searchToggleRef}
              size="icon"
              variant="ghost"
              aria-label={isSearchOpen ? 'Close search' : 'Search chats'}
              data-escape-clears={isSearchOpen ? '' : undefined}
              // A press from the keyboard has no click count.
              onClick={({ detail }) =>
                isSearchOpen ? closeSearch(detail === 0) : openSearch(detail === 0)
              }
              className={clsx(
                'relative rounded-xl text-muted-foreground pointer-coarse:size-11',
                isSearchOpen && 'hover:bg-transparent'
              )}>
              <SearchIcon className="chat-search-icon pointed:scale-110" />
              <XIcon className="chat-search-icon" />
            </Button>
          </>
        )}
      </div>
      {/* Always present, so screen readers announce the count when it first appears. */}
      <p role="status" className="sr-only">
        {searchResults &&
          (isSimilarOnly
            ? `No exact match, similar titles: ${searchResults.length}`
            : searchResults.length === 1
              ? '1 chat found'
              : `${searchResults.length} chats found`)}
        {searchResults && areChatsLoading && `. ${STILL_LOADING}`}
      </p>
    </div>
  );

  // Whose chats to list isn't known yet, so this may be someone without any.
  if (connectionProblem) {
    return (
      <>
        {header}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
          {/* No status role: the page announces the problem itself. */}
          <p className="px-6 py-2 text-center text-sm text-balance text-muted-foreground">
            {connectionProblem === 'offline'
              ? "Chats show here once you're back online."
              : 'Chats show here once PolyChat can connect.'}
          </p>
        </div>
      </>
    );
  }

  if (!isFirstLoad && !isPending && !threads.length && !projects.length) {
    return (
      <>
        {header}
        {hasLoaded && (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <p className="text-center py-2 text-muted-foreground">No chats yet</p>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      {header}
      <SearchResultsMotion
        listRef={listRef}
        query={deferredQuery}
        // Closed by a key press: the list is back at once, as the search field is gone at once.
        isInstant={isSearchInstant && !isSearchOpen}
      />
      <ScrollArea ref={listRef} className="threads-scroll min-h-0 flex-1 overflow-hidden">
        {projectGroups.length > 0 && (
          <Collapsible open={areProjectsOpen} onOpenChange={foldProjects} asChild>
            <SidebarGroup>
              <SidebarGroupLabel asChild>
                <CollapsibleTrigger data-projects-toggle="" className={GROUP_TOGGLE}>
                  <span className="flex items-center gap-2">
                    Projects
                    {!areProjectsOpen && (
                      <FoldedMarks
                        {...getFoldedState(getProjectChats(projectGroups))}
                        place="a project"
                      />
                    )}
                  </span>
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={clsx(
                      'transition-transform duration-150 motion-reduce:transition-none',
                      areProjectsOpen && 'rotate-90'
                    )}
                  />
                </CollapsibleTrigger>
              </SidebarGroupLabel>
              <CollapsibleContent>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {shownProjects.map(renderProject)}
                    {canFoldProjects && (
                      <SidebarMenuItem className="flex">
                        <SidebarMenuButton
                          className={clsx(PLAIN_ROW, 'text-muted-foreground')}
                          aria-expanded={areAllProjectsShown}
                          onClick={() => setAreAllProjectsShown(!areAllProjectsShown)}>
                          <ChevronDownIcon
                            aria-hidden="true"
                            className={clsx(areAllProjectsShown && 'rotate-180')}
                          />
                          <span>
                            {areAllProjectsShown
                              ? 'Show fewer'
                              : `Show all ${projectGroups.length}`}
                            <span className="sr-only"> projects</span>
                          </span>
                          <FoldedMarks
                            {...getFoldedState(
                              getProjectChats(
                                projectGroups.filter((group) => !shownProjects.includes(group))
                              )
                            )}
                            place="a hidden project"
                          />
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroupContent>
              </CollapsibleContent>
            </SidebarGroup>
          </Collapsible>
        )}
        {pinnedGroups.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel asChild className={GROUP_LABEL}>
              <h3>Pinned</h3>
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{pinnedGroups.map(renderGroup)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {dateGroups.map(({ label, groups: chats }) => (
          <SidebarGroup key={label}>
            <SidebarGroupLabel asChild className={GROUP_LABEL}>
              <h3>{label}</h3>
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{chats.map(renderGroup)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
        {/* Placeholders only until the first load; a reload keeps the current list. */}
        {isFirstLoad && <ChatListSkeleton rowsClassName={isSignedOut ? 'hidden' : undefined} />}
        {searchResults && (
          <SidebarGroup>
            <SidebarGroupLabel className={cn(GROUP_LABEL, 'justify-between')}>
              {isSimilarOnly ? 'Similar titles' : 'Results'}
              {searchResults.length > 0 && (
                <span aria-hidden="true" className="tabular-nums">
                  {searchResults.length}
                </span>
              )}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{groups.map(renderGroup)}</SidebarMenu>
              {areChatsLoading && (
                <p
                  aria-hidden="true"
                  className="px-2 py-3 text-center text-xs text-muted-foreground">
                  {STILL_LOADING}...
                </p>
              )}
              {!searchResults.length && !areChatsLoading && (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150">
                  <SearchIcon aria-hidden="true" className="size-6 text-muted-foreground/60" />
                  <p className="line-clamp-3 max-w-full text-sm wrap-anywhere text-muted-foreground">
                    No chats match &ldquo;{query.trim()}&rdquo;
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:h-11"
                    onClick={clearSearch}>
                    Clear search
                  </Button>
                </div>
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {exampleThreads.length > 0 && (
          <Collapsible open={isExamplesOpen} onOpenChange={setExamplesOpen} asChild>
            <SidebarGroup>
              <SidebarGroupLabel asChild>
                <CollapsibleTrigger className={GROUP_TOGGLE}>
                  Examples
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={clsx(
                      'transition-transform duration-150 motion-reduce:transition-none',
                      isExamplesOpen && 'rotate-90'
                    )}
                  />
                </CollapsibleTrigger>
              </SidebarGroupLabel>
              <CollapsibleContent>
                <SidebarGroupContent>
                  <SidebarMenu>{exampleThreads.map((item) => renderThread(item))}</SidebarMenu>
                </SidebarGroupContent>
              </CollapsibleContent>
            </SidebarGroup>
          </Collapsible>
        )}
      </ScrollArea>
      {pageExport && (
        <ExportPageDialog
          chat={pageExport}
          onClose={() => setPageExport(null)}
          onCloseAutoFocus={returnFocusToChat}
        />
      )}
      {markdownExport && (
        <ExportMarkdownDialog
          chat={markdownExport}
          onClose={() => setMarkdownExport(null)}
          onCloseAutoFocus={returnFocusToChat}
        />
      )}
      {jsonExport && (
        <ExportJsonDialog
          key={jsonExport.exportId}
          chat={jsonExport}
          onClose={() => setJsonExport(null)}
          onCloseAutoFocus={returnFocusToChat}
        />
      )}
      {projectToDelete && (
        <DeleteProject
          // As it is now, for Undo: another tab may have edited it since.
          project={
            projects.find(({ id }) => id === projectToDelete.project.id) ?? projectToDelete.project
          }
          chats={threads.filter(({ metadata }) => findProject([projectToDelete.project], metadata))}
          open={projectToDelete.open}
          onOpenChange={(open) => setProjectToDelete({ ...projectToDelete, open })}
        />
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
        name={threads.find(({ id }) => id === threadToDelete)?.metadata.name}
        onCloseAutoFocus={returnFocusToChat}
        onDelete={(deleteAllDemo) => {
          // This chat's row goes, so focus moves to the one after it, or before.
          const rows = [...document.querySelectorAll<HTMLElement>('[data-thread-id]')];
          const index = rows.findIndex((row) => row.dataset.threadId === threadToDelete);
          returnFocusIdRef.current = (rows[index + 1] ?? rows[index - 1])?.dataset.threadId;
          if (!threadToDelete) return;
          deleteChats(threadToDelete, deleteAllDemo).catch((error) => {
            console.error('Failed to delete chat:', error);
            toast.error("Couldn't delete the chat");
            refreshThreads();
          });
          setThreadToDelete(null);
        }}
      />
    </>
  );
};

export default ThreadsList;
