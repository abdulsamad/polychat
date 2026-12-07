import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useUser } from '@clerk/react-router';
import { useSetAtom } from 'jotai';
import { toast } from 'sonner';

import { POLYCHAT_APP_NAME } from 'utils';
import {
  byokProviderRequestAtom,
  userSettingsOpenAtom,
  userSettingsScrollTargetAtom,
} from '@/store';
import {
  isVaultUnlocked,
  saveProviderKey,
  setSessionProviderKey,
  whenSessionRestored,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { finishOpenRouterSignIn, startOpenRouterSignIn } from '@/utils/openrouter-auth';
import { noindexMeta } from '@/utils/seo';
import { BrandLogo } from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

export const meta = () => noindexMeta(`Connecting OpenRouter | ${POLYCHAT_APP_NAME}`);

/**
 * Where OpenRouter sends people back after they sign in. It trades the code for their key, keeps
 * the key in this browser, and returns them to Settings on the page they left.
 */
const ConnectOpenRouter = () => {
  const navigate = useNavigate();
  const { isLoaded, user } = useUser();
  const setProviderRequest = useSetAtom(byokProviderRequestAtom);
  const setScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const setSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const [failure, setFailure] = useState<{ error: string; returnTo: string } | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const hasStarted = useRef(false);

  useEffect(() => {
    // The key belongs to whoever is signed in here, so wait until that is known.
    if (!isLoaded || hasStarted.current) return;
    hasStarted.current = true;
    const accountId = user?.id ?? getAnonymousWorkspaceAccount();

    void (async () => {
      const result = await finishOpenRouterSignIn(window.location.search);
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

      toast.success('OpenRouter connected', {
        description: saved
          ? 'Saved on this device.'
          : 'Active for this session. Save it to keep it.',
      });
      setProviderRequest('openrouter');
      setScrollTarget('byok');
      setSettingsOpen(true);
      void navigate(result.returnTo, { replace: true });
    })();
  }, [isLoaded, navigate, setProviderRequest, setScrollTarget, setSettingsOpen, user?.id]);

  const handleRetry = async () => {
    if (!failure) return;
    setIsRetrying(true);
    try {
      await startOpenRouterSignIn(failure.returnTo);
    } catch {
      setIsRetrying(false);
      toast.error("Couldn't open OpenRouter.");
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="grid w-full max-w-sm justify-items-center gap-4 text-center">
        <BrandLogo brand="openrouter" className="size-10" />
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
                disabled={isRetrying}
                onClick={() => void handleRetry()}>
                {isRetrying ? <Spinner aria-hidden="true" /> : null}
                Try again
              </Button>
              <Button asChild variant="ghost">
                <Link to={failure.returnTo} replace>
                  Back to {POLYCHAT_APP_NAME}
                </Link>
              </Button>
            </div>
          </>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden="true" />
            Connecting OpenRouter...
          </p>
        )}
      </div>
    </div>
  );
};

export default ConnectOpenRouter;
