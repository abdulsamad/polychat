import { useCallback, useEffect, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { toast } from 'sonner';

import type { enabledModelsType, profilesType } from 'utils';
import { defaultModel } from 'utils';

import {
  enqueuePersistence,
  getDefaultThread,
  getSettingsForModel,
  restoredCountAtom,
  type AssistantNotice,
  type IThreadSettings,
} from '@/store';
import { toAssistantSettings, type Assistant } from '@/utils/assistants';
import { changeSavedDefaults } from '@/utils/chat-defaults';
import type { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { getUserSettings, setUserSettings } from '@/utils/storage';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;
type ThreadSettings = IThreadSettings<enabledModelsType>;

interface UseThreadDefaultsOptions {
  open: boolean;
  availability: Pick<ModelAvailability, 'findModel' | 'isModelAvailable'>;
  preparePreferredModel: ReturnType<typeof useAssistantPicker>['preparePreferredModel'];
  onSaved: () => void;
}

export const useThreadDefaults = ({
  open,
  availability,
  preparePreferredModel,
  onSaved,
}: UseThreadDefaultsOptions) => {
  const [threadSettings, setThreadSettings] = useState<ThreadSettings>(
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
  const saveThreadSettings = useCallback((settings: ThreadSettings) => {
    setUnavailableModel(null);
    setThreadSettings(settings);
  }, []);

  const latest = useRef(threadSettings);
  latest.current = threadSettings;
  const [assistantNotice, setAssistantNotice] = useState<AssistantNotice | null>(null);

  /** Shows the settings at once. If they can't be stored, says so. */
  const store = async (next: ThreadSettings, write: () => Promise<void>) => {
    latest.current = next;
    setThreadSettings(next);
    try {
      await write();
      onSaved();
      return true;
    } catch (error) {
      console.error('Failed to save user settings', error);
      toast.error("Couldn't save your defaults. Check that this browser allows site storage.", {
        id: 'thread-defaults-saved',
      });
      return false;
    }
  };

  const save = async (next: ThreadSettings) => {
    setAssistantNotice(null);
    setUnavailableModel(null);
    // In turn, so an older change that had to make room can't be written over a newer one.
    await store(next, () => enqueuePersistence(() => setUserSettings(next)));
  };

  const saveOverSaved = async (change: (settings: ThreadSettings) => ThreadSettings) => {
    const previous = latest.current;
    const next = change(previous);
    if (await store(next, () => changeSavedDefaults(change))) return true;
    setThreadSettings((current) => (current === next ? previous : current));
    return false;
  };

  /** Resolves to whether it was saved. */
  const pickProfile = (profile: profilesType) => {
    setAssistantNotice(null);
    return saveOverSaved((settings) => ({ ...settings, profile, assistant: undefined }));
  };

  /** Resolves to whether its own model can be used, or to null when it isn't the default after all. */
  const pickAssistant = async (assistant: Assistant) => {
    const currentModel = latest.current.model;
    setAssistantNotice(null);
    const saving = saveOverSaved((settings) => ({
      ...settings,
      ...toAssistantSettings(assistant),
    }));
    const { model } = assistant;
    if (!model || model.name === currentModel) return (await saving) ? { canUseModel: true } : null;
    const { option, notice } = await preparePreferredModel(model, currentModel);
    // Changed again while a key was being unlocked.
    if (latest.current.assistant?.id !== assistant.id || latest.current.model !== currentModel) {
      return null;
    }
    if (option) {
      setUnavailableModel(null);
      void saveOverSaved((settings) => getSettingsForModel(settings, model.name, option));
    }
    setAssistantNotice(notice);
    return (await saving) ? { canUseModel: Boolean(option) } : null;
  };

  return {
    threadSettings,
    save,
    pickProfile,
    pickAssistant,
    assistantNotice,
    setThreadSettings: saveThreadSettings,
    isLoading,
    unavailableModel,
  };
};
