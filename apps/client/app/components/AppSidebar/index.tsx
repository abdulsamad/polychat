import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Link, NavLink, useLocation, useMatch, useNavigate, useNavigationType } from 'react-router';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  LogInIcon,
  LogOutIcon,
  PlusIcon,
  UserRoundPenIcon,
  ArrowUpRightIcon,
  ChevronsUpDownIcon,
  Columns3Icon,
  SettingsIcon,
  ListRestartIcon,
} from 'lucide-react';
import { useClerk, useAuth, useUser } from '@clerk/react-router';

import {
  hasMessagesAtom,
  resetChatQueueAtom,
  threadAtom,
  threadSettingsOpenAtom,
  waitForPersistence,
} from '@/store';
import { threadProjectAtom } from '@/store/projects';
import { openSavedReportsAtom, savedReportsAtom } from '@/store/saved-reports';
import { cn, getName } from '@/utils';
import { setActiveAccount } from '@/utils/byok-vault';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { features } from '@/utils/features';
import useFileDrop, { describeFiles, type FileDrag, type FileDropState } from '@/hooks/useFileDrop';
import { useThreadImport } from '@/hooks/useThreadImport';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

import FileDropOverlay from '@/components/Input/FileDropOverlay';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

import ThreadsList from './ThreadsList';
import UserSettingsDialog from './UserSettingsDialog';

const PANEL = 'rounded-2xl bg-card p-1 shadow-[0_0_0_1px_hsl(var(--sidebar-border))]';
const PANEL_ROW =
  'rounded-xl transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:active:scale-100 data-[active=true]:bg-accent data-[active=true]:hover:bg-accent pointer-coarse:h-11';

const LEGAL_LINKS = [
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
];

const JSON_TYPE = 'application/json';

/** What the sidebar says while files are dragged over it. Only JSON chat exports import. */
const getImportDropState = ({ mediaTypes }: FileDrag): FileDropState => {
  const others = mediaTypes?.filter((type) => type !== JSON_TYPE) ?? [];
  const count = mediaTypes ? mediaTypes.length - others.length : 0;
  if (mediaTypes && !count) {
    return {
      refused: true,
      title: 'Only chat exports',
      detail: 'Drop a .json file exported from PolyChat.',
    };
  }
  return {
    refused: false,
    title: count > 1 ? `Drop to import ${count} chats` : 'Drop to import',
    detail: others.length
      ? `Skipping ${describeFiles(others)}`
      : count > 1
        ? 'Each one becomes a new chat.'
        : 'Adds it as a new chat.',
  };
};

const AppSidebar = () => {
  const hasMessages = useAtomValue(hasMessagesAtom);
  const {
    isOpen: isUserSettingsOpen,
    openSettings: openSettingsAt,
    closeSettings,
  } = useSettingsPanel();
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const hasSavedReports = Boolean(useAtomValue(savedReportsAtom)?.length) && features.savedReports;
  const showSavedReports = useSetAtom(openSavedReportsAtom);
  const isIncognito = Boolean(useAtomValue(threadAtom)?.metadata.incognito);
  const isInProject = Boolean(useAtomValue(threadProjectAtom));

  const navigate = useNavigate();
  const clerk = useClerk();
  const { user } = useUser();
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { setOpenMobile, isMobile } = useSidebar();
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));
  const isProjectRoute = Boolean(useMatch('/project/:projectId'));

  // Back or forward (iPhone's edge swipe) changes the page under an open phone sidebar or chat
  // settings: show it.
  const { key: locationKey } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') return;
    setOpenMobile(false);
    setThreadSettingsOpen(false);
  }, [locationKey, navigationType, setOpenMobile, setThreadSettingsOpen]);

  // Already in a new chat: it isn't listed until its first message, so New Chat stands for it.
  // One in a project isn't what it opens.
  const isInNewChat =
    !hasMessages &&
    !isIncognito &&
    !isInProject &&
    !isCompareRoute &&
    !isMovieRoute &&
    !isProjectRoute;

  const addNewChat = useCallback(() => {
    setOpenMobile(false);

    if (isInNewChat) {
      // Nothing to open: go straight to typing. Phones skip it, so the keyboard doesn't jump up.
      if (!isMobile) document.querySelector<HTMLElement>('.composer-editor')?.focus();
      return;
    }

    navigate('/');
  }, [isInNewChat, isMobile, navigate, setOpenMobile]);

  // The sheet closes first on phones, so the toast after an import can be read and pressed.
  const importThreads = useThreadImport({ onDone: () => setOpenMobile(false) });
  const importInputRef = useRef<HTMLInputElement>(null);
  const openImport = useCallback(() => importInputRef.current?.click(), []);
  // Files chosen from Settings, imported once it has closed.
  const pendingImportRef = useRef<File[] | null>(null);
  const importAfterSettings = useCallback(() => {
    const files = pendingImportRef.current;
    if (!files) return;
    pendingImportRef.current = null;
    void importThreads(files);
  }, [importThreads]);
  // Settings reopened during its exit animation stays mounted, so its close never completes:
  // the files chosen are dropped rather than imported on some later close.
  useEffect(() => {
    if (isUserSettingsOpen) pendingImportRef.current = null;
  }, [isUserSettingsOpen]);
  const panelRef = useRef<HTMLDivElement>(null);
  // Files dropped on the sidebar import; anywhere else they attach to the composer.
  const importDrag = useFileDrop(panelRef, {
    scope: 'area',
    canDrop: (drag) => !getImportDropState(drag).refused,
    onDrop: (files) => void importThreads(files),
  });

  // On phones the sidebar sheet closes first, so Settings never opens on top of it.
  const openSettings = useCallback(() => {
    setOpenMobile(false);
    openSettingsAt();
  }, [openSettingsAt, setOpenMobile]);

  return (
    <aside>
      <UserSettingsDialog
        open={isUserSettingsOpen}
        onOpenChange={(open) => !open && closeSettings()}
        onImportChats={openImport}
        onContentUnmount={importAfterSettings}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // Cleared, so choosing the same file again still imports it.
          event.currentTarget.value = '';
          if (!files.length) return;
          if (isUserSettingsOpen) {
            // Chosen from Settings: the import waits until it has closed, or its modal layer
            // would hide the toasts from screen readers, leave their Open action unpressable, and
            // keep the opened chat's composer from taking focus.
            pendingImportRef.current = files;
            closeSettings();
            return;
          }
          // Only if Settings closed while the picker was open.
          void importThreads(files);
        }}
      />
      <Sidebar panelRef={panelRef}>
        <FileDropOverlay className="z-20" state={importDrag && getImportDropState(importDrag)} />
        <SidebarHeader>
          <SidebarMenu className={PANEL}>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={isInNewChat}
                className={cn(PANEL_ROW, 'h-9 font-medium')}
                aria-current={isInNewChat ? 'page' : undefined}
                onClick={addNewChat}>
                <span className="-my-1 -ml-1 grid size-6 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                  <PlusIcon className="size-4" />
                </span>
                <span>New chat</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={isCompareRoute} className={cn(PANEL_ROW, 'h-9')}>
                <NavLink
                  to="/compare"
                  onClick={(event) => {
                    if (isCompareRoute) {
                      event.preventDefault();
                      setOpenMobile(false);
                      return;
                    }
                    if (isMobile) {
                      flushSync(() => setOpenMobile(false));
                    } else {
                      setOpenMobile(false);
                    }
                  }}>
                  {/* Lines the label up with New chat's. */}
                  <Columns3Icon className="mr-1" />
                  <span>Compare models</span>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {hasSavedReports && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  className={cn(PANEL_ROW, 'h-9')}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setOpenMobile(false);
                    showSavedReports();
                  }}>
                  <ListRestartIcon className="mr-1" />
                  <span>Saved reports</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent className="overflow-hidden px-2 py-px">
          <div className={cn(PANEL, 'flex min-h-0 flex-1 flex-col overflow-hidden p-0')}>
            <ThreadsList />
          </div>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu className={cn(isLoaded && PANEL)}>
            {/* Signed out there is no account to show, so its two actions sit in plain view.
                Nothing until Clerk knows which, so a signed-in visitor never sees "Sign in". */}
            {!isLoaded ? null : isSignedIn ? (
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className={cn(
                        PANEL_ROW,
                        'data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground pointer-coarse:h-12'
                      )}>
                      <Avatar className="h-8 w-8 rounded-lg">
                        <AvatarImage src={user?.imageUrl || '/user.svg'} alt={getName(user)} />
                        <AvatarFallback className="rounded-lg">U</AvatarFallback>
                      </Avatar>
                      <div className="grid flex-1 text-left text-sm leading-tight">
                        <span className="truncate font-semibold">{getName(user)}</span>
                        <span className="truncate text-xs">
                          {user?.emailAddresses[0].emailAddress}
                        </span>
                      </div>
                      <ChevronsUpDownIcon className="ml-auto size-4 text-muted-foreground" />
                    </SidebarMenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="min-w-56 rounded-2xl [&_[role=menuitem]]:rounded-xl"
                    side="top"
                    align="start"
                    sideOffset={8}>
                    <DropdownMenuGroup>
                      <DropdownMenuItem className="cursor-pointer" onClick={openSettings}>
                        <SettingsIcon className="size-4" />
                        Settings
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="cursor-pointer"
                        onClick={clerk.redirectToUserProfile}>
                        <UserRoundPenIcon className="size-4" />
                        My Profile
                        <ArrowUpRightIcon className="size-4 ml-auto mr-1" />
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={async () => {
                        abortAllStreams();
                        resetChatQueue();
                        try {
                          await waitForPersistence();
                        } catch (error) {
                          console.error('Failed to finish saving before logout', error);
                        }
                        setActiveAccount(null);
                        await signOut({ redirectUrl: window.location.origin });
                      }}>
                      <LogOutIcon />
                      Log out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            ) : (
              <>
                <SidebarMenuItem>
                  <SidebarMenuButton className={PANEL_ROW} onClick={openSettings}>
                    <SettingsIcon />
                    <span>Settings</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className={PANEL_ROW}
                    onClick={() => void clerk.redirectToSignIn()}>
                    <LogInIcon />
                    <span>Sign in</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
          </SidebarMenu>
          <nav
            aria-label="Legal"
            className="-my-1 flex justify-center text-xs text-muted-foreground">
            {LEGAL_LINKS.map(({ to, label }) => (
              // In a new tab, so people keep their place in the chat.
              <Link
                key={to}
                to={to}
                target="_blank"
                rel="noopener"
                className="flex h-6 items-center rounded-md px-3 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-11">
                {label}
                <span className="sr-only"> (opens in a new tab)</span>
              </Link>
            ))}
          </nav>
        </SidebarFooter>
      </Sidebar>
    </aside>
  );
};

export default AppSidebar;
