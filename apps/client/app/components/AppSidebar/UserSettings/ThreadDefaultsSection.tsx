import { useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';

import type { enabledModelsType } from 'utils';

import {
  enqueuePersistence,
  getSettingsForModel,
  type AssistantNotice,
  type IThreadSettings,
  type UserSettingsScrollTarget,
} from '@/store';
import { toAssistantSettings, type Assistant } from '@/utils/assistants';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import type { ByokProvider } from '@/utils/byok-vault';
import { setUserSettings } from '@/utils/storage';
import ThreadSettingsFields from '@/components/ThreadSettingsFields';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;
type ThreadSettings = IThreadSettings<enabledModelsType>;

interface ThreadDefaultsSectionProps {
  sectionRef: Ref<HTMLElement>;
  threadSettings: ThreadSettings;
  setThreadSettings: (settings: ThreadSettings) => void;
  isLoading: boolean;
  /** The saved default model when it can't be used right now. */
  unavailableModel: string | null;
  availability: Pick<ModelAvailability, 'models' | 'findModel' | 'isProviderAvailable'>;
  onOpenAssistantForm: (id?: string) => void;
  onOpenSettings: (target: UserSettingsScrollTarget) => void;
  onAddProviderKey: (provider: ByokProvider) => void;
  onSaved: () => void;
}

const ThreadDefaultsSection = ({
  sectionRef,
  threadSettings,
  setThreadSettings,
  isLoading,
  unavailableModel,
  availability,
  onOpenAssistantForm,
  onOpenSettings,
  onAddProviderKey,
  onSaved,
}: ThreadDefaultsSectionProps) => {
  const { preparePreferredModel } = useAssistantPicker(availability);
  const [assistantNotice, setAssistantNotice] = useState<AssistantNotice | null>(null);
  const latestSettings = useRef(threadSettings);
  latestSettings.current = threadSettings;

  const save = async (nextSettings: ThreadSettings) => {
    setAssistantNotice(null);
    latestSettings.current = nextSettings;
    setThreadSettings(nextSettings);
    try {
      // In turn, so an older change that had to make room can't be written over a newer one.
      await enqueuePersistence(() => setUserSettings(nextSettings));
      onSaved();
    } catch (error) {
      console.error('Failed to save user settings', error);
      toast.error("Couldn't save your defaults. Check that this browser allows site storage.", {
        id: 'thread-defaults-saved',
      });
    }
  };

  // Like switching models in a chat: the model's own settings start from its defaults.
  const changeModel = (model: string) => {
    const selectedModel = availability.findModel(model);
    void save(getSettingsForModel(threadSettings, model, selectedModel) as ThreadSettings);
  };

  const pickAssistant = async (assistant: Assistant) => {
    const currentModel = threadSettings.model;
    void save({ ...threadSettings, ...toAssistantSettings(assistant) });
    const { model } = assistant;
    if (!model || model.name === currentModel) return;
    const { option, notice } = await preparePreferredModel(model, currentModel);
    // Changed again while a key was being unlocked.
    const latest = latestSettings.current;
    if (latest.assistant?.id !== assistant.id || latest.model !== currentModel) return;
    if (option) void save(getSettingsForModel(latest, model.name, option));
    setAssistantNotice(notice);
  };

  return (
    <section
      ref={sectionRef}
      role="group"
      aria-label="Chat defaults"
      tabIndex={-1}
      className="scroll-mt-32 outline-none">
      <ThreadSettingsFields
        settings={threadSettings}
        scope="defaults"
        disabled={isLoading}
        modelNotice={
          unavailableModel
            ? `Your default, ${unavailableModel}, isn't available right now. Changing a setting here replaces it.`
            : undefined
        }
        availability={availability}
        // A built-in one may have been picked on the Assistants page since.
        assistantNotice={threadSettings.assistant ? assistantNotice : null}
        onPickAssistant={(assistant) => void pickAssistant(assistant)}
        onPickProfile={(profile) => void save({ ...threadSettings, profile, assistant: undefined })}
        onOpenAssistantForm={onOpenAssistantForm}
        onModelChange={changeModel}
        onChange={(update) => void save({ ...threadSettings, ...update })}
        onOpenSettings={onOpenSettings}
        onAddProviderKey={onAddProviderKey}
      />
    </section>
  );
};

export default ThreadDefaultsSection;
