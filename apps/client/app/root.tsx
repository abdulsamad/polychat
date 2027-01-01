import { MetaFunction, Outlet } from 'react-router';
import { useEffect } from 'react';
import { Provider } from 'jotai';
import { ClerkProvider } from '@clerk/react-router';

import { POLYCHAT_APP_DESCRIPTION } from 'utils';

import type { Route } from './+types/root';
import ErrorBoundary from './error';
import Layout from './layout';

import './fonts.css';
import './app.css';
import { useAccountKeeper, useUser } from '@/hooks/useAccount';
import { setActiveAccount } from '@/utils/byok-vault';
import AppShell from '@/components/AppShell';
import VaultUnlockDialog from '@/components/Vault/VaultUnlockDialog';
import { startEarlyAccount } from '@/utils/offline-account';
import { watchInstallOffer } from '@/utils/install-app';
import { keepAppFiles } from '@/utils/offline-app';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { appStructuredData, HOME_TITLE, pageMeta } from '@/utils/seo';

// The home page's tags. They are also the static HTML every path is first served with, and the
// fallback for routes without their own meta, such as chat threads: private, browser-only pages
// that point search engines back to the home page.
export const meta: MetaFunction = () => [
  ...pageMeta({
    title: HOME_TITLE,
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

export const HydrateFallback = AppShell;

// Before the first render, so the chats load at once and the browser's offer to install isn't missed.
// The build renders this file too.
if (typeof window !== 'undefined') {
  startEarlyAccount();
  watchInstallOffer();
}

const App = ({}: Route.ComponentProps) => {
  useEffect(keepAppFiles, []);

  return (
    <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}>
      <Provider>
        <VaultLifecycle />
        <Outlet />
        <VaultUnlockDialog />
      </Provider>
    </ClerkProvider>
  );
};

const VaultLifecycle = () => {
  useAccountKeeper();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();

  useEffect(() => {
    setActiveAccount(accountId);
  }, [accountId]);

  return null;
};

export { ErrorBoundary, Layout };

export default App;
