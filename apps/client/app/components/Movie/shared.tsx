import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { MovieCostEstimate } from 'utils';
import { LoaderCircleIcon } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/utils';
import { isStorageFull } from '@/utils/save-status';
import { MovieInUseError } from '@/hooks/useMovieUniverse';
import { useIsMobile } from '@/hooks/use-mobile';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

/** Shows a failed Movie Maker action. Records in use list what still points at them. */
export const reportMovieError = (error: unknown, fallback: string) => {
  if (error instanceof MovieInUseError) {
    toast.error(fallback, {
      description: `Still used by ${error.usages
        .slice(0, 4)
        .map(({ label }) => label)
        .join(', ')}${error.usages.length > 4 ? ` and ${error.usages.length - 4} more` : ''}.`,
    });
    return;
  }
  console.error(fallback, error);
  if (isStorageFull(error)) {
    toast.error(fallback, { description: 'This device is out of storage space.' });
    return;
  }
  toast.error(fallback, {
    description:
      error instanceof Error && !(error instanceof DOMException) && error.message
        ? error.message
        : undefined,
  });
};

interface FieldProps {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string, describedBy?: string) => ReactNode;
}

/** A labelled control. The render prop receives the control id and its hint id. */
export const Field = ({ label, hint, className, children }: FieldProps) => {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
};

export const SectionHeader = ({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) => (
  <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      <h2 className="text-lg leading-tight font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      {description && (
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>
      )}
    </div>
    {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
  </header>
);

export const EmptyState = ({
  icon,
  title,
  description,
  actions,
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}) => (
  <section className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-10 text-center">
    <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
      {icon}
    </span>
    <div className="max-w-sm">
      <h3 className="text-base font-semibold tracking-tight text-foreground">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
    {actions && <div className="mt-1 flex flex-wrap justify-center gap-2">{actions}</div>}
  </section>
);

/** A card-shaped button for opening a record. */
export const MovieTile = ({
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    type="button"
    className={cn(
      'group flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 text-left text-card-foreground shadow-sm transition-[border-color,box-shadow,scale] duration-150 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99] motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/20 [@media(hover:hover)_and_(pointer:fine)]:hover:shadow-md',
      className
    )}
    {...props}>
    {children}
  </button>
);

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

/** Native radio cards: arrow keys, focus and form semantics come from the browser. */
export const ChoiceCards = <T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  className,
}: {
  legend: string;
  name: string;
  value: T | null;
  options: readonly ChoiceOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}) => (
  <fieldset className={cn('min-w-0', className)}>
    <legend className="sr-only">{legend}</legend>
    <div className="grid gap-2 sm:grid-cols-3">
      {options.map((option) => (
        <label
          key={option.value}
          className="flex cursor-pointer flex-col gap-1 rounded-lg border border-border bg-background p-3 transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/25">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          <span className="text-sm font-semibold text-foreground">{option.label}</span>
          {option.description && (
            <span className="text-xs leading-relaxed text-muted-foreground">
              {option.description}
            </span>
          )}
        </label>
      ))}
    </div>
  </fieldset>
);

interface EditorSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Closing with unsaved changes asks before discarding them. */
  dirty: boolean;
  onSave: () => Promise<boolean | void>;
  saveLabel?: string;
  canSave?: boolean;
  /** Extra actions on the leading edge of the footer, such as Delete. */
  footerStart?: ReactNode;
  children: ReactNode;
}

/** A right-hand editor with a sticky footer. Save keeps the sheet open only when it fails. */
export const EditorSheet = ({
  open,
  onOpenChange,
  title,
  description,
  dirty,
  onSave,
  saveLabel = 'Save',
  canSave = true,
  footerStart,
  children,
}: EditorSheetProps) => {
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const requestClose = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (saving) return;
    if (dirty) setConfirmDiscard(true);
    else onOpenChange(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !canSave) return;
    setSaving(true);
    try {
      const result = await onSave();
      if (result !== false) onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Sheet open={open} onOpenChange={requestClose}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
          <SheetHeader className="border-b border-border px-6 pt-6 pb-4 text-left">
            <SheetTitle className="pr-8 tracking-tight">{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5">
              {children}
            </div>
            <footer className="flex items-center justify-between gap-2 border-t border-border px-6 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
              <div className="flex min-w-0 gap-2">{footerStart}</div>
              <div className="flex shrink-0 gap-2">
                <Button type="button" variant="ghost" onClick={() => requestClose(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !canSave || !dirty}>
                  {saving && (
                    <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
                  )}
                  {saveLabel}
                </Button>
              </div>
            </footer>
          </form>
        </SheetContent>
      </Sheet>
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your edits have not been saved and will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                setConfirmDiscard(false);
                onOpenChange(false);
              }}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

/**
 * Which record an editor sheet shows. The sheet stays mounted after closing so it can animate
 * out the way it came in; each opening gets a new session key so its draft starts fresh.
 */
export const useEditor = <T,>() => {
  const [state, setState] = useState<{ item: T; isNew: boolean; session: number } | null>(null);
  const [open, setOpen] = useState(false);
  return {
    item: state?.item,
    isNew: state?.isNew ?? false,
    session: state?.session ?? 0,
    open,
    edit: (item: T, isNew = false) => {
      setState({ item, isNew, session: Date.now() });
      setOpen(true);
    },
    close: () => setOpen(false),
  };
};

/** Comma separated text to a clean list, and back. */
export const splitList = (value: string) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

export const joinList = (values: readonly string[]) => values.join(', ');

/** USD with cents, or more decimals for fractions of a cent. */
export const formatUsd = (usd: number) =>
  usd === 0 ? '$0' : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;

/** "up to $3.20" when several prices could apply, the exact figure otherwise. */
export const formatEstimate = (estimate: MovieCostEstimate) =>
  estimate.usd === undefined
    ? 'No price'
    : `${estimate.isUpperBound ? 'up to ' : ''}${formatUsd(estimate.usd)}`;

/**
 * A bottom drawer on phones, where it can be swiped away, and a centred dialog on larger screens.
 */
export const ResponsiveSheet = ({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) => {
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[92dvh]">
          <DrawerHeader className="text-left">
            <DrawerTitle className="tracking-tight">{title}</DrawerTitle>
            {description && <DrawerDescription>{description}</DrawerDescription>}
          </DrawerHeader>
          <div
            className={cn(
              'flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4',
              className
            )}>
            {children}
          </div>
          {footer && (
            <DrawerFooter className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
              {footer}
            </DrawerFooter>
          )}
        </DrawerContent>
      </Drawer>
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="tracking-tight">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className={cn('-mx-6 flex min-h-0 flex-col gap-4 overflow-y-auto px-6', className)}>
          {children}
        </div>
        {footer && <DialogFooter className="gap-2 sm:gap-0">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
};
