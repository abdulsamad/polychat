import { useSyncExternalStore } from 'react';

import { isOffline, onConnectionChange } from '@/utils/connection';

const getFalse = () => false;

/** Whether there is no connection. False doesn't promise that a server can be reached. */
export const useIsOffline = () => useSyncExternalStore(onConnectionChange, isOffline, getFalse);
