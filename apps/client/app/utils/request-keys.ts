import type { enabledModelsType } from 'utils';

import type { IThreadSettings } from '@/store';
import { providerForModel } from './byok-providers';
import { getProviderKeyStatus, type VaultKeyId } from './byok-vault';
import { getPythonUnavailable, getWebAccess, getWebSearchService } from './model-capabilities';

/**
 * The saved keys a chat's next request uses: its model's, and Firecrawl's when the chat searches
 * with it. Free models run on the server's key and never search, so they need no tool key.
 */
export const getRequestKeys = (
  accountId: string,
  { model, modelProvider, modelType, modelConfig }: IThreadSettings<enabledModelsType>,
  supportsTools?: boolean
): VaultKeyId[] => {
  const provider = providerForModel(model, modelProvider);
  const searchesWithFirecrawl =
    modelConfig.webSearch === true &&
    (modelType ?? 'text') === 'text' &&
    getProviderKeyStatus(accountId, provider) !== 'missing' &&
    getWebSearchService(
      getWebAccess(provider, model, supportsTools),
      modelConfig.searchWith,
      supportsTools
    ) === 'firecrawl';
  return searchesWithFirecrawl ? [provider, 'firecrawl'] : [provider];
};

/** Whether any key the chat's next request uses is saved but still locked. */
export const hasLockedRequestKey = (...args: Parameters<typeof getRequestKeys>) =>
  getRequestKeys(...args).some((key) => getProviderKeyStatus(args[0], key) === 'locked');

/** Whether the chat's replies can run Python: its switch is on, and its model and settings allow it. */
export const canRunPython = (
  accountId: string,
  { model, modelProvider, modelType, modelConfig, profile }: IThreadSettings<enabledModelsType>,
  supportsTools?: boolean
) => {
  if ((modelType ?? 'text') !== 'text' || modelConfig.pythonTool === false) return false;
  const provider = providerForModel(model, modelProvider);
  return !getPythonUnavailable({
    hasOwnKey: getProviderKeyStatus(accountId, provider) !== 'missing',
    webAccess: getWebAccess(provider, model, supportsTools),
    supportsTools,
    profile,
    webSearch: modelConfig.webSearch,
    searchWith: modelConfig.searchWith,
  });
};
