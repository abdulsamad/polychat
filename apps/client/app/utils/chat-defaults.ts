import type { enabledModelsType } from 'utils';

import { enqueuePersistence, getDefaultThread, type IThreadSettings } from '@/store';
import { getUserSettings, setUserSettings } from '@/utils/storage';

type ThreadSettings = IThreadSettings<enabledModelsType>;

/**
 * Changes what new chats start with, over what is saved and not what is shown: the model shown may
 * only stand in for a default whose key is missing. Rejects when it can't be stored.
 */
export const changeSavedDefaults = (change: (saved: ThreadSettings) => ThreadSettings) =>
  enqueuePersistence(async () => {
    const saved = await getUserSettings();
    await setUserSettings(change(getDefaultThread(saved ?? undefined).settings));
  });
