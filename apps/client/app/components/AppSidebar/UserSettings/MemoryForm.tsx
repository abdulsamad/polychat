import { useEffect, useId, useRef, useState } from 'react';

import { cleanMemory, MAX_MEMORY_CHARS } from 'utils';

import { useBackDismiss } from '@/hooks/useBackDismiss';
import { cn } from '@/utils';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { getMemoryProblem, MemoryProblemError, type Memory } from '@/utils/memories';
import { isStorageFull } from '@/utils/save-status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/** The counter waits until it is of use. */
const COUNT_FROM = MAX_MEMORY_CHARS - 50;

interface MemoryFormProps {
  memories: readonly Memory[];
  /** The one it changes, unless it adds one. */
  id?: Memory['id'];
  text: string;
  onTextChange: (text: string) => void;
  onSave: (text: string) => Promise<void>;
  onCancel?: () => void;
}

/** Writes a new memory, or changes one in its place in the list. */
const MemoryForm = ({ memories, id, text, onTextChange, onSave, onCancel }: MemoryFormProps) => {
  const fieldId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [wasSubmitted, setWasSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [wasAdded, setWasAdded] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const isSaving = useRef(false);
  const isEdit = Boolean(onCancel);
  // One left open is no longer what the back button closes.
  useBackDismiss(() => onCancel?.(), isEdit && hasFocus);

  const { length } = cleanMemory(text);
  const over = length - MAX_MEMORY_CHARS;
  const problem = getMemoryProblem(text, memories, id);
  const error = saveError ?? (wasSubmitted || over > 0 ? problem : undefined);
  const count = length >= COUNT_FROM ? `${length} / ${MAX_MEMORY_CHARS}` : undefined;
  const message = error ?? count ?? (wasAdded ? 'Added' : undefined);

  // An open keyboard leaves little room, so what is typed and said is brought into view as the
  // keyboard opens, the text grows or a message comes.
  useEffect(() => {
    const form = formRef.current;
    const page = form?.closest('.settings-page');
    if (!form || !page) return;
    const reveal = () => {
      if (!form.contains(document.activeElement)) return;
      form.scrollIntoView({ block: 'nearest' });
      // Where the form doesn't fit, its top with the message matters most.
      form.firstElementChild?.scrollIntoView({ block: 'nearest' });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(page);
    observer.observe(form);
    return () => observer.disconnect();
  }, [error]);

  useEffect(() => {
    if (!wasAdded) return;
    const timer = setTimeout(() => setWasAdded(false), 2000);
    return () => clearTimeout(timer);
  }, [wasAdded]);

  const submit = async () => {
    if (isSaving.current) return;
    setWasSubmitted(true);
    setSaveError(undefined);
    if (problem) {
      fieldRef.current?.focus();
      return;
    }
    isSaving.current = true;
    try {
      await onSave(text);
      setWasSubmitted(false);
      setWasAdded(!isEdit);
    } catch (failure) {
      if (failure instanceof MemoryProblemError) setSaveError(failure.message);
      else {
        console.error('Failed to save a memory', failure);
        // Short, as it has one line.
        setSaveError(
          isStorageFull(failure)
            ? 'No space left. Delete a large chat.'
            : "Couldn't save. Is site storage allowed?"
        );
      }
    } finally {
      isSaving.current = false;
    }
  };

  return (
    <form
      ref={formRef}
      noValidate
      // Settings leaves Escape to it.
      {...(isEdit && { [OWN_ESCAPE_ATTRIBUTE]: '' })}
      className="grid min-w-0 scroll-my-5 gap-1.5"
      onFocus={() => setHasFocus(true)}
      onBlur={() => setHasFocus(false)}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onCancel?.();
      }}>
      <div className="flex scroll-mt-3 items-center justify-between gap-3">
        <label
          htmlFor={fieldId}
          // On a phone a problem needs the whole line, or it would take two and move the list.
          className={cn('text-sm font-medium', error && over <= 0 && 'max-md:sr-only')}>
          {isEdit ? 'Edit memory' : 'New memory'}
        </label>
        {/* Up here, as an open keyboard may cover what is under the field. */}
        {message && (
          <p
            id={`${fieldId}-message`}
            // Not a count that changes with every key.
            role={error && over <= 0 ? 'alert' : undefined}
            className={cn(
              'text-xs/5 text-muted-foreground tabular-nums',
              error && 'text-destructive'
            )}>
            {message}
          </p>
        )}
        {over > 0 && (
          <span role="alert" className="sr-only">
            Too long to save.
          </span>
        )}
      </div>
      <Textarea
        ref={fieldRef}
        id={fieldId}
        data-focus={id ? `field:${id}` : 'new'}
        rows={isEdit ? 1 : 2}
        value={text}
        placeholder="I'm vegetarian and usually cook for two."
        required
        enterKeyHint="done"
        aria-invalid={Boolean(error)}
        aria-describedby={
          cn(message && `${fieldId}-message`, !isEdit && `${fieldId}-hint`) || undefined
        }
        className={cn(
          '[field-sizing:content] max-h-48 resize-none bg-(--glass-inset) [overflow-wrap:anywhere] short:max-h-24 aria-[invalid=true]:border-destructive',
          isEdit ? 'min-h-10 pointer-coarse:min-h-11' : 'min-h-[4.125rem]'
        )}
        onChange={(event) => {
          setWasSubmitted(false);
          setSaveError(undefined);
          setWasAdded(false);
          onTextChange(event.target.value);
        }}
        onKeyDown={(event) => {
          // A memory is one line.
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void submit();
        }}
      />
      <div className="flex items-center gap-3">
        {!isEdit && (
          <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
            No passwords or other secrets.
          </p>
        )}
        <div
          className="ml-auto flex shrink-0 items-center gap-2"
          // The field keeps the focus, to go on typing and so that nothing moves under the tap.
          onMouseDown={(event) => event.preventDefault()}>
          {onCancel && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={onCancel}>
              Cancel
            </Button>
          )}
          {/* Pressable with a problem left, so pressing it can say what it is. */}
          <Button
            type="submit"
            size="sm"
            variant={isEdit ? 'default' : 'outline'}
            className="pointer-coarse:h-11">
            {isEdit ? 'Save' : 'Add memory'}
          </Button>
        </div>
      </div>
    </form>
  );
};

export default MemoryForm;
