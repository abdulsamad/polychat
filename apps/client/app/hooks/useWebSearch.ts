import { atom, useAtomValue, useSetAtom } from 'jotai';

import { threadAtom, updateThreadSettingsAtom } from '@/store';
import { projectWithFilesAtom } from '@/store/projects';
import { forgetSearchRefusals } from '@/utils/search-refusals';
import {
  describeWebHeldBack,
  getWebAccess,
  getWebSearchService,
  isLinkHeldBack,
  isWebHeldBack,
  isWebSearchOn,
  sendsProjectFiles,
  toWebSearchChange,
} from '@/utils/model-capabilities';
import { getDeviceStorage } from '@/utils/storage-keys';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';

/** Who searches the web for the open chat and whether it is on; null where it can't search. */
export const useWebSearch = (model?: ModelOption) => {
  const thread = useAtomValue(threadAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const keyStatus = useProviderKeyStatus();
  const projectWithFiles = useAtomValue(projectWithFilesAtom);

  if (!thread || model?.type !== 'text' || keyStatus(model.provider) === 'missing') return null;

  const { modelConfig, profile } = thread.settings;
  const webAccess = getWebAccess(model.provider, model.name, model.supportsTools);
  const service = getWebSearchService(webAccess, modelConfig.searchWith, model.supportsTools);
  if (!service) return null;
  const isOn = isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles);
  if (service === 'firecrawl' && !isOn && keyStatus('firecrawl') === 'missing') return null;

  return {
    service,
    isOn,
    /** Off beside a project's files, until the person turns it on knowing the `risk`. */
    isHeldBack: isWebHeldBack(modelConfig, profile, projectWithFiles),
    risk: describeWebHeldBack(webAccess, service),
    isLinkHeldBack: isLinkHeldBack(modelConfig, webAccess, service, profile, projectWithFiles),
    setOn: (webSearch: boolean) => {
      if (webSearch) forgetSearchRefusals();
      updateThreadSettings({
        modelConfig: {
          ...modelConfig,
          ...toWebSearchChange(webSearch, profile, projectWithFiles),
          // Kept with the chat, so its next model doesn't hand the queries to another company.
          ...(webSearch && service === 'firecrawl' && { searchWith: service }),
        },
      });
    },
  };
};

const COST_SEEN_KEY = 'polychat-web-search-notice-seen';
const costSeenNowAtom = atom(false);

/** Whether this browser has said that searches may cost money. Setting it says so for good. */
export const costSeenAtom = atom(
  (get) => {
    if (get(costSeenNowAtom)) return true;
    try {
      return getDeviceStorage().getItem(COST_SEEN_KEY) === '1';
    } catch {
      return false;
    }
  },
  (_get, set) => {
    set(costSeenNowAtom, true);
    try {
      getDeviceStorage().setItem(COST_SEEN_KEY, '1');
    } catch {
      // Without storage it shows again after a reload.
    }
  }
);

export type WebNotice = 'always-searches' | 'may-search' | 'link-held-back' | 'cost';

/** The one line about the web to show by the composer: a risk to the person's files goes first. */
export const useWebNotice = (
  model: ModelOption | undefined,
  { hasLink, hasProjectNote }: { hasLink: boolean; hasProjectNote: boolean }
): WebNotice | undefined => {
  const search = useWebSearch(model);
  const profile = useAtomValue(threadAtom)?.settings.profile;
  const projectWithFiles = useAtomValue(projectWithFilesAtom);
  const keyStatus = useProviderKeyStatus();
  const isCostSeen = useAtomValue(costSeenAtom);

  if (
    profile &&
    model?.type === 'text' &&
    keyStatus(model.provider) !== 'missing' &&
    sendsProjectFiles(profile, projectWithFiles)
  ) {
    const access = getWebAccess(model.provider, model.name, model.supportsTools);
    if (access.alwaysSearches) return 'always-searches';
    if (access.maySearchUnasked) return 'may-search';
  }
  if (hasLink && search?.isLinkHeldBack) return 'link-held-back';
  return search?.isOn && search.service === 'built-in' && !isCostSeen && !hasProjectNote
    ? 'cost'
    : undefined;
};
