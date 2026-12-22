import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { NavLink, useLocation, useMatch, useNavigate, useNavigationType } from 'react-router';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  LogInIcon,
  LogOutIcon,
  PlusIcon,
  UserRoundPenIcon,
  ArrowUpRightIcon,
  ChevronDown,
  Columns3Icon,
  SettingsIcon,
} from 'lucide-react';
import { useClerk, useAuth, useUser } from '@clerk/react-router';

import {
  hasMessagesAtom,
  resetChatQueueAtom,
  threadAtom,
  threadSettingsOpenAtom,
  waitForPersistence,
} from '@/store';
import { getName } from '@/utils';
import { setActiveAccount } from '@/utils/byok-vault';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import useFileDrop, { describeFiles, type FileDrag, type FileDropState } from '@/hooks/useFileDrop';
import { useThreadImport } from '@/hooks/useThreadImport';
import { Button } from '@/components/ui/button';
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
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

import FileDropOverlay from '@/components/Input/FileDropOverlay';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

import ThreadsList from './ThreadsList';
import UserSettingsDialog from './UserSettingsDialog';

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
  const isIncognito = Boolean(useAtomValue(threadAtom)?.metadata.incognito);

  const navigate = useNavigate();
  const clerk = useClerk();
  const { user } = useUser();
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { setOpenMobile, isMobile } = useSidebar();
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));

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
  const isInNewChat = !hasMessages && !isIncognito && !isCompareRoute && !isMovieRoute;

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
          <SidebarMenu>
            <SidebarMenuItem>
              <Button
                variant="default"
                className="mt-5 w-full bg-primary text-primary-foreground shadow-md transition-[color,box-shadow] hover:bg-primary/90 hover:shadow-lg"
                aria-current={isInNewChat ? 'page' : undefined}
                onClick={addNewChat}>
                <PlusIcon className="mr-2" />
                New Chat
              </Button>
            </SidebarMenuItem>
            <SidebarMenuItem className="mt-1">
              <SidebarMenuButton asChild isActive={isCompareRoute} className="h-9">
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
                  <Columns3Icon />
                  <span>Compare models</span>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <div className="flex h-full min-h-0 w-full flex-col overflow-x-hidden">
            <ThreadsList />
          </div>
        </SidebarContent>
        <SidebarFooter className="px-2 py-4">
          <SidebarMenu>
            {/* Signed out there is no account to show, so its two actions sit in plain view.
                Nothing until Clerk knows which, so a signed-in visitor never sees "Sign in". */}
            {!isLoaded ? null : isSignedIn ? (
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group/sidebar-footer">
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
                      <ChevronDown className="ml-auto size-4 transition-transform duration-300 ease-in-out group-data-[state=open]/sidebar-footer:rotate-180" />
                    </SidebarMenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
                    side={isMobile ? 'bottom' : 'right'}
                    align="end"
                    sideOffset={4}>
                    <DropdownMenuLabel className="p-0 font-normal">
                      <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                        <Avatar className="h-8 w-8 rounded-lg">
                          <AvatarImage
                            src={user?.imageUrl || '/user.svg'}
                            alt={user?.fullName || 'User'}
                          />
                          <AvatarFallback className="rounded-lg">U</AvatarFallback>
                        </Avatar>
                        <div className="grid flex-1 text-left text-sm leading-tight">
                          <span className="truncate font-semibold">{getName(user)}</span>
                          <span className="truncate text-xs">
                            {user?.emailAddresses[0].emailAddress}
                          </span>
                        </div>
                      </div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem className="cursor-pointer" onClick={openSettings}>
                        <SettingsIcon className="mr-2 size-4" />
                        Settings
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="cursor-pointer"
                        onClick={clerk.redirectToUserProfile}>
                        <UserRoundPenIcon className="size-4 mr-2" />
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
                  <SidebarMenuButton onClick={openSettings}>
                    <SettingsIcon />
                    <span>Settings</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton onClick={() => void clerk.redirectToSignIn()}>
                    <LogInIcon />
                    <span>Sign in</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
    </aside>
  );
};

export default AppSidebar;
