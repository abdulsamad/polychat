import { useCallback, useEffect, useState } from 'react';
import { useAtomValue } from 'jotai';
import { toast } from 'sonner';

import type { enabledModelsType, profilesType } from 'utils';
import { defaultModel } from 'utils';

import {
  enqueuePersistence,
  getDefaultThread,
  getSettingsForModel,
  restoredCountAtom,
  type IThreadSettings,
} from '@/store';
import { getUserSettings, setUserSettings } from '@/utils/storage';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;

interface UseThreadDefaultsOptions {
  open: boolean;
  availability: Pick<ModelAvailability, 'findModel' | 'isModelAvailable'>;
}

export const useThreadDefaults = ({ open, availability }: UseThreadDefaultsOptions) => {
  const [threadSettings, setThreadSettings] = useState<IThreadSettings<enabledModelsType>>(
    () => getDefaultThread().settings
  );
  const [isLoading, setIsLoading] = useState(true);
  // The saved default model when it can't be used right now; it stays saved until a change here.
  const [unavailableModel, setUnavailableModel] = useState<string | null>(null);
  const { findModel, isModelAvailable } = availability;
  const getKeyStatus = useProviderKeyStatus();
  const { modelProvider } = threadSettings;
  // A default whose key is only locked stays: unlocking brings its model back.
  const hasProviderKey = Boolean(modelProvider && getKeyStatus(modelProvider) !== 'missing');
  const restoredCount = useAtomValue(restoredCountAtom);

  useEffect(() => {
    if (!open) return;

    let isActive = true;
    setIsLoading(true);
    setUnavailableModel(null);
    void getUserSettings()
      .then((savedSettings) => {
        if (isActive) {
          setThreadSettings(getDefaultThread(savedSettings || undefined).settings);
        }
      })
      .catch(() => {
        if (isActive) toast.error("Couldn't load your saved defaults. Showing the standard ones.");
      })
      .finally(() => {
        if (isActive) setIsLoading(false);
      });

    return () => {
      isActive = false;
    };
  }, [open, restoredCount]);

  useEffect(() => {
    const currentModel = findModel(threadSettings.model);
    if (
      isLoading ||
      (currentModel && isModelAvailable(currentModel)) ||
      (!currentModel && (!modelProvider || hasProviderKey))
    ) {
      return;
    }

    // Show an available model without saving it, so a key that isn't added yet doesn't
    // cost the saved default. The model's own settings go with it, so the fallback starts fresh.
    const nextSettings = getSettingsForModel(threadSettings, defaultModel);
    setUnavailableModel(threadSettings.model);
    setThreadSettings(nextSettings);
  }, [findModel, hasProviderKey, isLoading, isModelAvailable, modelProvider, threadSettings]);

  // A change made here is saved with the model shown, which replaces the unavailable one.
  const saveThreadSettings = useCallback((settings: IThreadSettings<enabledModelsType>) => {
    setUnavailableModel(null);
    setThreadSettings(settings);
  }, []);

  // Over what is saved, not what is shown: the model shown may only stand in for a locked one.
  const saveDefaultProfile = useCallback(async (profile: profilesType) => {
    const change = { profile, assistant: undefined };
    setThreadSettings((current) => ({ ...current, ...change }));
    await enqueuePersistence(async () => {
      const saved = await getUserSettings();
      await setUserSettings({ ...getDefaultThread(saved || undefined).settings, ...change });
    });
  }, []);

  return {
    threadSettings,
    saveDefaultProfile,
    setThreadSettings: saveThreadSettings,
    isLoading,
    unavailableModel,
  };
};
