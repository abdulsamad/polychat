import { useEffect, useId, useRef, useState } from 'react';

import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useBackDismiss } from '@/hooks/useBackDismiss';

interface MessageEditorProps {
  initialValue: string;
  /** How many messages come after this one; sending replaces them. */
  messagesAfter: number;
  /** Said instead, when sending does something else. */
  note?: string;
  /** False while a reply is running or queued. */
  canSend: boolean;
  /** Why sending waits, when it does. */
  waitHint?: string;
  onCancel: () => void;
  /** Returns whether the edit was accepted, so the editor stays open if it was not. */
  onSend: (content: string) => Promise<boolean>;
}

export const describeReplaced = (count: number, subject = 'Sending') =>
  count === 1
    ? `${subject} replaces the reply after this.`
    : `${subject} replaces the ${count} messages after this.`;

/** Edits a sent message in place. Cmd or Ctrl+Enter sends, Escape cancels. */
const MessageEditor = ({
  initialValue,
  messagesAfter,
  note = messagesAfter > 0 ? describeReplaced(messagesAfter) : undefined,
  canSend,
  waitHint = 'Wait for the current reply to finish',
  onCancel,
  onSend,
}: MessageEditorProps) => {
  const [draft, setDraft] = useState(initialValue);
  const [isConfirmingDiscard, setIsConfirmingDiscard] = useState(false);
  // The back button is easy to press by accident, so it never drops typed text unasked.
  useBackDismiss(() => (draft === initialValue ? onCancel() : setIsConfirmingDiscard(true)), true);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const warningId = useId();

  // Open with the caret at the end, ready to keep typing.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);

  const send = () => {
    if (!draft.trim()) return;
    if (canSend) void onSend(draft);
    else toast.info(waitHint);
  };

  return (
    <form
      data-no-pull
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="w-full max-w-2xl origin-top-right animate-in rounded-2xl border border-border bg-card p-2 shadow-sm fade-in-0 zoom-in-95 duration-150 ease-[var(--ease-out)] motion-reduce:animate-none">
      <Textarea
        ref={fieldRef}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Keys that pick or cancel an IME candidate are the input method's, not the editor's.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          }
        }}
        aria-label="Edit message"
        aria-describedby={note ? warningId : undefined}
        rows={3}
        className="max-h-80 min-h-20 resize-none border-0 bg-transparent px-2 shadow-none [field-sizing:content] focus-visible:ring-0"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1">
        {note && (
          <p id={warningId} className="text-xs text-muted-foreground">
            {note}
          </p>
        )}
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pointer-coarse:h-11"
            onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            className="aria-disabled:opacity-50 pointer-coarse:h-11"
            disabled={!draft.trim()}
            // Pressable while it waits, to say why: a title never shows on touch.
            aria-disabled={!canSend}
            title={canSend ? undefined : waitHint}>
            Send
          </Button>
        </div>
      </div>
      <AlertDialog open={isConfirmingDiscard} onOpenChange={setIsConfirmingDiscard}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // With no trigger to return to, focus would fall to the page.
            event.preventDefault();
            fieldRef.current?.focus({ preventScroll: true });
          }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>The message stays as it was.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={onCancel}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
};

export default MessageEditor;
