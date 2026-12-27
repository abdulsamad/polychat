import { useEffect } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';

import { byokProviderRequestAtom, selectThreadModelAtom, threadAtom } from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { ModelCombobox, ModelLogo, getDisplayName } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import { modelPickerOpenAtom } from '@/hooks/useChatTools';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

interface ModelPickerProps {
  models: readonly ModelOption[];
  selectedModel?: ModelOption;
}

/**
 * The thread's model, named in the composer where the next message is written. It opens the
 * same picker as Compare: a popover on desktop and a sheet on phones.
 */
const ModelPicker = ({ models, selectedModel }: ModelPickerProps) => {
  const thread = useAtomValue(threadAtom);
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const { openSettings } = useSettingsPanel();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);

  const [isOpen, setIsOpen] = useAtom(modelPickerOpenAtom);
  // Left open, it would open by itself with the next composer.
  useEffect(() => () => setIsOpen(false), [setIsOpen]);

  if (!thread) return null;

  const model = thread.settings.model;
  const label = selectedModel ? getDisplayName(selectedModel) : model;

  return (
    <ModelCombobox
      models={models}
      value={model}
      onValueChange={(value) =>
        selectThreadModel({ name: value, option: models.find(({ name }) => name === value) })
      }
      onAddProviderKey={(provider) => {
        setByokProviderRequest(provider);
        openSettings('byok');
      }}
      open={isOpen}
      onOpenChange={setIsOpen}
      align="start"
      trigger={
        <Button
          type="button"
          variant="ghost"
          title={`Model: ${label}`}
          className="h-9 min-w-0 max-w-[min(16rem,55vw)] gap-1 rounded-full px-3 text-sm font-medium text-muted-foreground hover:text-foreground active:scale-[0.97] data-[state=open]:bg-accent data-[state=open]:text-foreground">
          {selectedModel && <ModelLogo model={selectedModel} className="mr-1" />}
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
          <span className="sr-only">, change model</span>
        </Button>
      }
    />
  );
};

export default ModelPicker;
