import { MetaFunction, Outlet } from 'react-router';
import { useEffect, useState } from 'react';
import { Provider } from 'jotai';
import { ClerkProvider, useUser } from '@clerk/react-router';
import { KeyRound, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';

import { POLYCHAT_APP_DESCRIPTION, POLYCHAT_APP_NAME } from 'utils';

import type { Route } from './+types/root';
import ErrorBoundary from './error';
import Layout from './layout';
import Loading from './loading';

import './fonts.css';
import './app.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import {
  hasVault,
  isVaultUnlocked,
  resetVault,
  setActiveAccount,
  subscribeVault,
  unlockVault,
  hasDeviceUnlock,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { appStructuredData, pageMeta } from '@/utils/seo';

// The home page's tags. They are also the static HTML every path is first served with, and the
// fallback for routes without their own meta, such as chat threads: private, browser-only pages
// that point search engines back to the home page.
export const meta: MetaFunction = () => [
  ...pageMeta({
    title: `AI Chat App for Gemini, GPT, Claude and More | ${POLYCHAT_APP_NAME}`,
    description: POLYCHAT_APP_DESCRIPTION,
    path: '/',
  }),
  { 'script:ld+json': appStructuredData },
];

export const links: Route.LinksFunction = () => [
  // Inter is served from this site (fonts.css). Almost every page needs the Latin file first, so
  // it starts downloading with the HTML; the other scripts load only when a page uses them.
  {
    rel: 'preload',
    href: '/fonts/inter-v20/latin.woff2',
    as: 'font',
    type: 'font/woff2',
    crossOrigin: 'anonymous',
  },
  { rel: 'icon', href: '/favicon.ico' },
  { rel: 'manifest', href: '/manifest.webmanifest' },
];

export const HydrateFallback = Loading;

const App = ({}: Route.ComponentProps) => {
  return (
    <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}>
      <Provider>
        <VaultLifecycle />
        <Outlet />
        <VaultLockOverlay />
      </Provider>
    </ClerkProvider>
  );
};

const VaultLockOverlay = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [vaultExists, setVaultExists] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [resolvedVaultAccountId, setResolvedVaultAccountId] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [deviceUnlock, setDeviceUnlock] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      setIsChecking(true);
      const exists = await hasVault(accountId);
      const canUnlockWithDevice = exists && (await hasDeviceUnlock(accountId));
      if (cancelled) return;
      setVaultExists(exists);
      setDeviceUnlock(canUnlockWithDevice);
      setVaultUnlocked(isVaultUnlocked(accountId));
      setResolvedVaultAccountId(accountId);
      setIsChecking(false);
    };

    void refresh();
    return subscribeVault(() => void refresh());
  }, [accountId]);

  const handleUnlock = async () => {
    setIsUnlocking(true);
    try {
      await unlockVault(accountId, passphrase);
      setPassphrase('');
      setVaultUnlocked(true);
      toast.success('BYOK vault unlocked');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not unlock the BYOK vault.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleReset = async () => {
    if (
      !window.confirm('Reset the BYOK vault? Saved provider keys cannot be recovered.')
    ) {
      return;
    }

    await resetVault(accountId);
    setVaultExists(false);
    setVaultUnlocked(false);
    toast.success('BYOK vault reset');
  };

  if (
    resolvedVaultAccountId !== accountId ||
    !vaultExists ||
    vaultUnlocked
  ) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex min-h-dvh items-center justify-center overflow-y-auto bg-background/55 p-4 backdrop-blur-2xl supports-[backdrop-filter]:bg-background/35 sm:p-6"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="vault-lock-title"
      aria-describedby={deviceUnlock ? 'vault-lock-description' : undefined}>
      <div className="relative w-full max-w-md overflow-hidden rounded-[2rem] border border-border/70 bg-card/75 p-6 text-card-foreground shadow-[0_24px_100px_hsl(var(--foreground)/0.25)] backdrop-blur-3xl sm:p-8">
        <div className="pointer-events-none absolute -top-24 -right-16 size-48 rounded-full bg-primary/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 -left-16 size-56 rounded-full bg-accent/30 blur-3xl" />
        <div className="relative">
          <div className="mb-6 flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-background/55 shadow-inner backdrop-blur-xl">
            {isChecking ? (
              <Spinner className="size-5 text-primary" />
            ) : (
              <KeyRound className="size-5 text-primary" />
            )}
          </div>
          <h2 id="vault-lock-title" className="text-xl font-semibold tracking-tight">
            BYOK vault locked
          </h2>
          {deviceUnlock ? (
            <p id="vault-lock-description" className="mt-2 text-sm leading-6 text-muted-foreground">
              Unlock with your device. Your passphrase is available as a backup.
            </p>
          ) : null}
          {isChecking ? (
            <p className="mt-6 text-sm text-muted-foreground">Checking your saved keys...</p>
          ) : (
            <form
              className="mt-6 grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void handleUnlock();
              }}>
              <Input
                type="password"
                autoFocus
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                placeholder="Vault passphrase"
                autoComplete="current-password"
                disabled={isUnlocking}
              />
              <Button
                type="submit"
                className="h-11 rounded-xl"
                disabled={isUnlocking || (!deviceUnlock && !passphrase)}>
                {isUnlocking ? <Spinner aria-hidden="true" /> : null}
                {passphrase || !deviceUnlock ? 'Unlock with passphrase' : 'Unlock with device'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-11 rounded-xl text-muted-foreground hover:text-destructive"
                onClick={() => void handleReset()}
                disabled={isUnlocking}>
                <RotateCcw className="size-4" />
                Reset vault
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

const VaultLifecycle = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();

  useEffect(() => {
    setActiveAccount(accountId);
  }, [accountId]);

  return null;
};

export { ErrorBoundary, Layout };

export default App;
