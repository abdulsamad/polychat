import { useSyncExternalStore } from 'react';

import { canInstallApp, installApp, subscribeToInstallOffer } from '@/utils/install-app';

/** Installing the app, for Settings and the command palette. Only where the browser offers it. */
export const useInstallApp = () => ({
  canInstall: useSyncExternalStore(subscribeToInstallOffer, canInstallApp, () => false),
  install: () => void installApp(),
});
