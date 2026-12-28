import { useEffect, useState, useSyncExternalStore } from 'react';
import { useClerk } from '@clerk/react-router';

import { Button } from '@/components/ui/button';
import Loading from '@/loading';

/** A short drop-out isn't worth a message. */
const SHOW_AFTER_MS = 1000;
const RELOAD_AFTER_MS = 1000;

const onConnectionChange = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** Shown until sign-in has loaded and the chats have been read. Says so when sign-in can't load. */
const WorkspaceLoading = ({ className }: { className?: string }) => {
  const clerk = useClerk();
  const isOffline = useSyncExternalStore(
    onConnectionChange,
    () => !navigator.onLine,
    () => false
  );
  const [isOfflineShown, setIsOfflineShown] = useState(false);

  useEffect(() => {
    if (!isOffline) return;
    const timer = setTimeout(() => setIsOfflineShown(true), SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setIsOfflineShown(false);
    };
  }, [isOffline]);

  useEffect(() => {
    // Clerk tries for a few seconds and then never again. No chat is open yet, so nothing is lost.
    // Not at once: the connection may go again, and a reload would undo a page change under way.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reloadSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (navigator.onLine && !clerk.loaded) window.location.reload();
      }, RELOAD_AFTER_MS);
    };
    window.addEventListener('online', reloadSoon);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', reloadSoon);
    };
  }, [clerk]);

  if (!clerk.loaded && isOfflineShown) {
    return (
      <Loading
        className={className}
        notice="You're offline. Your chats are still in this browser and will open when you're back online."
      />
    );
  }
  // Only a press reloads here: doing it unasked would go on for as long as Clerk can't be reached.
  if (!clerk.loaded && !isOffline && clerk.status === 'error') {
    return (
      <Loading
        className={className}
        notice="PolyChat can't connect right now. Check your connection, then try again."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full pointer-coarse:h-11"
            onClick={() => window.location.reload()}>
            Try again
          </Button>
        }
      />
    );
  }
  return <Loading className={className} />;
};

export default WorkspaceLoading;
