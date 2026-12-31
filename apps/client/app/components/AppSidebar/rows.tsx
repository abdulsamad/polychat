import { Columns3Icon, PlusIcon } from 'lucide-react';

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';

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

/** The account's name and address while they aren't known. */
export const AccountNameSkeleton = () => (
  <span className="grid flex-1 gap-1.5" aria-hidden="true">
    <Skeleton className="h-3 w-24 motion-reduce:animate-none" />
    <Skeleton className="h-2.5 w-36 motion-reduce:animate-none" />
  </span>
);

const WIDTHS = ['w-4/5', 'w-3/5', 'w-11/12', 'w-2/3', 'w-3/4', 'w-1/2', 'w-5/6'];

/** In place of the chats until they have been read. */
export const ChatListSkeleton = () => (
  <SidebarGroup aria-hidden="true">
    <div className="flex h-8 items-center px-2 pointer-coarse:h-9">
      <Skeleton className="h-2.5 w-14 motion-reduce:animate-none" />
    </div>
    <SidebarGroupContent>
      <SidebarMenu>
        {WIDTHS.map((width) => (
          <SidebarMenuItem key={width} className="flex h-8 items-center px-2 pointer-coarse:h-11">
            <Skeleton className={`h-3 ${width} motion-reduce:animate-none`} />
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
);
