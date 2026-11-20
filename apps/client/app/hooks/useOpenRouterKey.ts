import { useEffect, useState, useSyncExternalStore } from 'react';
import { useUser } from '@clerk/react-router';

import { getProviderKey, subscribeVault } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { loadImageEndpoints, type MovieImageEndpoints } from '@/utils/movie-openrouter';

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
