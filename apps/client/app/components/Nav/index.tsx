import { useMatch } from 'react-router';

import { SidebarTrigger } from '@/components/ui/sidebar';
import Wordmark from '@/components/Wordmark';

import IncognitoToggle from './IncognitoToggle';
import SettingsDropdown from './SettingsDropdown';

const Nav = () => {
  // Thread settings act on the selected thread, which the other pages do not use.
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));
  const isProjectRoute = Boolean(useMatch('/project/:projectId'));

  return (
    <>
      <nav className="app-nav relative flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] w-full shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/90 px-3 pt-[calc(0.25rem+env(safe-area-inset-top,0px))] pb-1 backdrop-blur-sm sm:px-4">
        <SidebarTrigger />
        <div className="absolute left-1/2 -translate-x-1/2">
          <Wordmark />
        </div>
        {!isCompareRoute && !isMovieRoute && !isProjectRoute && (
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
