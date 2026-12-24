import { useAtomValue, useSetAtom } from 'jotai';

import { threadAtom, updateThreadSettingsAtom } from '@/store';
import { forgetSearchRefusals } from '@/utils/byok-providers';
import { getWebAccess, getWebSearchService, isWebSearchOn } from '@/utils/model-capabilities';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';

/** Who searches the web for the open chat and whether it is on; null where it can't search. */
export const useWebSearch = (model?: ModelOption) => {
  const thread = useAtomValue(threadAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const keyStatus = useProviderKeyStatus();

  if (!thread || model?.type !== 'text' || keyStatus(model.provider) === 'missing') return null;

  const { modelConfig, profile } = thread.settings;
  const webAccess = getWebAccess(model.provider, model.name, model.supportsTools);
  const service = getWebSearchService(webAccess, modelConfig.searchWith, model.supportsTools);
  if (!service) return null;
  const isOn = isWebSearchOn(modelConfig, webAccess, profile);
  if (service === 'firecrawl' && !isOn && keyStatus('firecrawl') === 'missing') return null;

  return {
    service,
    isOn,
    setOn: (webSearch: boolean) => {
      if (webSearch) forgetSearchRefusals();
      updateThreadSettings({
        modelConfig: {
          ...modelConfig,
          webSearch,
          // Kept with the chat, so its next model doesn't hand the queries to another company.
          ...(webSearch && service === 'firecrawl' && { searchWith: service }),
        },
      });
    },
  };
};
