import { useRef, useState } from 'react';
import { useAtomValue } from 'jotai';

import { workspaceReadyAtom } from '@/store';
import { Spinner } from '@/components/ui/spinner';
import { Button } from '@/components/ui/button';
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
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { InlineButton } from '@/components/AppSidebar/UserSettings/BackupShared';
import type { ConfirmState } from '@/components/AppSidebar/UserSettings/shared';
import { features } from '@/utils/features';

interface ConfirmActionDialogProps {
  confirm: ConfirmState;
  onConfirm: () => void;
  /** Opens the backup, offered before chats are deleted. */
  onBackUp: () => void;
  /** Takes focus when the confirmed action removed the button that asked. */
  getFallbackFocus: () => HTMLElement | null;
}

const ConfirmActionDialog = ({
  confirm,
  onConfirm,
  onBackUp,
  getFallbackFocus,
}: ConfirmActionDialogProps) => {
  const returnFocus = useReturnFocus(getFallbackFocus);
  const { isPending } = confirm;
  const isOpen = confirm.dangerAction !== null || confirm.providerToRemove !== null;
  // What it asks stays while it closes, or its last frames would ask about something else.
  const [asked, setAsked] = useState(confirm);
  if (
    isOpen &&
    (asked.dangerAction !== confirm.dangerAction ||
      asked.providerToRemove !== confirm.providerToRemove)
  ) {
    setAsked(confirm);
  }
  const { dangerAction, providerToRemove } = asked;
  const isReady = useAtomValue(workspaceReadyAtom);
  const wantsBackup = useRef(false);
  const deletesChats = dangerAction === 'delete-chats' || dangerAction === 'reset-data';

  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          confirm.setDangerAction(null);
          confirm.setProviderToRemove(null);
        }
      }}>
      <AlertDialogContent
        {...returnFocus}
        onCloseAutoFocus={(event) => {
          returnFocus.onCloseAutoFocus(event);
          // Once focus is back on the delete button, where closing the backup returns it.
          if (wantsBackup.current) onBackUp();
          wantsBackup.current = false;
        }}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {providerToRemove === 'openrouter'
              ? 'Remove OpenRouter?'
              : providerToRemove
                ? providerToRemove === 'firecrawl'
                  ? 'Remove your Firecrawl key?'
                  : 'Remove this provider key?'
                : dangerAction === 'remove-keys'
                  ? 'Remove your saved keys?'
                  : dangerAction === 'delete-chats'
                    ? 'Delete all chats?'
                    : 'Delete everything?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {providerToRemove === 'openrouter'
              ? 'OpenRouter is removed from this browser. Its key stays in your OpenRouter account.'
              : providerToRemove
                ? 'This key will be permanently deleted from this browser.'
                : dangerAction === 'remove-keys'
                  ? 'Every saved key, including tool keys, is deleted from this browser. You can add them again later.'
                  : dangerAction === 'delete-chats'
                    ? 'Every chat and message will be permanently deleted from this browser. Your memories stay.'
                    : `Every chat, project, assistant, memory, ${features.savedReports ? 'saved report, ' : ''}saved setting, theme preference, and your own keys will be permanently deleted from this browser.`}
          </AlertDialogDescription>
          {deletesChats && isReady && (
            <p className="text-sm">
              Want a copy first?{' '}
              <InlineButton
                disabled={isPending}
                onClick={() => {
                  wantsBackup.current = true;
                  confirm.setDangerAction(null);
                }}>
                Back up everything
              </InlineButton>
              .
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button type="button" variant="secondary" disabled={isPending}>
              Cancel
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={(event) => {
                event.preventDefault();
                onConfirm();
              }}>
              {isPending ? <Spinner aria-hidden="true" /> : null}
              {isPending
                ? 'Working…'
                : providerToRemove === 'openrouter'
                  ? 'Remove'
                  : providerToRemove
                    ? 'Remove key'
                    : dangerAction === 'remove-keys'
                      ? 'Remove saved keys'
                      : dangerAction === 'delete-chats'
                        ? 'Delete all chats'
                        : 'Delete everything'}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default ConfirmActionDialog;
