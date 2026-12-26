import { getDefaultModelConfig, profiles, type enabledModelsType } from 'utils';

import type { IThread, IThreadSettings } from '@/store';

/**
 * Stored thread format. Version 3 stopped saving a temperature with every chat, so a profile's
 * own temperature applies until the chat sets one. Version 4 did the same for the 3000-token reply
 * limit, so the chat's limit is Auto until it picks one. Version 5 turned web search on by default
 * for new chats; older ones keep it as it was.
 */
export const THREAD_VERSION = 5;

/**
 * Drops the values older versions saved with every text chat in place of "unset": temperature 0.5
 * before version 3 and a 3000-token reply limit before version 4. Unset hands the temperature back
 * to the profile and the reply limit to Auto.
 */
export const dropSavedDefaults = <T extends { temperature?: number; maxTokens?: number | null }>(
  modelConfig: T,
  version = 0
): T => {
  const { temperature, maxTokens, ...rest } = modelConfig;
  return {
    ...rest,
    ...(temperature !== undefined && !(version < 3 && temperature === 0.5) && { temperature }),
    ...(maxTokens !== undefined && !(version < 4 && maxTokens === 3000) && { maxTokens }),
  } as T;
};

/**
 * Search used to be offered on DeepSeek Flash, which ignores it. Left on there, it would now mean
 * Firecrawl, which nobody picked and which bills for itself.
 */
export const searchedInVain = ({
  model,
  modelConfig,
}: Partial<Pick<IThreadSettings<enabledModelsType>, 'model' | 'modelConfig'>>) =>
  model === ('deepseek-flash' as string) &&
  modelConfig?.webSearch === true &&
  !modelConfig.searchWith;

/** A stored chat as this version keeps it. */
export const upgradeThread = (thread: IThread<enabledModelsType>): IThread<enabledModelsType> => {
  const version = thread.metadata?.version ?? 0;
  const storedConfig = thread.settings.modelConfig ?? {};
  return {
    ...thread,
    settings: {
      ...thread.settings,
      modelConfig: {
        ...getDefaultModelConfig(thread.settings.model),
        ...(version < THREAD_VERSION ? dropSavedDefaults(storedConfig, version) : storedConfig),
        ...(version < 5 && {
          webSearch: storedConfig.webSearch === true && !searchedInVain(thread.settings),
        }),
      },
      profile: profiles.some(({ code }) => code === thread.settings.profile)
        ? thread.settings.profile
        : 'normal',
    },
    // Saved back with the chat's next change, so a temperature chosen later is kept.
    metadata: { ...thread.metadata, version: THREAD_VERSION },
  };
};
