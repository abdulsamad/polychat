import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontalIcon } from 'lucide-react';
import { toast } from 'sonner';

import type { enabledModelsType } from 'utils';
import { getDefaultModelConfig } from 'utils';

import type { IThreadSettings, UserSettingsScrollTarget } from '@/store';
import type { ByokProvider } from '@/utils/byok-vault';
import { cn } from '@/utils';
import { setUserSettings } from '@/utils/lforage';
import ThreadSettingsFields from '@/components/ThreadSettingsFields';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;
type ThreadSettings = IThreadSettings<enabledModelsType>;

interface ThreadDefaultsSectionProps {
  threadSettings: ThreadSettings;
  setThreadSettings: (settings: ThreadSettings) => void;
  isLoading: boolean;
  /** The saved default model when it can't be used right now. */
  unavailableModel: string | null;
  availability: Pick<ModelAvailability, 'models' | 'findModel' | 'isProviderAvailable'>;
  customInstructions: string;
  onOpenSettings: (target: UserSettingsScrollTarget) => void;
  onAddProviderKey: (provider: ByokProvider) => void;
}

const ThreadDefaultsSection = ({
  threadSettings,
  setThreadSettings,
  isLoading,
  unavailableModel,
  availability,
  customInstructions,
  onOpenSettings,
  onAddProviderKey,
}: ThreadDefaultsSectionProps) => {
  // A quiet "Saved" by the heading instead of a toast for every tap or slider step.
  // The word stays while it fades out, then clears, so the next save is announced again.
  const [saved, setSaved] = useState<'shown' | 'fading' | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const flashSaved = () => {
    setSaved('shown');
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => {
      setSaved('fading');
      savedTimer.current = setTimeout(() => setSaved(null), 200);
    }, 1500);
  };

  const save = async (nextSettings: ThreadSettings) => {
    setThreadSettings(nextSettings);
    try {
      await setUserSettings(nextSettings);
      flashSaved();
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
    void save({
      ...threadSettings,
      model: model as ThreadSettings['model'],
      modelProvider: selectedModel?.provider,
      modelType: selectedModel?.type,
      modelConfig: getDefaultModelConfig(
        model,
        selectedModel?.imageCapabilities,
        selectedModel?.videoCapabilities
      ) as ThreadSettings['modelConfig'],
    });
  };

  return (
    <section className="rounded-xl border border-primary/20 bg-primary/[0.035] p-4">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <SlidersHorizontalIcon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">New chat defaults</h2>
          <p className="text-xs text-muted-foreground">These settings apply to new chats.</p>
        </div>
        <span
          role="status"
          className={cn(
            'text-xs text-muted-foreground transition-opacity duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
            saved === 'shown' ? 'opacity-100' : 'opacity-0'
          )}>
          {saved ? 'Saved' : ''}
        </span>
      </div>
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
        customInstructions={customInstructions}
        onModelChange={changeModel}
        onChange={(update) => void save({ ...threadSettings, ...update })}
        onOpenSettings={onOpenSettings}
        onAddProviderKey={onAddProviderKey}
      />
    </section>
  );
};

export default ThreadDefaultsSection;
