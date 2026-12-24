import type { enabledModelsType, modelProviderType } from 'utils';

import type { IThreadSettings } from '@/store';
import { providerForModel } from './byok-providers';
import { getProviderKeyStatus, type VaultKeyId } from './byok-vault';
import type { CompareSlotSettings } from './lforage';
import {
  getPythonUnavailable,
  getWebAccess,
  getWebSearchService,
  isWebSearchOn,
} from './model-capabilities';

/**
 * The saved keys a chat's next request uses: its model's, and Firecrawl's when the chat searches
 * with it. Free models run on the server's key and never search, so they need no tool key.
 */
export const getRequestKeys = (
  accountId: string,
  { model, modelProvider, modelType, modelConfig, profile }: IThreadSettings<enabledModelsType>,
  supportsTools?: boolean
): VaultKeyId[] => {
  const provider = providerForModel(model, modelProvider);
  const webAccess = getWebAccess(provider, model, supportsTools);
  const searchesWithFirecrawl =
    isWebSearchOn(modelConfig, webAccess, profile) &&
    (modelType ?? 'text') === 'text' &&
    getProviderKeyStatus(accountId, provider) !== 'missing' &&
    getWebSearchService(webAccess, modelConfig.searchWith, supportsTools) === 'firecrawl';
  return searchesWithFirecrawl ? [provider, 'firecrawl'] : [provider];
};

/** Whether any key the chat's next request uses is saved but still locked. */
export const hasLockedRequestKey = (...args: Parameters<typeof getRequestKeys>) =>
  getRequestKeys(...args).some((key) => getProviderKeyStatus(args[0], key) === 'locked');

export const canRunPython = (
  accountId: string,
  { model, modelProvider, modelType, modelConfig, profile }: IThreadSettings<enabledModelsType>,
  supportsTools?: boolean
) => {
  if ((modelType ?? 'text') !== 'text' || modelConfig.pythonTool === false) return false;
  const provider = providerForModel(model, modelProvider);
  const webAccess = getWebAccess(provider, model, supportsTools);
  return !getPythonUnavailable({
    hasOwnKey: getProviderKeyStatus(accountId, provider) !== 'missing',
    webAccess,
    supportsTools,
    profile,
    webSearch: isWebSearchOn(modelConfig, webAccess, profile),
    searchWith: modelConfig.searchWith,
  });
};

/** Why a compare column can't run Python. Compare has no web tools, so those never stop it. */
export const getComparePythonUnavailable = (
  accountId: string,
  { provider, supportsTools }: { provider: modelProviderType; supportsTools?: boolean },
  settings?: CompareSlotSettings
) =>
  getPythonUnavailable({
    hasOwnKey: getProviderKeyStatus(accountId, provider) !== 'missing',
    webAccess: { search: false, links: false },
    supportsTools,
    profile: settings?.profile ?? 'normal',
  });

export const canCompareRunPython = (...args: Parameters<typeof getComparePythonUnavailable>) =>
  args[2]?.pythonTool !== false && !getComparePythonUnavailable(...args);
