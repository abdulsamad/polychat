import { useRef, type FocusEvent } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { ChevronDownIcon, ReplaceIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  byokProviderRequestAtom,
  composerAttachmentsAtom,
  getSettingsForModel,
  messagesAtom,
  resendWaitHintAtom,
  threadAtom,
} from '@/store';
import { projectWithFilesAtom } from '@/store/projects';
import { ModelCombobox } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { canModelReadFiles } from '@/utils/message-actions';
import { canRunPython } from '@/utils/request-keys';

interface RegenerateWithProps {
  /** The reply to ask for again, or the prompt whose reply failed. */
  messageId: string;
  /** What the reply is: only models that make the same are offered. */
  type: ModelOption['type'];
  /** The model that wrote the reply, or failed to. */
  value: string;
  models: readonly ModelOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (messageId: string, model: ModelOption) => void;
  canResend: boolean;
  /**
   * What opens it: the arrow beside Regenerate, a labelled button where a reply failed, or only the
   * menus, when a hidden button just marks where the picker appears.
   */
  trigger: 'arrow' | 'failure' | 'menus';
  /** Prompts never sent that go out after this one, to the same model. */
  followerIds?: readonly string[];
}

/** Focus coming back from the picker after a click or a tap must not pop the arrow's name up. */
const keepTooltipForKeyboard = (event: FocusEvent<HTMLElement>) => {
  // Without hover it would stay up, and a tap can count as visible focus after the search field.
  const canHover = window.matchMedia('(hover: hover)').matches;
  if (!canHover || !event.currentTarget.matches(':focus-visible')) event.preventDefault();
};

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
  trigger,
  followerIds = [],
}: RegenerateWithProps) => {
  const { user } = useUser();
  const thread = useAtomValue(threadAtom);
  const messages = useAtomValue(messagesAtom);
  const projectWithFiles = useAtomValue(projectWithFilesAtom);
  const draftFiles = useAtomValue(composerAttachmentsAtom);
  const waitHint = useAtomValue(resendWaitHintAtom);
  const getKeyStatus = useProviderKeyStatus();
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  const picked = useRef<ModelOption | null>(null);

  const index = messages.findIndex(({ id }) => id === messageId);
  const question = messages.slice(0, index + 1).findLast(({ role }) => role === 'user');
  // Files in the composer count too: moving the chat to a model that takes none would drop them.
  const followers = messages.filter(({ id }) => followerIds.includes(id));
  const files = [
    ...[question, ...followers].flatMap((message) => message?.imageAttachments ?? []),
    ...draftFiles,
  ];
  const runsPython = (model: ModelOption) => {
    if (!thread) return false;
    const settings =
      thread.settings.model === model.name
        ? thread.settings
        : getSettingsForModel(thread.settings, model.name, model);
    return canRunPython(
      user?.id ?? getAnonymousWorkspaceAccount(),
      settings,
      model.supportsTools,
      projectWithFiles
    );
  };
  const options = models
    .filter(
      (model) =>
        model.type === type &&
        // Signed out, a model runs only on the person's own key; the key rows offer the rest.
        (user || getKeyStatus(model.provider) !== 'missing')
    )
    .map((model) =>
      canModelReadFiles(model, files, runsPython(model))
        ? model
        : { ...model, disabled: true, disabledReason: "Can't read your files" }
    );

  const setOpen = (next: boolean) => {
    if (next && !canResend) toast.info(waitHint);
    else onOpenChange(next);
  };

  const arrowLabel = canResend ? 'Regenerate with another model' : waitHint;
  const picker = (
    <ModelCombobox
      models={options}
      value={value}
      title={trigger === 'failure' ? 'Try another model' : 'Regenerate with'}
      onlyType={type}
      open={open}
      onOpenChange={setOpen}
      onValueChange={(name) => {
        picked.current = options.find((model) => model.name === name) ?? null;
      }}
      // Sending removes this reply or error, and the picker with it, so the picker closes first.
      onClosed={(event) => {
        const model = picked.current;
        picked.current = null;
        if (model) {
          event.preventDefault();
          onPick(messageId, model);
        } else if (trigger === 'menus') event.preventDefault();
      }}
      onAddProviderKey={(provider) => {
        setByokProviderRequest(provider);
        openSettings('byok');
      }}
      contentClassName="w-80"
      trigger={
        trigger === 'menus' ? (
          <button type="button" tabIndex={-1} aria-hidden="true" className="invisible h-4 w-0" />
        ) : trigger === 'failure' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={!canResend}
            className="h-9 text-foreground aria-disabled:opacity-50 pointer-coarse:h-11">
            <ReplaceIcon />
            Try another model
          </Button>
        ) : (
          <TooltipTrigger asChild onFocus={keepTooltipForKeyboard}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-disabled={!canResend}
              className="h-7 w-6 rounded-l-none text-muted-foreground hover:text-foreground active:scale-[0.95] aria-disabled:opacity-50 data-[state=open]:bg-accent data-[state=open]:text-foreground pointer-coarse:h-9 pointer-coarse:w-9">
              <ChevronDownIcon className="size-3" />
              <span className="sr-only">Regenerate with another model</span>
            </Button>
          </TooltipTrigger>
        )
      }
    />
  );
  if (trigger !== 'arrow') return picker;

  return (
    <Tooltip>
      {picker}
      <TooltipContent side="bottom">{arrowLabel}</TooltipContent>
    </Tooltip>
  );
};

export default RegenerateWith;
