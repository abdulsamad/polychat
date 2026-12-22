import { useRef } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { ChevronDownIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  byokProviderRequestAtom,
  composerAttachmentsAtom,
  messagesAtom,
  resendWaitHintAtom,
} from '@/store';
import { ModelCombobox } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { canModelReadFiles } from '@/utils/message-actions';

interface RegenerateWithProps {
  messageId: string;
  /** What the reply is: only models that make the same are offered. */
  type: ModelOption['type'];
  /** The model that wrote the reply. */
  value: string;
  models: readonly ModelOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (messageId: string, model: ModelOption) => void;
  canResend: boolean;
  /** Opened from the menus only: the button just marks where the picker appears. */
  isTriggerHidden: boolean;
}

/** Picks another model to answer the same question. Picking one sends it, once the picker closes. */
const RegenerateWith = ({
  messageId,
  type,
  value,
  models,
  open,
  onOpenChange,
  onPick,
  canResend,
  isTriggerHidden,
}: RegenerateWithProps) => {
  const { user } = useUser();
  const messages = useAtomValue(messagesAtom);
  const draftFiles = useAtomValue(composerAttachmentsAtom);
  const waitHint = useAtomValue(resendWaitHintAtom);
  const getKeyStatus = useProviderKeyStatus();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  const picked = useRef<ModelOption | null>(null);

  const index = messages.findIndex(({ id }) => id === messageId);
  const question = messages.slice(0, index).findLast(({ role }) => role === 'user');
  // Files in the composer count too: moving the chat to a model that takes none would drop them.
  const files = [...(question?.imageAttachments ?? []), ...draftFiles];
  const options = models
    .filter(
      (model) =>
        model.type === type &&
        // Signed out, a model runs only on the person's own key; the key rows offer the rest.
        (user || getKeyStatus(model.provider) !== 'missing')
    )
    .map((model) =>
      canModelReadFiles(model, files)
        ? model
        : { ...model, disabled: true, disabledReason: "Can't read your files" }
    );

  const setOpen = (next: boolean) => {
    if (next && !canResend) toast.info(waitHint);
    else onOpenChange(next);
  };

  return (
    <ModelCombobox
      models={options}
      value={value}
      title="Regenerate with"
      onlyType={type}
      open={open}
      onOpenChange={setOpen}
      onValueChange={(name) => {
        picked.current = options.find((model) => model.name === name) ?? null;
      }}
      // Sending removes this reply, and the picker with it, so the picker closes first.
      onClosed={(event) => {
        const model = picked.current;
        picked.current = null;
        if (model) {
          event.preventDefault();
          onPick(messageId, model);
        } else if (isTriggerHidden) event.preventDefault();
      }}
      onAddProviderKey={(provider) => {
        setByokProviderRequest(provider);
        openSettings('byok');
      }}
      contentClassName="w-80"
      trigger={
        isTriggerHidden ? (
          <button type="button" tabIndex={-1} aria-hidden="true" className="invisible h-4 w-0" />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={canResend ? 'Regenerate with another model' : waitHint}
            aria-disabled={!canResend}
            className="h-7 w-6 rounded-l-none text-muted-foreground hover:text-foreground active:scale-[0.95] aria-disabled:opacity-50 data-[state=open]:bg-accent data-[state=open]:text-foreground pointer-coarse:h-9 pointer-coarse:w-9">
            <ChevronDownIcon className="size-3" />
            <span className="sr-only">Regenerate with another model</span>
          </Button>
        )
      }
    />
  );
};

export default RegenerateWith;
