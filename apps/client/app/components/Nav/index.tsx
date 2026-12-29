import { useAtomValue } from 'jotai';
import { useMatch } from 'react-router';

import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import UsagePill from '@/components/Usage/UsagePill';
import Wordmark from '@/components/Wordmark';
import { unseenRepliesAtom } from '@/store';

import IncognitoToggle from './IncognitoToggle';
import SettingsDropdown from './SettingsDropdown';

/** The sidebar marks chats with a new reply. While it is hidden, its button says there are some. */
const SidebarButton = () => {
  const { isMobile, open } = useSidebar();
  const unseen = Object.values(useAtomValue(unseenRepliesAtom));
  const ready = unseen.filter((ended) => ended === 'ready').length;
  const failed = unseen.length - ready;
  return (
    <div className="relative flex">
      <SidebarTrigger />
      {unseen.length > 0 && (isMobile || !open) && (
        <span
          aria-hidden="true"
          // On the icon's corner: the button around it is larger on touch screens.
          className="pointer-events-none absolute top-[calc(50%-0.75rem)] left-[calc(50%+0.25rem)] size-2 rounded-full bg-primary ring-2 ring-background"
        />
      )}
      {/* Always mounted, so a reply that ends is announced. */}
      <p role="status" className="sr-only">
        {[
          ready && (ready === 1 ? 'New reply in another chat.' : `New replies in ${ready} chats.`),
          failed &&
            (failed === 1
              ? 'A reply failed in another chat.'
              : `Replies failed in ${failed} chats.`),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
    </div>
  );
};

const Nav = () => {
  // Thread settings act on the selected thread, which the other pages do not use.
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));
  const isProjectRoute = Boolean(useMatch('/project/:projectId'));
  const isChat = !isCompareRoute && !isMovieRoute && !isProjectRoute;

  return (
    <nav className="app-nav relative flex h-[calc(3.5rem+env(safe-area-inset-top,0px))] w-full shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/90 px-3 pt-[calc(0.25rem+env(safe-area-inset-top,0px))] pb-1 backdrop-blur-sm sm:px-4">
      <SidebarButton />
      {/* As wide as the buttons beside it leave it. */}
      <div className="absolute inset-x-0 mx-auto flex w-fit max-w-[calc(100%-7.5rem)]">
        {isChat ? (
          <UsagePill>
            <Wordmark />
          </UsagePill>
        ) : (
          <Wordmark />
        )}
      </div>
      {isChat && (
        <div className="ml-auto flex items-center gap-1">
          <IncognitoToggle />
          <SettingsDropdown />
        </div>
      )}
    </nav>
  );
};

export default Nav;
