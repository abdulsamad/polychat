import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/utils';

interface NavBarProps extends ComponentProps<'nav'> {
  start: ReactNode;
  center: ReactNode;
}

/** The bar at the top, for the app and for the picture of it that shows first (AppShell). */
const NavBar = ({ start, center, children, className, ...props }: NavBarProps) => (
  <nav
    className={cn(
      'app-nav relative flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] w-full shrink-0 items-center justify-between gap-2 border-b border-(--glass-line) bg-(--glass-bar) px-3 pt-[calc(0.25rem+env(safe-area-inset-top,0px))] pb-1 sm:px-4',
      className
    )}
    {...props}>
    {start}
    {/* As wide as the buttons beside it leave it. */}
    <div className="absolute inset-x-0 mx-auto flex w-fit max-w-[calc(100%-7.5rem)]">{center}</div>
    {children}
  </nav>
);

export default NavBar;
