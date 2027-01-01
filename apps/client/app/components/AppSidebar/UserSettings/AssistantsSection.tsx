import { useEffect, useRef, useState, type RefObject } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { BotIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  assistantsAtom,
  deleteAssistantAtom,
  restoreAssistantAtom,
  workspaceReadyAtom,
  type AssistantForm as FormState,
  type AssistantNotice,
} from '@/store';
import {
  ASSISTANT_LIMIT_TEXT,
  MAX_ASSISTANTS,
  sortAssistants,
  type Assistant,
  type UnsavedAssistant,
} from '@/utils/assistants';
import type { ByokProvider } from '@/utils/byok-vault';
import { describeSaveProblem } from '@/utils/save-status';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import AssistantForm from '@/components/AppSidebar/UserSettings/AssistantForm';
import { Button } from '@/components/ui/button';
import AssistantNoticeText from '@/components/AssistantNoticeText';
import SettingsCard from '@/components/SettingsCard';
import UseForNewChats from './UseForNewChats';

interface AssistantsSectionProps {
  sectionRef: RefObject<HTMLElement | null>;
  textModels: readonly ModelOption[];
  /** The one new chats start with, when it is one of these. */
  defaultId?: string;
  isDefaultLoading: boolean;
  onUse: (assistant: Assistant) => void;
  /** What using one did to the default model. */
  notice: AssistantNotice | null;
  onAddProviderKey: (provider: ByokProvider) => void;
  /** Scrolls the section into view as its form takes the list's place. */
  onFormOpen: () => void;
  /** Takes over after a save that began in a chat. False leaves the list to show it. */
  onSavedFromChat: (assistant: Assistant, form: FormState) => boolean;
}

const STORAGE_PROBLEM = 'Check that this browser allows site storage.';

const iconButton =
  'size-8 shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11';

const AssistantsSection = ({
  sectionRef,
  textModels,
  defaultId,
  isDefaultLoading,
  onUse,
  notice,
  onAddProviderKey,
  onFormOpen,
  onSavedFromChat,
}: AssistantsSectionProps) => {
  const assistants = useAtomValue(assistantsAtom);
  // Not on a page that opens no chats, such as the one for an unknown address.
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const [form, setForm] = useAtom(assistantFormAtom);
  const [drafts, setDrafts] = useAtom(assistantDraftsAtom);
  const deleteAssistant = useSetAtom(deleteAssistantAtom);
  const restoreAssistant = useSetAtom(restoreAssistantAtom);
  // Kept while Settings is open, each with its own Undo.
  const [deleted, setDeleted] = useState<Assistant[]>([]);
  const [discarded, setDiscarded] = useState<{ form: FormState; draft: UnsavedAssistant } | null>(
    null
  );
  // Toasts are hidden from screen readers while Settings is open.
  const [status, setStatus] = useState('');
  /** Which control takes focus once it is on the page, by its `data-focus`. */
  const nextFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!nextFocus.current) return;
    const target = sectionRef.current?.querySelector<HTMLElement>(
      `[data-focus="${CSS.escape(nextFocus.current)}"]`
    );
    if (!target) return;
    nextFocus.current = null;
    target.focus();
  });

  const isFull = assistants.length >= MAX_ASSISTANTS;
  const isFormStale =
    form !== null &&
    !drafts[form.id ?? ''] &&
    (form.id ? !assistants.some(({ id }) => id === form.id) : isFull);
  useEffect(() => {
    if (isFormStale) setForm(null);
  }, [isFormStale, setForm]);

  const openForm = (id?: string) => {
    setDiscarded(null);
    setForm({ id, focus: true });
    onFormOpen();
  };

  const remove = async (assistant: Assistant) => {
    try {
      await deleteAssistant(assistant.id);
      nextFocus.current = `undo:${assistant.id}`;
      setDeleted((current) => [...current, assistant]);
      setStatus(`Deleted ${assistant.name}. Chats using it now answer as Normal.`);
    } catch (error) {
      console.error('Failed to delete an assistant', error);
      toast.error(
        describeSaveProblem(`Couldn't delete ${assistant.name}.`, error, STORAGE_PROBLEM)
      );
    }
  };

  const undoRemove = async (assistant: Assistant) => {
    try {
      const { name } = await restoreAssistant(assistant);
      nextFocus.current = `edit:${assistant.id}`;
      setDeleted((current) => current.filter(({ id }) => id !== assistant.id));
      setStatus(`${name} is back.`);
    } catch (error) {
      console.error('Failed to restore an assistant', error);
      toast.error(
        describeSaveProblem(`Couldn't bring back ${assistant.name}.`, error, STORAGE_PROBLEM)
      );
    }
  };

  const savedIds = new Set(assistants.map(({ id }) => id));
  const deletedIds = new Set(deleted.map(({ id }) => id));
  // A deleted one keeps its place in the list.
  const rows = sortAssistants([...assistants, ...deleted.filter(({ id }) => !savedIds.has(id))]);

  return (
    <SettingsCard
      ref={sectionRef}
      icon={BotIcon}
      title="Your assistants"
      description="Saved only in this browser.">
      <p role="status" className="sr-only">
        {status}
      </p>

      {!workspaceReady ? (
        <p className="text-sm text-muted-foreground">Open a chat to see your assistants.</p>
      ) : form && !isFormStale ? (
        <AssistantForm
          key={form.id ?? ''}
          form={form}
          textModels={textModels}
          onAddProviderKey={onAddProviderKey}
          onSaved={(assistant, from) => {
            if (onSavedFromChat(assistant, from)) return;
            const text = `${assistant.name} ${from.id ? 'updated' : 'is ready'}`;
            nextFocus.current = `edit:${assistant.id}`;
            setStatus(text);
            toast.success(text);
          }}
          onCancel={(draft) => {
            nextFocus.current = draft ? 'undo-discard' : form.id ? `edit:${form.id}` : 'new';
            setDiscarded(draft ? { form, draft } : null);
            setForm(null);
          }}
        />
      ) : (
        <div className="grid gap-4">
          {discarded && (
            <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-(--glass-inset) py-1.5 pr-1.5 pl-3">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">Changes discarded.</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0 pointer-coarse:h-11"
                data-focus="undo-discard"
                aria-label="Undo discarding your changes"
                onClick={() => {
                  setDrafts((current) => ({
                    ...current,
                    [discarded.form.id ?? '']: discarded.draft,
                  }));
                  setForm({ ...discarded.form, focus: true });
                  setDiscarded(null);
                  onFormOpen();
                }}>
                Undo
              </Button>
            </div>
          )}
          {rows.length ? (
            <ul className="grid gap-2.5">
              {rows.map((assistant) =>
                deletedIds.has(assistant.id) && !savedIds.has(assistant.id) ? (
                  <li
                    key={assistant.id}
                    className="flex items-center gap-3 rounded-lg border border-dashed border-border/60 py-1.5 pr-1.5 pl-3">
                    <p className="min-w-0 flex-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      Deleted {assistant.name}.{' '}
                      {isFull
                        ? 'To undo this, delete another assistant first.'
                        : 'Chats using it now answer as Normal.'}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="shrink-0 pointer-coarse:h-11"
                      data-focus={`undo:${assistant.id}`}
                      aria-label={`Undo deleting ${assistant.name}`}
                      disabled={isFull}
                      onClick={() => void undoRemove(assistant)}>
                      Undo
                    </Button>
                  </li>
                ) : (
                  <li
                    key={assistant.id}
                    className="flex items-center gap-1 rounded-lg border border-border/60 bg-(--glass-inset) py-1.5 pr-1.5 pl-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">
                        {assistant.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {drafts[assistant.id] && 'Unsaved changes · '}
                        {assistant.model?.text ?? "Chat's model"}
                      </p>
                    </div>
                    <UseForNewChats
                      name={assistant.name}
                      isUsed={assistant.id === defaultId}
                      disabled={isDefaultLoading}
                      onUse={() => onUse(assistant)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={iconButton}
                      data-focus={`edit:${assistant.id}`}
                      title="Edit"
                      aria-label={`Edit ${assistant.name}`}
                      onClick={() => openForm(assistant.id)}>
                      <PencilIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={`${iconButton} hover:text-destructive`}
                      title="Delete"
                      aria-label={`Delete ${assistant.name}`}
                      onClick={() => void remove(assistant)}>
                      <Trash2Icon className="size-4" />
                    </Button>
                  </li>
                )
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Save instructions you use often, like an email writer or a code reviewer.
            </p>
          )}
          <div className="has-[p:empty]:absolute">
            <AssistantNoticeText notice={notice} onAddProviderKey={onAddProviderKey} />
          </div>
          {isFull && <p className="text-xs text-muted-foreground">{ASSISTANT_LIMIT_TEXT}</p>}
          <Button
            type="button"
            variant="outline"
            className="justify-self-start pointer-coarse:h-11"
            data-focus="new"
            disabled={isFull && !drafts['']}
            onClick={() => openForm()}>
            <PlusIcon className="size-4" />
            {drafts[''] ? 'Continue new assistant' : 'New assistant'}
          </Button>
        </div>
      )}
    </SettingsCard>
  );
};

export default AssistantsSection;
