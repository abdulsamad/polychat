import { useEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { WifiOffIcon } from 'lucide-react';

import { compareHasOllamaAtom, threadAtom } from '@/store';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth, useSignInRetry } from '@/hooks/useAccount';
import { useIsOffline } from '@/hooks/useIsOffline';

/** A short drop-out isn't worth a notice, nor a short return worth taking it away: both move the chat. */
const CHANGE_AFTER_MS = 1000;
/** As the connection returns, sign-in seems out of reach until it is asked again, a moment later. */
const SWAP_AFTER_MS = 100;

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
/** Ollama runs on this device, so someone who picked it can go on. */
const OLLAMA_OFFLINE_TEXT =
  "Ollama still works on this device. Online models can't reply until you're back.";

/** Stays under the navbar for as long as models can't be reached, over chats that can still be read. */
const ConnectionNotice = () => {
  // Without an account to open, the page says so itself (`WorkspaceLoading`).
  const { isLoaded } = useAuth();
  const isOffline = useIsOffline();
  const { hasFailed, isRetrying, isStuck, retry } = useSignInRetry();
  const isOllamaChat = useAtomValue(threadAtom)?.settings.modelProvider === 'ollama';
  const hasOllama = useAtomValue(compareHasOllamaAtom) ?? isOllamaChat;
  const [wasPressed, setWasPressed] = useState(false);
  const [hasRetried, setHasRetried] = useState(false);
  const [isShown, setIsShown] = useState(false);
  const [lastProblem, setLastProblem] = useState<Problem>();
  const noticeRef = useRef<HTMLDivElement>(null);
  const wasKeyboardRef = useRef(false);

  let problem: Problem | undefined;
  if (isLoaded && isOffline) problem = 'offline';
  // Asked again by itself as the connection comes back, sign-in may well load: nothing to say yet.
  else if (hasFailed && (!isRetrying || wasPressed)) problem = 'unreachable';

  // One reason takes the place of another in the same notice.
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => {
      setLastProblem(problem);
      setWasPressed(false);
      setHasRetried(false);
    }, SWAP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [problem]);

  const hasProblem = Boolean(problem);
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsShown(hasProblem);
      if (hasProblem) return;
      setWasPressed(false);
      setHasRetried(false);
    }, CHANGE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [hasProblem]);

  // Once sign-in is back the button is gone, and focus with it.
  useEffect(() => {
    if (problem === 'unreachable' || !wasKeyboardRef.current) return;
    wasKeyboardRef.current = false;
    if (!problem && document.activeElement === document.body) {
      document.querySelector<HTMLElement>('.composer-editor')?.focus();
    }
  }, [problem]);

  const kind = isShown ? lastProblem : undefined;
  const isVisible = Boolean(kind);

  // Toasts open below it, or they would cover its button.
  useEffect(() => {
    const notice = noticeRef.current;
    if (!isVisible || !notice) return;
    const { style } = document.documentElement;
    const observer = new ResizeObserver(() =>
      style.setProperty('--notice-height', `${notice.offsetHeight}px`)
    );
    observer.observe(notice);
    return () => {
      observer.disconnect();
      style.removeProperty('--notice-height');
    };
  }, [isVisible]);

  const shown = kind && {
    ...NOTICES[kind],
    ...(kind === 'offline' && hasOllama && { text: OLLAMA_OFFLINE_TEXT }),
    ...(kind === 'unreachable' &&
      (hasRetried || isStuck) && { title: "Sign-in still can't be reached" }),
  };

  return (
    <>
      {/* Always mounted, so the notice is announced. */}
      <p role="status" className="sr-only">
        {shown &&
          (isRetrying && wasPressed ? 'Trying sign-in again.' : `${shown.title}. ${shown.text}`)}
      </p>
      {shown && (
        <Alert
          ref={noticeRef}
          role={undefined}
          className="flex max-h-[30dvh] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 overflow-y-auto rounded-none border-x-0 border-t-0 bg-muted/60 py-2.5 sm:flex-nowrap">
          <div className="flex min-w-0 flex-1 basis-64 gap-3">
            <WifiOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
              <AlertTitle className="mb-0.5 leading-5">{shown.title}</AlertTitle>
              <AlertDescription className="text-xs leading-4 text-muted-foreground">
                {shown.text}
              </AlertDescription>
            </div>
          </div>
          {problem && kind === 'unreachable' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={isRetrying}
              className="ml-7 h-8 min-w-24 shrink-0 rounded-full sm:ml-auto pointer-coarse:h-11"
              onClick={async (event) => {
                if (isRetrying) return;
                wasKeyboardRef.current = event.detail === 0;
                setWasPressed(true);
                await retry();
                setHasRetried(true);
              }}>
              {isStuck ? 'Reload' : isRetrying ? 'Trying...' : 'Try again'}
            </Button>
          )}
        </Alert>
      )}
    </>
  );
};

export default ConnectionNotice;
