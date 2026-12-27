import type { enabledModelsType, modelProviderType } from 'utils';

import type { ChatJob, IThreadSettings } from '@/store';
import { providerForModel } from './byok-providers';
import { getProviderKeyStatus, type VaultKeyId } from './byok-vault';
import type { CompareSlotSettings } from './storage';
import {
  getAllowedWebAccess,
  getPythonUnavailable,
  getWebAccess,
  getWebSearchService,
  isWebSearchOn,
} from './model-capabilities';
import { getProjectWithFiles } from './projects';

/**
 * The saved keys a chat's next request uses: its model's, and Firecrawl's when the chat searches
 * with it. `projectWithFiles` is as `isWebSearchOn` takes it. Free models run on the server's key and
 * never search, so they need no tool key.
 */
export const getRequestKeys = (
  accountId: string,
  { model, modelProvider, modelType, modelConfig, profile }: IThreadSettings<enabledModelsType>,
  supportsTools: boolean | undefined,
  projectWithFiles: string | undefined
): VaultKeyId[] => {
  const provider = providerForModel(model, modelProvider);
  const webAccess = getWebAccess(provider, model, supportsTools);
  const searchesWithFirecrawl =
    isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles) &&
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
  supportsTools: boolean | undefined,
  projectWithFiles: string | undefined
) => {
  if ((modelType ?? 'text') !== 'text' || modelConfig.pythonTool === false) return false;
  const provider = providerForModel(model, modelProvider);
  const webAccess = getWebAccess(provider, model, supportsTools);
  return !getPythonUnavailable({
    hasOwnKey: getProviderKeyStatus(accountId, provider) !== 'missing',
    webAccess,
    supportsTools,
    profile,
    webSearch: isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles),
    searchWith: modelConfig.searchWith,
  });
};

/** What a queued prompt's request may use, by the files it was queued with. */
export const getJobTools = (
  accountId: string,
  { thread: { settings, metadata }, projectFiles }: Pick<ChatJob, 'thread' | 'projectFiles'>,
  supportsTools: boolean | undefined
) => {
  const { model, modelProvider, modelConfig, profile } = settings;
  const projectWithFiles = getProjectWithFiles(metadata.projectId, projectFiles);
  const webAccess = getWebAccess(providerForModel(model, modelProvider), model, supportsTools);
  const searchesWithFirecrawl = getRequestKeys(
    accountId,
    settings,
    supportsTools,
    projectWithFiles
  ).includes('firecrawl');
  return {
    searchesWithFirecrawl,
    runsPython: canRunPython(accountId, settings, supportsTools, projectWithFiles),
    webSearch: isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles),
    webAccess: {
      ...getAllowedWebAccess(modelConfig, webAccess, profile, projectWithFiles),
      // The chat picked Firecrawl, so without its key nothing else searches instead.
      ...(searchesWithFirecrawl && { search: false }),
    },
  };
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
