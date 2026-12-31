import {
  isHostedModel,
  modelProviderLabels,
  type enabledModelsType,
  type modelProviderType,
} from 'utils';

import type { ChatJob, IThreadSettings } from '@/store';
import { providerForModel } from './model-provider';
import { areSavedKeysKnown, getProviderKeyStatus, type VaultKeyId } from './byok-vault';
import type { CompareSlotSettings } from './storage';
import {
  getAllowedWebAccess,
  getImageSearchUnavailable,
  getProjectSearchUnavailable,
  getPythonUnavailable,
  getWebAccess,
  getWebSearchService,
  isWebHeldBack,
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

/**
 * The provider whose key the chat's model can't answer without, when that key isn't here: one used
 * without saving is gone after a reload. Only free text models go without a key.
 */
export const getMissingKeyProvider = (
  accountId: string,
  {
    model,
    modelProvider,
    modelType,
  }: Pick<IThreadSettings<enabledModelsType>, 'model' | 'modelProvider' | 'modelType'>
): modelProviderType | undefined => {
  const provider = providerForModel(model, modelProvider);
  // Until the saved keys are known, one that is only locked looks missing.
  if (!areSavedKeysKnown(accountId)) return undefined;
  if (getProviderKeyStatus(accountId, provider) !== 'missing') return undefined;
  const isFree = (modelType ?? 'text') === 'text' && isHostedModel(model, 'text');
  return isFree ? undefined : provider;
};

/** A prompt on hold keeps the model it was sent with, so picking another doesn't help it. */
export const describeMissingKey = (provider: modelProviderType, isOnHold = false) => {
  const key = `your ${modelProviderLabels[provider]} ${provider === 'ollama' ? 'address' : 'key'}`;
  return isOnHold
    ? `The prompt on hold needs ${key}. Add it, or cancel that prompt.`
    : `Add ${key} to use this model, or pick another one.`;
};

type ToolArgs = [
  accountId: string,
  settings: IThreadSettings<enabledModelsType>,
  supportsTools: boolean | undefined,
  projectWithFiles: string | undefined,
];

const getToolFacts = (
  ...[
    accountId,
    { model, modelProvider, modelConfig, profile },
    supportsTools,
    projectWithFiles,
  ]: ToolArgs
) => {
  const provider = providerForModel(model, modelProvider);
  const webAccess = getWebAccess(provider, model, supportsTools);
  return {
    hasOwnKey: getProviderKeyStatus(accountId, provider) !== 'missing',
    webAccess,
    supportsTools,
    profile,
    webSearch: isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles),
    searchWith: modelConfig.searchWith,
  };
};

const isTextChat = ({ modelType }: ToolArgs[1]) => (modelType ?? 'text') === 'text';

export const canRunPython = (...args: ToolArgs) =>
  isTextChat(args[1]) &&
  args[1].modelConfig.pythonTool !== false &&
  !getPythonUnavailable(getToolFacts(...args));

/**
 * Whether the chat's replies can find pictures. Its Firecrawl key is not among `getRequestKeys`: a
 * locked one only leaves pictures out, so a message that needs none never waits for an unlock.
 */
export const canFindImages = (...args: ToolArgs) => {
  const [accountId, { modelConfig, profile }, , projectWithFiles] = args;
  return (
    isTextChat(args[1]) &&
    modelConfig.imageSearch !== false &&
    !getImageSearchUnavailable({
      ...getToolFacts(...args),
      hasFirecrawlKey: getProviderKeyStatus(accountId, 'firecrawl') !== 'missing',
      isHeldBack: isWebHeldBack(modelConfig, profile, projectWithFiles),
    })
  );
};

/** Whether the chat's model can search its project, where that is on and has something to find. */
export const canSearchProject = (...args: ToolArgs) =>
  isTextChat(args[1]) && !getProjectSearchUnavailable(getToolFacts(...args));

/**
 * The keys whose lock the composer shows: those of the next request, and Firecrawl's where replies
 * can find pictures, which a lock would leave out without a word.
 */
export const getShownKeys = (...args: ToolArgs): VaultKeyId[] => [
  ...getRequestKeys(...args),
  ...(canFindImages(...args) ? (['firecrawl'] as const) : []),
];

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
    findsImages: canFindImages(accountId, settings, supportsTools, projectWithFiles),
    searchesProject: canSearchProject(accountId, settings, supportsTools, projectWithFiles),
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
