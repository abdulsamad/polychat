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
import type { ConfirmState } from '@/components/AppSidebar/UserSettings/shared';

interface ConfirmActionDialogProps {
  confirm: ConfirmState;
  onConfirm: () => void;
  /** Takes focus when the confirmed action removed the button that asked. */
  getFallbackFocus: () => HTMLElement | null;
}

const ConfirmActionDialog = ({
  confirm,
  onConfirm,
  getFallbackFocus,
}: ConfirmActionDialogProps) => {
  const returnFocus = useReturnFocus(getFallbackFocus);
  const { dangerAction, providerToRemove, isPending } = confirm;

  return (
    <AlertDialog
      open={dangerAction !== null || providerToRemove !== null}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          confirm.setDangerAction(null);
          confirm.setProviderToRemove(null);
        }
      }}>
      <AlertDialogContent {...returnFocus}>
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
                    ? 'Every chat and message will be permanently deleted from this browser.'
                    : 'Every chat, assistant, saved setting, theme preference, and your own keys will be permanently deleted from this browser.'}
          </AlertDialogDescription>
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
                    : 'Continue'}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default ConfirmActionDialog;
