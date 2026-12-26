import { useEffect, useId, useRef, useState } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { ChevronsUpDownIcon } from 'lucide-react';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  assistantsAtom,
  loadAssistantsAtom,
  saveAssistantAtom,
  type AssistantForm as FormState,
} from '@/store';
import {
  AssistantProblemError,
  emptyAssistantDraft,
  getAssistantProblems,
  isSameDraft,
  MAX_ASSISTANT_INSTRUCTIONS,
  MAX_ASSISTANT_NAME,
  rebaseDraft,
  type Assistant,
  type AssistantDraft,
  type UnsavedAssistant,
} from '@/utils/assistants';
import { cn } from '@/utils';
import type { ByokProvider } from '@/utils/byok-vault';
import { focusOnceOpen } from '@/utils/focus-once-open';
import { describeSaveProblem } from '@/utils/save-status';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { getDisplayName, ModelCombobox, ModelLogo } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

interface AssistantFormProps {
  form: FormState;
  textModels: readonly ModelOption[];
  onAddProviderKey: (provider: ByokProvider) => void;
  onSaved: (assistant: Assistant, form: FormState) => void;
  /** Closes the form. `discarded` is the unsaved text it held, if any. */
  onCancel: (discarded?: UnsavedAssistant) => void;
}

const label = 'text-sm font-medium';

const AssistantForm = ({
  form,
  textModels,
  onAddProviderKey,
  onSaved,
  onCancel,
}: AssistantFormProps) => {
  const key = form.id ?? '';
  const assistants = useAtomValue(assistantsAtom);
  const [drafts, setDrafts] = useAtom(assistantDraftsAtom);
  const setForm = useSetAtom(assistantFormAtom);
  const saveAssistant = useSetAtom(saveAssistantAtom);
  const loadAssistants = useSetAtom(loadAssistantsAtom);
  const idPrefix = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const [wasSubmitted, setWasSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  const saved = assistants.find(({ id }) => id === form.id);
  const base = saved ?? emptyAssistantDraft;
  const unsaved = drafts[key];
  const draft = unsaved ? rebaseDraft(unsaved, saved) : base;
  const problems = getAssistantProblems(draft, assistants, saved?.id);
  const over = draft.instructions.trim().length - MAX_ASSISTANT_INSTRUCTIONS;
  const isNameTooLong = draft.name.trim().length > MAX_ASSISTANT_NAME;
  const nameError = wasSubmitted || isNameTooLong ? problems.name : undefined;
  // Too long shows as soon as it is, since the text is never cut.
  const instructionsError = wasSubmitted || over > 0 ? problems.instructions : undefined;
  const formError = saveError ?? (wasSubmitted ? problems.form : undefined);

  // Only when asked for: Settings opened for something else must not jump here.
  const shouldFocus = form.focus;
  useEffect(() => {
    if (!shouldFocus) return;
    const cancel = focusOnceOpen(form.id ? headingRef.current : nameRef.current, {
      preventScroll: true,
    });
    return cancel;
  }, [form.id, shouldFocus]);

  const update = (change: Partial<AssistantDraft>) => {
    const toDraft = ({ name, instructions, model }: AssistantDraft) => ({
      name,
      instructions,
      model,
    });
    const next: UnsavedAssistant = {
      ...toDraft(draft),
      ...change,
      base: saved ? toDraft(saved) : unsaved?.base,
    };
    setSaveError(undefined);
    setDrafts(({ [key]: _previous, ...others }) =>
      isSameDraft(next, base) ? others : { ...others, [key]: next }
    );
  };
  const forgetDraft = () => setDrafts(({ [key]: _done, ...others }) => others);

  const submit = async () => {
    if (isSaving) return;
    setWasSubmitted(true);
    setSaveError(undefined);
    if (problems.name || problems.instructions) {
      (problems.name ? nameRef : instructionsRef).current?.focus();
      return;
    }
    if (problems.form) return;
    setIsSaving(true);
    try {
      const assistant = await saveAssistant({ draft: unsaved ?? draft, id: form.id });
      forgetDraft();
      setForm(null);
      onSaved(assistant, form);
    } catch (error) {
      if (error instanceof AssistantProblemError) {
        // Another tab changed the list: with it loaded, the fields say what is wrong.
        void loadAssistants();
      } else {
        console.error('Failed to save an assistant', error);
        setSaveError(
          describeSaveProblem(
            "Couldn't save.",
            error,
            'Check that this browser allows site storage.'
          )
        );
      }
      setIsSaving(false);
    }
  };

  const listedModel = textModels.find(({ name }) => name === draft.model?.name);

  return (
    <form
      noValidate
      className="grid gap-4 rounded-lg border border-border/60 bg-background/60 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}>
      <div>
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="rounded-sm text-sm font-semibold outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring">
          {saved ? `Edit ${saved.name}` : 'New assistant'}
        </h3>
        {saved && (
          <p className="text-xs text-muted-foreground">Changes apply from your next message.</p>
        )}
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-name`} className={label}>
          Name
        </label>
        <Input
          ref={nameRef}
          id={`${idPrefix}-name`}
          value={draft.name}
          placeholder="Email writer"
          autoComplete="off"
          required
          aria-invalid={Boolean(nameError)}
          aria-describedby={nameError ? `${idPrefix}-name-error` : undefined}
          className="bg-background/70 aria-[invalid=true]:border-destructive pointer-coarse:h-11"
          onChange={(event) => update({ name: event.target.value })}
        />
        {nameError && (
          <p id={`${idPrefix}-name-error`} role="alert" className="text-xs text-destructive">
            {nameError}
          </p>
        )}
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-instructions`} className={label}>
          Instructions
        </label>
        <Textarea
          ref={instructionsRef}
          id={`${idPrefix}-instructions`}
          value={draft.instructions}
          placeholder="Write short, friendly emails. End with a clear next step."
          required
          aria-invalid={Boolean(instructionsError)}
          aria-describedby={`${instructionsError ? `${idPrefix}-instructions-error ` : ''}${idPrefix}-instructions-help`}
          className="max-h-[45dvh] min-h-32 resize-y bg-background/70 aria-[invalid=true]:border-destructive"
          onChange={(event) => update({ instructions: event.target.value })}
        />
        {instructionsError && (
          <p
            id={`${idPrefix}-instructions-error`}
            role="alert"
            className="text-xs text-destructive">
            {instructionsError}
          </p>
        )}
        <p
          id={`${idPrefix}-instructions-help`}
          className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
          <span>Sent to the provider with each message.</span>
          <span className={cn('tabular-nums', over > 0 && 'text-destructive')}>
            {over > 0
              ? `${over.toLocaleString('en-US')} over the limit`
              : `${draft.instructions.trim().length.toLocaleString('en-US')} / ${MAX_ASSISTANT_INSTRUCTIONS.toLocaleString('en-US')}`}
          </span>
        </p>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-model`} className={label}>
          Preferred model (optional)
        </label>
        <ModelCombobox
          models={textModels}
          value={draft.model?.name ?? ''}
          onlyType="text"
          onValueChange={(name) => {
            const model = textModels.find((option) => option.name === name);
            if (model) {
              update({ model: { name, provider: model.provider, text: getDisplayName(model) } });
            }
          }}
          onAddProviderKey={onAddProviderKey}
          trigger={
            <Button
              id={`${idPrefix}-model`}
              type="button"
              variant="outline"
              role="combobox"
              aria-describedby={draft.model ? `${idPrefix}-model-help` : undefined}
              className="w-full justify-between bg-background/70 font-normal pointer-coarse:h-11">
              <span className="flex min-w-0 items-center gap-2">
                {draft.model && <ModelLogo model={listedModel ?? draft.model} />}
                <span className={cn('truncate', !draft.model && 'text-muted-foreground')}>
                  {draft.model?.text ?? "Chat's model"}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
            </Button>
          }
        />
        {draft.model && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p id={`${idPrefix}-model-help`} className="text-xs text-muted-foreground">
              Picking this assistant switches the chat to this model.
            </p>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs font-medium pointer-coarse:min-h-11"
              onClick={() => {
                update({ model: undefined });
                document.getElementById(`${idPrefix}-model`)?.focus();
              }}>
              Clear<span className="sr-only"> preferred model</span>
            </Button>
          </div>
        )}
      </div>

      {formError && (
        <p role="alert" className="text-xs text-destructive">
          {formError}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="pointer-coarse:h-11"
          onClick={() => {
            forgetDraft();
            onCancel(unsaved);
          }}>
          Cancel
        </Button>
        {/* Pressable with problems left, so pressing it can say what they are. */}
        <Button type="submit" className="pointer-coarse:h-11" aria-disabled={isSaving}>
          Save
        </Button>
      </div>
    </form>
  );
};

export default AssistantForm;
