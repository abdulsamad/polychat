import { useEffect } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { ChevronDownIcon } from 'lucide-react';
import { AnimatePresence, useReducedMotion } from 'motion/react';

import { byokProviderRequestAtom, selectThreadModelAtom, threadAtom } from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import Glide, { STAYS } from '@/components/Glide';
import { ModelCombobox, ModelLogo, getDisplayName } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import { modelPickerOpenAtom } from '@/hooks/useChatTools';
import { useMorph } from '@/hooks/useMorph';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { ENTER, LEAVE, SLIDE } from '@/utils/swap-motion';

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

  const isStill = useReducedMotion();
  const [isOpen, setIsOpen] = useAtom(modelPickerOpenAtom);
  // Left open, it would open by itself with the next composer.
  useEffect(() => () => setIsOpen(false), [setIsOpen]);

  const model = thread?.settings.model ?? '';
  const label = selectedModel ? getDisplayName(selectedModel) : model;
  const { shellRef, contentRef } = useMorph(label, SLIDE, 'left');

  if (!thread) return null;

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
          aria-label={`${label}, change model`}
          className="group/model relative h-9 min-w-0 max-w-[min(16rem,55vw)] rounded-full p-0 text-sm font-medium text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:ring-0 focus-visible:ring-offset-0 active:scale-[0.97] data-[state=open]:text-foreground">
          <span
            ref={shellRef}
            className="absolute inset-y-0 left-0 rounded-full ring-ring ring-offset-2 ring-offset-background transition-colors duration-150 group-hover/model:bg-accent group-focus-visible/model:ring-2 group-data-[state=open]/model:bg-accent"
          />
          <span
            ref={contentRef}
            className="relative flex h-full min-w-0 max-w-full items-center gap-1 px-3">
            <AnimatePresence initial={false} mode="popLayout">
              {/* It rolls to the next name, as the figures in the top bar do. */}
              <Glide
                key={model}
                className="flex min-w-0 shrink items-center gap-1"
                {...(!isStill && {
                  initial: { opacity: 0, y: 8 },
                  animate: { opacity: 1, y: 0, transition: ENTER },
                  exit: { opacity: 0, y: -8, transition: LEAVE },
                })}>
                {selectedModel && <ModelLogo model={selectedModel} className="mr-1" />}
                <span className="truncate">{label}</span>
              </Glide>
            </AnimatePresence>
            <Glide {...STAYS} className="flex">
              <ChevronDownIcon
                className="icon-move size-3.5 opacity-70 pointed:translate-y-0.5"
                aria-hidden="true"
              />
            </Glide>
          </span>
        </Button>
      }
    />
  );
};

export default ModelPicker;
