import { useEffect } from 'react';
import { useClerk } from '@clerk/react-router';

import ChatPlaceholder, { ComposerSkeleton, SignInSkeleton } from '@/components/ChatPlaceholder';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAccount';
import { useConnectionProblem } from '@/hooks/useConnectionProblem';
import Loading from '@/loading';

/** The connection may go again, and a reload would undo a page change under way. */
const RELOAD_AFTER_MS = 1000;

/**
 * Shown until it is known whose chats to open and they have been read. Says so when sign-in can't load.
 * `isChat` keeps the place of the message box, as on the page that shows first (AppShell).
 */
const WorkspaceLoading = ({ isChat = false }: { isChat?: boolean }) => {
  const clerk = useClerk();
  const { isLoaded, isSignedIn } = useAuth();
  const { problem, isBackOnline } = useConnectionProblem();

  useEffect(() => {
    if (!isBackOnline) return;
    // Clerk tries for a few seconds and then never again. No chat is open yet, so nothing is lost.
    const timer = setTimeout(() => {
      if (!clerk.loaded) window.location.reload();
    }, RELOAD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [clerk, isBackOnline]);

  if (problem === 'offline') {
    return (
      <Loading
        className="h-full"
        notice="You're offline. PolyChat will open when you're back online. Anything saved in this browser is still here."
      />
    );
  }
  // Only a press reloads here: doing it unasked would go on for as long as Clerk can't be reached.
  if (problem === 'unreachable') {
    return (
      <Loading
        className="h-full"
        notice="PolyChat can't connect right now. Check your connection, then try again."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 rounded-full pointer-coarse:h-11"
            onClick={() => window.location.reload()}>
            Try again
          </Button>
        }
      />
    );
  }
  if (!isChat) return <Loading className="h-full" />;
  return (
    <ChatPlaceholder box={isLoaded && !isSignedIn ? <SignInSkeleton /> : <ComposerSkeleton />} />
  );
};

export default WorkspaceLoading;
