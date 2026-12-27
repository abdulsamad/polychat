import { useEffect, useId, useRef, useState } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useNavigate } from 'react-router';

import { focusMovedChat, focusProjectRow } from '@/components/AppSidebar/chat-row';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useProjects } from '@/hooks/useProjects';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import {
  movedChatAtom,
  projectDraftsAtom,
  projectFormAtom,
  projectsAtom,
  saveProjectAtom,
} from '@/store/projects';
import { cn } from '@/utils';
import {
  emptyProjectDraft,
  getProjectProblems,
  MAX_PROJECT_INSTRUCTIONS,
  MAX_PROJECT_NAME,
  rebaseProjectDraft,
  type ProjectDraft,
} from '@/utils/projects';
import { describeSaveProblem } from '@/utils/save-status';

const label = 'text-sm font-medium';

type Form = NonNullable<ReturnType<typeof useAtomValue<typeof projectFormAtom>>>;

const Fields = ({ form, onCreate }: { form: Form; onCreate: (id: string) => void }) => {
  const key = form.id ?? '';
  const projects = useAtomValue(projectsAtom);
  const [drafts, setDrafts] = useAtom(projectDraftsAtom);
  const setForm = useSetAtom(projectFormAtom);
  const saveProject = useSetAtom(saveProjectAtom);
  const setMoved = useSetAtom(movedChatAtom);
  const { moveChat } = useProjects();
  const navigate = useNavigate();
  const idPrefix = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const [wasSubmitted, setWasSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  const saved = projects.find(({ id }) => id === form.id);
  const unsaved = drafts[key];
  const draft = unsaved ? rebaseProjectDraft(unsaved, saved) : (saved ?? emptyProjectDraft);
  const problems = getProjectProblems(draft);
  const length = draft.instructions.trim().length;
  const over = length - MAX_PROJECT_INSTRUCTIONS;
  const nameError =
    wasSubmitted || draft.name.trim().length > MAX_PROJECT_NAME ? problems.name : undefined;

  const update = (change: Partial<ProjectDraft>) => {
    setSaveError(undefined);
    setDrafts((others) => ({
      ...others,
      [key]: {
        name: draft.name,
        instructions: draft.instructions,
        ...change,
        base: saved ? { name: saved.name, instructions: saved.instructions } : unsaved?.base,
      },
    }));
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
    setIsSaving(true);
    try {
      const project = await saveProject({ draft: unsaved ?? draft, id: form.id });
      forgetDraft();
      if (!form.id) onCreate(project.id);
      setForm(null);
      if (form.threadId) {
        setMoved({ id: form.threadId, metadata: { projectId: project.id } });
        if (!(await moveChat(form.threadId, project))) setMoved(null);
      } else if (!form.id) navigate(`/project/${project.id}`, { state: { isNew: true } });
    } catch (error) {
      console.error('Failed to save a project', error);
      setSaveError(
        describeSaveProblem("Couldn't save.", error, 'Check that this browser allows site storage.')
      );
      setIsSaving(false);
    }
  };

  return (
    <form
      noValidate
      // Reaches past its content, so scrolling doesn't cut the fields' focus rings.
      className="-mx-5 -mb-1 grid min-h-0 gap-4 overflow-y-auto px-5 pb-1 sm:-mx-6 sm:px-6"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}>
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>{form.id ? 'Edit project' : 'New project'}</DialogTitle>
        <DialogDescription>
          {form.id
            ? 'Changes apply from your next message.'
            : 'Keeps chats about one subject together.'}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-name`} className={label}>
          Name
        </label>
        <Input
          ref={nameRef}
          id={`${idPrefix}-name`}
          value={draft.name}
          placeholder="Trip to Japan"
          autoComplete="off"
          required
          aria-invalid={Boolean(nameError)}
          aria-describedby={nameError ? `${idPrefix}-name-error` : undefined}
          className="aria-[invalid=true]:border-destructive pointer-coarse:h-11"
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
          Instructions (optional)
        </label>
        <Textarea
          ref={instructionsRef}
          id={`${idPrefix}-instructions`}
          value={draft.instructions}
          placeholder="Two weeks in April, two adults and a child. We like food and short walks."
          aria-invalid={over > 0}
          aria-describedby={`${over > 0 ? `${idPrefix}-instructions-error ` : ''}${idPrefix}-instructions-help`}
          className="max-h-[40dvh] min-h-32 resize-y aria-[invalid=true]:border-destructive"
          onChange={(event) => update({ instructions: event.target.value })}
        />
        {over > 0 && (
          <p
            id={`${idPrefix}-instructions-error`}
            role="alert"
            className="text-xs text-destructive">
            {problems.instructions}
          </p>
        )}
        <div className="flex items-start justify-between gap-x-3 text-xs text-muted-foreground">
          <p id={`${idPrefix}-instructions-help`}>
            Sent with each message in this project&apos;s chats, after the assistant&apos;s
            instructions. If they disagree, the project wins. Image and video models and the
            translator don&apos;t use them.
          </p>
          <p className={cn('shrink-0 tabular-nums', over > 0 && 'text-destructive')}>
            {over > 0
              ? `${over.toLocaleString('en-US')} over the limit`
              : `${length.toLocaleString('en-US')} / ${MAX_PROJECT_INSTRUCTIONS.toLocaleString('en-US')}`}
          </p>
        </div>
      </div>

      {saveError && (
        <p role="alert" className="text-xs text-destructive">
          {saveError}
        </p>
      )}
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button
          type="button"
          variant="outline"
          className="pointer-coarse:h-11"
          onClick={() => {
            forgetDraft();
            setForm(null);
          }}>
          Cancel
        </Button>
        {/* Pressable with problems left, so pressing it can say what they are. */}
        <Button type="submit" className="pointer-coarse:h-11" aria-disabled={isSaving}>
          {form.id ? 'Save' : 'Create'}
        </Button>
      </DialogFooter>
    </form>
  );
};

/** The window a project is made or edited in, opened with `projectFormAtom` from anywhere. */
const ProjectForm = () => {
  const [form, setForm] = useAtom(projectFormAtom);
  // Still shown while it closes.
  const [shown, setShown] = useState(form);
  useEffect(() => {
    if (form) setShown(form);
  }, [form]);
  const current = form ?? shown;
  const createdId = useRef<string>(undefined);
  const returnFocus = useReturnFocus();

  return (
    <Dialog open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
      <DialogContent
        {...returnFocus}
        onCloseAutoFocus={(event) => {
          // The page of a new project takes focus itself.
          if (document.activeElement?.matches('main h1')) {
            event.preventDefault();
            return;
          }
          returnFocus.onCloseAutoFocus(event);
          focusProjectRow(current?.id);
          if (current?.threadId) focusMovedChat(current.threadId, createdId.current);
        }}
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col rounded-2xl max-sm:p-5">
        {current && <Fields form={current} onCreate={(id) => (createdId.current = id)} />}
      </DialogContent>
    </Dialog>
  );
};

export default ProjectForm;
