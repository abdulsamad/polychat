import { useEffect, useState, useSyncExternalStore } from 'react';
import { useClerk } from '@clerk/react-router';

import { Button } from '@/components/ui/button';
import Loading from '@/loading';

/** A short drop-out isn't worth a message. */
const SHOW_AFTER_MS = 1000;
/** The connection may go again, and a reload would undo a page change under way. */
const RELOAD_AFTER_MS = 1000;

const onConnectionChange = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** Whether this screen was offline since the page loaded. Kept here, as each page has its own screen. */
let wasOffline = false;

/** Shown until sign-in has loaded and the chats have been read. Says so when sign-in can't load. */
const WorkspaceLoading = () => {
  const clerk = useClerk();
  const isOffline = useSyncExternalStore(
    onConnectionChange,
    () => !navigator.onLine,
    () => false
  );
  const hasFailed = !clerk.loaded && clerk.status === 'error';
  // At once when Clerk has given up, as after a change of page.
  const [isOfflineShown, setIsOfflineShown] = useState(isOffline && hasFailed);

  useEffect(() => {
    if (isOffline) {
      wasOffline = true;
      const timer = setTimeout(() => setIsOfflineShown(true), SHOW_AFTER_MS);
      return () => {
        clearTimeout(timer);
        setIsOfflineShown(false);
      };
    }
    if (!wasOffline) return;
    // Clerk tries for a few seconds and then never again. No chat is open yet, so nothing is lost.
    const timer = setTimeout(() => {
      if (!clerk.loaded) window.location.reload();
    }, RELOAD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [clerk, isOffline]);

  if (!clerk.loaded && isOffline && isOfflineShown) {
    return (
      <Loading
        className="h-full"
        notice="You're offline. PolyChat will open when you're back online. Anything saved in this browser is still here."
      />
    );
  }
  // Only a press reloads here: doing it unasked would go on for as long as Clerk can't be reached.
  if (hasFailed && !isOffline && !wasOffline) {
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
  return <Loading className="h-full" />;
};

export default WorkspaceLoading;
