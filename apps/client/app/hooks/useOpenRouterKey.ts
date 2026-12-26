import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useUser } from '@clerk/react-router';
import { useSetAtom } from 'jotai';
import type { MovieImageEndpoints } from 'utils';

import { byokProviderRequestAtom } from '@/store';
import { getProviderKey, subscribeVault } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { loadImageEndpoints } from '@/utils/movie-openrouter';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

/** The unlocked OpenRouter key for this account, or an empty string. */
export const useOpenRouterKey = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const apiKey = useSyncExternalStore(
    subscribeVault,
    () => getProviderKey(accountId, 'openrouter') || '',
    () => ''
  );
  return { apiKey, accountId };
};

/** Opens Settings at the OpenRouter key: its field when none is saved, the unlock when one is. */
export const useOpenOpenRouterKey = () => {
  const setProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  return useCallback(() => {
    setProviderRequest('openrouter');
    openSettings('byok');
  }, [openSettings, setProviderRequest]);
};

/** Published prices and reference limit of an OpenRouter image model. */
export const useImageEndpoints = (model: string | null | undefined, apiKey: string) => {
  const [state, setState] = useState<{
    model?: string;
    endpoints?: MovieImageEndpoints;
    error?: string;
  }>({});

  useEffect(() => {
    if (!model || !apiKey) {
      setState({});
      return;
    }
    let active = true;
    setState({ model });
    loadImageEndpoints(model, apiKey)
      .then((endpoints) => active && setState({ model, endpoints }))
      .catch(
        (error) =>
          active &&
          setState({
            model,
            error: error instanceof Error ? error.message : 'Could not load prices.',
          })
      );
    return () => {
      active = false;
    };
  }, [apiKey, model]);

  return state.model === model ? state : {};
};
