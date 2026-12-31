import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useIsSignInPending, useUser } from '@/hooks/useAccount';
import { useSetAtom } from 'jotai';
import { toast } from 'sonner';

import { POLYCHAT_APP_NAME } from 'utils';
import { byokProviderRequestAtom, userSettingsScrollTargetAtom } from '@/store';
import {
  isVaultUnlocked,
  saveProviderKey,
  setSessionProviderKey,
  whenSessionRestored,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount, markStartedToastAsSeen } from '@/utils/storage';
import { finishOpenRouterSignIn, startOpenRouterSignIn } from '@/utils/openrouter-auth';
import { noindexMeta } from '@/utils/seo';
import { BrandLogo } from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { withPanel } from '@/utils/url-panels';

export const meta = () => noindexMeta(`Connecting OpenRouter | ${POLYCHAT_APP_NAME}`);

/**
 * Where OpenRouter sends people back after they sign in. It trades the code for their key, keeps
 * the key in this browser, and returns them to Settings on the page they left.
 */
const ConnectOpenRouter = () => {
  const navigate = useNavigate();
  const { isLoaded, user } = useUser();
  const isSignInPending = useIsSignInPending();
  const setProviderRequest = useSetAtom(byokProviderRequestAtom);
  const setScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const [failure, setFailure] = useState<{ error: string; returnTo: string } | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const hasStarted = useRef(false);
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();

  /** Back to the page the person left, with Settings open at the keys. */
  const returnToSettings = (returnTo: string) => {
    setProviderRequest('openrouter');
    setScrollTarget('byok');
    void navigate(withPanel(returnTo, 'settings', 'byok'), { replace: true });
  };

  useEffect(() => {
    // The key goes only to the account that started the sign-in, so wait until Clerk has named it.
    if (!isLoaded || isSignInPending || hasStarted.current) return;
    hasStarted.current = true;

    void (async () => {
      const result = await finishOpenRouterSignIn(window.location.search, accountId);
      if ('error' in result) {
        setFailure(result);
        return;
      }
      await whenSessionRestored();
      let saved = false;
      if (isVaultUnlocked(accountId)) {
        try {
          await saveProviderKey(accountId, 'openrouter', result.key);
          saved = true;
        } catch {
          // Still usable now; Settings offers to save it.
        }
      }
      if (!saved) setSessionProviderKey(accountId, 'openrouter', result.key);

      // They have a provider now, so the "add a provider key" nudge no longer applies.
      void markStartedToastAsSeen(accountId).catch(() => {});

      // Settings shows what to do next when it is not saved, so the toast only confirms.
      toast.success('OpenRouter connected', saved ? { description: 'Saved on this device.' } : {});
      returnToSettings(result.returnTo);
    })();
    // Runs once, when the account is known (hasStarted); returnToSettings only sets atoms.
  }, [isLoaded, isSignInPending, accountId]);

  // Going back from OpenRouter can restore this page from the back/forward cache, mid-press.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsRetrying(false);
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  // The route's title still says it is connecting.
  useEffect(() => {
    if (failure) document.title = `Couldn't connect OpenRouter | ${POLYCHAT_APP_NAME}`;
  }, [failure]);

  const handleRetry = async () => {
    if (!failure || isRetrying) return;
    setIsRetrying(true);
    try {
      await startOpenRouterSignIn(failure.returnTo, accountId);
    } catch {
      setIsRetrying(false);
      toast.error("Couldn't open OpenRouter. Try again.");
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="grid w-full max-w-sm justify-items-center gap-4 text-center">
        {/* Both marks, side by side, so it is clear this is PolyChat finishing the connection. */}
        <div className="flex items-center gap-5" aria-hidden="true">
          <img src="/144x144.png" alt="" width={40} height={40} className="size-10" />
          <BrandLogo brand="openrouter" className="size-10" />
        </div>
        {failure ? (
          <>
            <div className="grid gap-1.5" role="alert">
              <h1 className="text-lg font-semibold">Couldn't connect OpenRouter</h1>
              <p className="text-sm text-muted-foreground">{failure.error}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                className="active:scale-[0.97]"
                aria-busy={isRetrying}
                onClick={() => void handleRetry()}>
                {isRetrying ? <Spinner aria-hidden="true" /> : null}
                Try again
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => returnToSettings(failure.returnTo)}>
                Back to {POLYCHAT_APP_NAME}
              </Button>
            </div>
          </>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden="true" />
            Connecting OpenRouter to {POLYCHAT_APP_NAME}...
          </p>
        )}
      </div>
    </main>
  );
};

export default ConnectOpenRouter;
