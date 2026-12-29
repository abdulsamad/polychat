import type { Ref } from 'react';

import type { enabledModelsType, profilesType } from 'utils';

import {
  getSettingsForModel,
  type AssistantNotice,
  type IThreadSettings,
  type UserSettingsScrollTarget,
} from '@/store';
import type { Assistant } from '@/utils/assistants';
import type { ByokProvider } from '@/utils/byok-vault';
import ThreadSettingsFields from '@/components/ThreadSettingsFields';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;
type ThreadSettings = IThreadSettings<enabledModelsType>;

interface ThreadDefaultsSectionProps {
  sectionRef: Ref<HTMLElement>;
  threadSettings: ThreadSettings;
  onSave: (settings: ThreadSettings) => void;
  assistantNotice: AssistantNotice | null;
  onPickAssistant: (assistant: Assistant) => void;
  onPickProfile: (profile: profilesType) => void;
  isLoading: boolean;
  /** The saved default model when it can't be used right now. */
  unavailableModel: string | null;
  availability: Pick<ModelAvailability, 'models' | 'findModel' | 'isProviderAvailable'>;
  onOpenAssistantForm: (id?: string) => void;
  onOpenSettings: (target: UserSettingsScrollTarget) => void;
  onAddProviderKey: (provider: ByokProvider) => void;
}

const ThreadDefaultsSection = ({
  sectionRef,
  threadSettings,
  onSave,
  assistantNotice,
  onPickAssistant,
  onPickProfile,
  isLoading,
  unavailableModel,
  availability,
  onOpenAssistantForm,
  onOpenSettings,
  onAddProviderKey,
}: ThreadDefaultsSectionProps) => {
  // Like switching models in a chat: the model's own settings start from its defaults.
  const changeModel = (model: string) => {
    const selectedModel = availability.findModel(model);
    onSave(getSettingsForModel(threadSettings, model, selectedModel) as ThreadSettings);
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
        assistantNotice={assistantNotice}
        onPickAssistant={onPickAssistant}
        onPickProfile={onPickProfile}
        onOpenAssistantForm={onOpenAssistantForm}
        onModelChange={changeModel}
        onChange={(update) => onSave({ ...threadSettings, ...update })}
        onOpenSettings={onOpenSettings}
        onAddProviderKey={onAddProviderKey}
      />
    </section>
  );
};

export default ThreadDefaultsSection;
