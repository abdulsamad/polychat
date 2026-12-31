import { Settings2Icon } from 'lucide-react';

import ChatPlaceholder, { ComposerSkeleton, SignInSkeleton } from '@/components/ChatPlaceholder';
import {
  AccountSkeleton,
  ChatListSkeleton,
  CompareLabel,
  NewChatLabel,
  ROW,
  SettingsLabel,
  SignInLabel,
} from '@/components/AppSidebar/rows';
import NavBar from '@/components/Nav/NavBar';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import Wordmark from '@/components/Wordmark';
import Loading from '@/loading';
import { cn } from '@/utils';
import { MARK_SIGNED_OUT } from '@/utils/offline-account';

/**
 * Every address is served the same HTML, so this names the kind of page before anything is painted:
 * `plain` has no sidebar or navbar (`routes.ts`), and `app` no message box, as on Page not found,
 * which any deeper address gets.
 */
const NAME_PAGE = `document.documentElement.dataset.page=/^\\/(privacy|terms|connect)(\\/|$)/.test(location.pathname)?'plain':/^\\/((compare|project|movie)(\\/|$)|[^/]+\\/.)/.test(location.pathname)?'app':'chat'`;

/**
 * A picture of the app, written into index.html at build time, so the sidebar, navbar and message box
 * are there before any code has run. The app's own take its place, so nothing in it can be pressed.
 */
const AppShell = () => (
  <>
    <script dangerouslySetInnerHTML={{ __html: `${NAME_PAGE};${MARK_SIGNED_OUT}` }} />
    <div className="hidden in-data-[page=plain]:block">
      <Loading />
    </div>
    <SidebarProvider className="page-glow in-data-[page=plain]:hidden">
      <aside inert>
        <Sidebar>
          <SidebarHeader className="border-b border-sidebar-border py-3">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton className={cn(ROW, 'h-9 font-medium')}>
                  <NewChatLabel />
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton className={cn(ROW, 'h-9')}>
                  <CompareLabel />
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent className="gap-0 overflow-hidden">
            <div className="shrink-0 px-2 pt-2 pb-1">
              <h2 className="flex h-9 items-center px-2 text-sm font-semibold pointer-coarse:h-11">
                Chats
              </h2>
            </div>
            <ChatListSkeleton rowsClassName="in-data-[account=out]:hidden" />
          </SidebarContent>
          <SidebarFooter className="border-t border-sidebar-border pt-3">
            <div className="flex h-12 items-center gap-2 p-2 in-data-[account=out]:hidden">
              <AccountSkeleton />
            </div>
            <SidebarMenu className="hidden in-data-[account=out]:flex">
              <SidebarMenuItem>
                <SidebarMenuButton className={ROW}>
                  <SettingsLabel />
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton className={ROW}>
                  <SignInLabel />
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            <div className="-my-1 h-6 pointer-coarse:h-11" />
          </SidebarFooter>
        </Sidebar>
      </aside>
      <main className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden pr-[env(safe-area-inset-right,0px)] pl-[env(safe-area-inset-left,0px)]">
        <NavBar inert start={<SidebarTrigger />} center={<Wordmark />}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto in-data-[page=app]:hidden">
            <Settings2Icon className="size-[18px]" />
          </Button>
        </NavBar>
        <div className="min-h-0 min-w-0 flex-1">
          <ChatPlaceholder
            boxClassName="in-data-[page=app]:hidden"
            box={
              <>
                <ComposerSkeleton className="in-data-[account=out]:hidden" />
                <SignInSkeleton className="hidden in-data-[account=out]:block" />
              </>
            }
          />
        </div>
      </main>
    </SidebarProvider>
  </>
);

export default AppShell;
