import { useMatch } from 'react-router';

import { SidebarTrigger } from '@/components/ui/sidebar';
import { useIsLegalPage } from '@/hooks/useIsLegalPage';

import IncognitoToggle from './IncognitoToggle';
import SettingsDropdown from './SettingsDropdown';

const Nav = () => {
  // Thread settings act on the selected thread, which the other pages do not use.
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));
  const isLegalPage = useIsLegalPage();

  return (
    <>
      <nav className="app-nav relative flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] w-full shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/90 px-3 pt-[calc(0.25rem+env(safe-area-inset-top,0px))] pb-1 backdrop-blur-sm sm:px-4">
        <SidebarTrigger />
        {/* The wordmark, not a heading: each page names itself in its own h1. */}
        <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-2 text-lg leading-6 font-semibold tracking-tight text-foreground lg:text-xl">
          <img src="/polychat-navbar.png" alt="" className="size-7" aria-hidden="true" />
          <span>
            <span className="font-mono text-(--color-primary)">Poly</span>Chat
          </span>
        </div>
        {!isCompareRoute && !isMovieRoute && !isLegalPage && (
          <div className="ml-auto flex items-center gap-1">
            <IncognitoToggle />
            <SettingsDropdown />
          </div>
        )}
      </nav>
    </>
  );
};

export default Nav;
