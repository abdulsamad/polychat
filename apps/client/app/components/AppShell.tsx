import { Settings2Icon } from 'lucide-react';

import ChatPlaceholder from '@/components/ChatPlaceholder';
import {
  AccountNameSkeleton,
  ChatListSkeleton,
  CompareLabel,
  NewChatLabel,
  ROW,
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
import { Skeleton } from '@/components/ui/skeleton';
import Wordmark from '@/components/Wordmark';
import Loading from '@/loading';
import { cn } from '@/utils';

/**
 * Every address is served the same HTML, so this names the kind of page before anything is painted:
 * `plain` has no sidebar or navbar (`routes.ts`), and `app` no message box.
 */
const NAME_PAGE = `document.documentElement.dataset.page=/^\\/(privacy|terms|connect)(\\/|$)/.test(location.pathname)?'plain':/^\\/(compare|project|movie)(\\/|$)/.test(location.pathname)?'app':'chat'`;

/**
 * A picture of the app, written into index.html at build time, so the sidebar, navbar and message box
 * are there before any code has run. The app's own take its place, so nothing in it can be pressed.
 */
const AppShell = () => (
  <>
    <script dangerouslySetInnerHTML={{ __html: NAME_PAGE }} />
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
            <ChatListSkeleton />
          </SidebarContent>
          <SidebarFooter className="border-t border-sidebar-border pt-3">
            <div className="flex h-12 items-center gap-2 p-2">
              <Skeleton className="size-8 rounded-lg motion-reduce:animate-none" />
              <AccountNameSkeleton />
            </div>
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
          <ChatPlaceholder composerClassName="in-data-[page=app]:hidden" />
        </div>
      </main>
    </SidebarProvider>
  </>
);

export default AppShell;
