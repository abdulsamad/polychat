import { Columns3Icon, LogInIcon, PlusIcon, SettingsIcon } from 'lucide-react';

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import SkeletonBar from '@/components/SkeletonBar';
import { cn } from '@/utils';

// Shared by the sidebar and by the picture of it that shows until the app's code is here (AppShell).

export const ROW =
  'rounded-xl transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:active:scale-100 data-[active=true]:bg-accent data-[active=true]:hover:bg-accent pointer-coarse:h-11';

export const NewChatLabel = () => (
  <>
    <span className="-my-1 -ml-1 grid size-6 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
      <PlusIcon className="icon-move size-4 pointed:rotate-90" />
    </span>
    <span>New chat</span>
  </>
);

export const CompareLabel = () => (
  <>
    {/* Lines the label up with New chat's. */}
    <Columns3Icon className="move-columns mr-1" />
    <span>Compare models</span>
  </>
);

export const SettingsLabel = () => (
  <>
    <SettingsIcon className="icon-move pointed:rotate-30" />
    <span>Settings</span>
  </>
);

export const SignInLabel = () => (
  <>
    <LogInIcon className="move-enter" />
    <span>Sign in</span>
  </>
);

/** The account's picture, name and address while they aren't known. */
export const AccountSkeleton = () => (
  <>
    <SkeletonBar className="size-8 shrink-0 rounded-lg" />
    <span className="grid flex-1 gap-1.5" aria-hidden="true">
      <SkeletonBar className="h-3 w-24" />
      <SkeletonBar className="h-2.5 w-36" />
    </span>
  </>
);

const WIDTHS = ['w-4/5', 'w-3/5', 'w-11/12', 'w-2/3', 'w-3/4', 'w-1/2', 'w-5/6'];

/**
 * In place of the chats until they have been read. Without its rows (`hidden`) for someone signed out,
 * who mostly has only the closed Examples.
 */
export const ChatListSkeleton = ({ rowsClassName }: { rowsClassName?: string }) => (
  <SidebarGroup aria-hidden="true">
    <div className="flex h-8 items-center px-2 pointer-coarse:h-9">
      <SkeletonBar className="h-2.5 w-14" />
    </div>
    <SidebarGroupContent className={rowsClassName}>
      <SidebarMenu>
        {WIDTHS.map((width) => (
          <SidebarMenuItem key={width} className="flex h-8 items-center px-2 pointer-coarse:h-11">
            <SkeletonBar className={cn('h-3', width)} />
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
);
