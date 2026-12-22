import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

interface DeleteAlertProps {
  children?: React.ReactNode;
  onDelete: (deleteAllDemo: boolean) => void;
  onCancel?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  isDemo?: boolean;
  /** The chat's name, so a mistaken press shows. */
  name?: string | null;
  onCloseAutoFocus?: (event: Event) => void;
  /** Forks made from this chat. They are separate chats, so they stay. */
  forkCount?: number;
}

const DeleteAlert = ({
  children,
  onDelete,
  onCancel,
  open,
  onOpenChange,
  isDemo,
  name,
  onCloseAutoFocus,
  forkCount = 0,
}: DeleteAlertProps) => {
  const [deleteAllDemo, setDeleteAllDemo] = useState(false);

  useEffect(() => {
    if (!open) setDeleteAllDemo(false);
  }, [open]);

  return (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    {children && <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>}
    <AlertDialogContent
      onCloseAutoFocus={onCloseAutoFocus}
      className="origin-center max-w-sm gap-3 p-5 duration-150 data-[state=open]:slide-in-from-top-2 data-[state=closed]:slide-out-to-top-2">
      <AlertDialogHeader>
        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
        <AlertDialogDescription>
          This action cannot be undone. This will permanently delete{' '}
          {name ? <span className="font-medium break-words text-foreground">{name}</span> : 'this chat'}.
          {forkCount > 0 &&
            ` Its ${forkCount === 1 ? 'fork stays' : `${forkCount} forks stay`} as separate chats.`}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {isDemo && (
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Checkbox
            checked={deleteAllDemo}
            onCheckedChange={(checked) => setDeleteAllDemo(checked === true)}
          />
          Delete all demo chats
        </label>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel asChild>
          <Button
            variant="secondary"
            onClick={(ev) => {
              ev.stopPropagation();
              onCancel?.();
            }}>
            Cancel
          </Button>
        </AlertDialogCancel>
        <AlertDialogAction
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          onClick={(ev) => {
            ev.stopPropagation();
            onDelete(deleteAllDemo);
          }}>
          Delete
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  );
};

export default DeleteAlert;
