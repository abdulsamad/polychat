import { useEffect, useState } from 'react';
import { WifiOffIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth, useSignInRetry } from '@/hooks/useAccount';
import { useIsOffline } from '@/hooks/useIsOffline';

/** A short drop-out isn't worth a notice. */
const SHOW_AFTER_MS = 1000;

const NOTICES = {
  offline: {
    title: "You're offline",
    text: "You can read the chats saved in this browser. Online models can't reply until you're back.",
  },
  unreachable: {
    title: "Sign-in can't be reached",
    text: "You can read the chats saved in this browser and use your own keys. Free models can't reply.",
  },
};
type Problem = keyof typeof NOTICES;

/** Stays under the navbar for as long as models can't be reached, over chats that can still be read. */
const ConnectionNotice = () => {
  // Without an account to open, the page says so itself (`WorkspaceLoading`).
  const { isLoaded } = useAuth();
  const isOffline = useIsOffline();
  const { hasFailed, isRetrying, retry } = useSignInRetry();
  const [wasPressed, setWasPressed] = useState(false);
  const [shownProblem, setShownProblem] = useState<Problem>();

  let problem: Problem | undefined;
  if (isLoaded && isOffline) problem = 'offline';
  // Asked again by itself as the connection comes back, sign-in may well load: nothing to say yet.
  else if (hasFailed && (!isRetrying || wasPressed)) problem = 'unreachable';

  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setShownProblem(problem), SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setShownProblem(undefined);
      setWasPressed(false);
    };
  }, [problem]);

  const shown = problem && problem === shownProblem ? NOTICES[problem] : undefined;

  return (
    <>
      {/* Always mounted, so the notice is announced. */}
      <p role="status" className="sr-only">
        {shown && `${shown.title}. ${shown.text}`}
      </p>
      {shown && (
        <Alert
          role={undefined}
          className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-none border-x-0 border-t-0 bg-muted/60 py-2.5 sm:flex-nowrap">
          <div className="flex min-w-0 flex-1 basis-64 gap-3">
            <WifiOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
              <AlertTitle className="mb-0.5 leading-5">{shown.title}</AlertTitle>
              <AlertDescription className="text-xs leading-4 text-muted-foreground">
                {shown.text}
              </AlertDescription>
            </div>
          </div>
          {problem === 'unreachable' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={isRetrying}
              className="ml-7 h-8 shrink-0 rounded-full sm:ml-auto pointer-coarse:h-11"
              onClick={() => {
                setWasPressed(true);
                retry();
              }}>
              {isRetrying ? 'Trying...' : 'Try again'}
            </Button>
          )}
        </Alert>
      )}
    </>
  );
};

export default ConnectionNotice;
