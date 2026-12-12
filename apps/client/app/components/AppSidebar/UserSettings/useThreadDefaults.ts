import { useCallback, useEffect, useState } from 'react';
import { useAtomValue } from 'jotai';
import { toast } from 'sonner';

import type { enabledModelsType } from 'utils';
import { defaultModel, getDefaultModelConfig } from 'utils';

import { configAtom, getDefaultThread, type IThreadSettings } from '@/store';
import { getUserSettings } from '@/utils/lforage';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;

interface UseThreadDefaultsOptions {
  open: boolean;
  availability: Pick<ModelAvailability, 'findModel' | 'isModelAvailable' | 'isProviderAvailable'>;
  setCustomInstructionsDraft: (value: string) => void;
}

export const useThreadDefaults = ({
  open,
  availability,
  setCustomInstructionsDraft,
}: UseThreadDefaultsOptions) => {
  const config = useAtomValue(configAtom);
  const [threadSettings, setThreadSettings] = useState<IThreadSettings<enabledModelsType>>(
    () => getDefaultThread().settings
  );
  const [isLoading, setIsLoading] = useState(true);
  // The saved default model when it can't be used right now; it stays saved until a change here.
  const [unavailableModel, setUnavailableModel] = useState<string | null>(null);
  const { findModel, isModelAvailable, isProviderAvailable } = availability;

  useEffect(() => {
    if (!open) return;
    setCustomInstructionsDraft(config.customInstructions || '');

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
  }, [config.customInstructions, open]);

  useEffect(() => {
    const currentModel = findModel(threadSettings.model);
    const modelProviderAvailable = threadSettings.modelProvider
      ? isProviderAvailable(threadSettings.modelProvider)
      : false;
    if (
      isLoading ||
      (currentModel && isModelAvailable(currentModel)) ||
      (!currentModel && (!threadSettings.modelProvider || modelProviderAvailable))
    ) {
      return;
    }

    // Show an available model without saving it, so a key that isn't unlocked or added yet doesn't
    // cost the saved default. The model's own settings go with it, so the fallback starts fresh.
    const nextSettings: IThreadSettings<enabledModelsType> = {
      ...threadSettings,
      model: defaultModel,
      modelProvider: undefined,
      modelType: undefined,
      modelConfig: getDefaultModelConfig(
        defaultModel
      ) as IThreadSettings<enabledModelsType>['modelConfig'],
    };
    setUnavailableModel(threadSettings.model);
    setThreadSettings(nextSettings);
  }, [findModel, isLoading, isModelAvailable, isProviderAvailable, threadSettings]);

  // A change made here is saved with the model shown, which replaces the unavailable one.
  const saveThreadSettings = useCallback((settings: IThreadSettings<enabledModelsType>) => {
    setUnavailableModel(null);
    setThreadSettings(settings);
  }, []);

  return {
    threadSettings,
    setThreadSettings: saveThreadSettings,
    isLoading,
    unavailableModel,
  };
};
