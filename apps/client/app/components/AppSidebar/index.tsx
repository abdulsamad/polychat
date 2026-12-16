import { useCallback } from 'react';
import { flushSync } from 'react-dom';
import { NavLink, useMatch, useNavigate } from 'react-router';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  LogInIcon,
  LogOutIcon,
  PlusIcon,
  UserRoundPenIcon,
  ArrowUpRightIcon,
  ChevronDown,
  Columns3Icon,
  HatGlassesIcon,
  SettingsIcon,
} from 'lucide-react';
import { useClerk, useAuth, useUser } from '@clerk/react-router';
import { toast } from 'sonner';

import {
  hasMessagesAtom,
  resetChatQueueAtom,
  threadAtom,
  userSettingsOpenAtom,
  waitForPersistence,
} from '@/store';
import { getName } from '@/utils';
import { setActiveAccount } from '@/utils/byok-vault';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { useThreadForks } from '@/hooks/useThreadForks';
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

import ThreadsList from './ThreadsList';
import UserSettingsDialog from './UserSettingsDialog';

const AppSidebar = () => {
  const hasMessages = useAtomValue(hasMessagesAtom);
  const [isUserSettingsOpen, setIsUserSettingsOpen] = useAtom(userSettingsOpenAtom);
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const isIncognito = Boolean(useAtomValue(threadAtom)?.metadata.incognito);
  const { startIncognitoChat } = useThreadForks();

  const navigate = useNavigate();
  const clerk = useClerk();
  const { user } = useUser();
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { setOpenMobile, isMobile } = useSidebar();
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));

  const addNewChat = useCallback(() => {
    setOpenMobile(false);

    if (!hasMessages && !isIncognito && !isCompareRoute && !isMovieRoute) {
      toast.info('You are already in a new chat. Start typing your message!', {
        dismissible: true,
        closeButton: true,
      });
      return;
    }

    navigate('/');
  }, [hasMessages, isCompareRoute, isIncognito, isMovieRoute, navigate, setOpenMobile]);

  const addIncognitoChat = useCallback(() => {
    setOpenMobile(false);

    if (isIncognito && !hasMessages && !isCompareRoute && !isMovieRoute) {
      toast.info('You are already in a new incognito chat.', {
        dismissible: true,
        closeButton: true,
      });
      return;
    }

    void startIncognitoChat();
  }, [hasMessages, isCompareRoute, isIncognito, isMovieRoute, setOpenMobile, startIncognitoChat]);

  // On phones the sidebar sheet closes first, so Settings never opens on top of it.
  const openSettings = useCallback(() => {
    setOpenMobile(false);
    setIsUserSettingsOpen(true);
  }, [setIsUserSettingsOpen, setOpenMobile]);

  return (
    <aside>
      <UserSettingsDialog open={isUserSettingsOpen} onOpenChange={setIsUserSettingsOpen} />
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <div className="mt-5 flex gap-2">
                <Button
                  variant="default"
                  className="min-w-0 flex-1 bg-primary text-primary-foreground shadow-md transition-[color,box-shadow] hover:bg-primary/90 hover:shadow-lg"
                  onClick={addNewChat}>
                  <PlusIcon className="mr-2" />
                  New Chat
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  title="New incognito chat"
                  onClick={addIncognitoChat}>
                  <HatGlassesIcon />
                  <span className="sr-only">New incognito chat</span>
                </Button>
              </div>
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
          <div className="h-full w-full flex flex-col justify-between overflow-x-hidden overflow-y-auto box-border">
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
