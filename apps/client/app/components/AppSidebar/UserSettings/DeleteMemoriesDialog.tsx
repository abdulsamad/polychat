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

interface DeleteMemoriesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => Promise<void>;
  /** Gives the focus back, as the button that opened it may be gone. */
  onReturnFocus: () => void;
}

const DeleteMemoriesDialog = ({
  open,
  onOpenChange,
  onDelete,
  onReturnFocus,
}: DeleteMemoriesDialogProps) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onReturnFocus();
      }}>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete all memories?</AlertDialogTitle>
        <AlertDialogDescription>
          They will be permanently deleted from this browser. Your chats stay.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel asChild>
          <Button type="button" variant="secondary" className="pointer-coarse:h-11">
            Cancel
          </Button>
        </AlertDialogCancel>
        <AlertDialogAction asChild>
          <Button
            type="button"
            variant="destructive"
            className="pointer-coarse:h-11"
            onClick={(event) => {
              // Closed once they are gone, so focus doesn't go back to a button that goes.
              event.preventDefault();
              void onDelete().finally(() => onOpenChange(false));
            }}>
            Delete all memories
          </Button>
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export default DeleteMemoriesDialog;
