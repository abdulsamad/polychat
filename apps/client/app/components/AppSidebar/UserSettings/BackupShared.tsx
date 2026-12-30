import { useEffect, useRef, type ReactNode } from 'react';
import { useUser } from '@/hooks/useAccount';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import type { useReturnFocus } from '@/hooks/useReturnFocus';
import { cn } from '@/utils';
import type { BackupProgress } from '@/utils/backup';

const MB = 1024 * 1024;
export const formatBytes = (bytes: number) => {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return bytes < 1024 * MB
    ? `${(bytes / MB).toFixed(1)} MB`
    : `${(bytes / 1024 / MB).toFixed(1)} GB`;
};

/**
 * Moves focus to the button that matters whenever a task starts or ends, since the one pressed goes
 * away. Put the ref on that button.
 */
export const useTaskFocus = (isRunning: boolean) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    if (wasRunning.current === isRunning) return;
    wasRunning.current = isRunning;
    buttonRef.current?.focus();
  }, [isRunning]);
  return buttonRef;
};

interface BackupDialogContentProps {
  returnFocus: ReturnType<typeof useReturnFocus>;
  /** A press outside must not end it by accident. */
  isRunning: boolean;
  /** Read out as it changes: what is being done, then how it went. */
  status: string;
  footer?: ReactNode;
  children: ReactNode;
}

export const BackupDialogContent = ({
  returnFocus,
  isRunning,
  status,
  footer,
  children,
}: BackupDialogContentProps) => (
  <DialogContent
    {...returnFocus}
    className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-4 rounded-2xl max-sm:p-5"
    onInteractOutside={(event) => {
      if (isRunning) event.preventDefault();
    }}>
    {/* Mounted from the start: a live region added with its text is often not read. */}
    <p role="status" className="sr-only">
      {status}
    </p>
    <div className="-mx-5 grid min-h-0 grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto px-5 sm:-mx-6 sm:px-6">
      {children}
    </div>
    {footer && <DialogFooter className="shrink-0 gap-2 sm:space-x-0">{footer}</DialogFooter>}
  </DialogContent>
);

export const describeProgress = (title: string, progress: BackupProgress | null) =>
  progress?.label ? `${title}: ${progress.label}` : title;

interface TaskProgressProps {
  /** Such as "Backing up". */
  title: string;
  progress: BackupProgress | null;
}

export const TaskProgress = ({ title, progress }: TaskProgressProps) => (
  <div className="grid gap-2 text-sm">
    <p className="flex items-center gap-2">
      <Spinner aria-hidden="true" />
      {describeProgress(title, progress)}
    </p>
    {progress?.fraction !== undefined && (
      <progress
        aria-label={title}
        value={progress.fraction}
        max={1}
        className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
    )}
  </div>
);

export const DialogButton = ({ className, ...props }: React.ComponentProps<typeof Button>) => (
  <Button type="button" className={cn('pointer-coarse:h-11', className)} {...props} />
);

/** A press inside a sentence, with room for a finger around it. */
export const InlineButton = ({ className, ...props }: React.ComponentProps<typeof Button>) => (
  <Button
    type="button"
    variant="link"
    className={cn(
      'relative inline h-auto whitespace-normal p-0 text-left align-baseline text-[length:inherit] underline pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-3',
      className
    )}
    {...props}
  />
);

/** Signed out, the browser keeps a set of its own, which no account shows. */
export const SignedOutNote = ({ id, children }: { id: string; children: ReactNode }) => {
  const { user } = useUser();
  if (user) return null;
  return (
    <p id={id} className="text-sm">
      {children}
    </p>
  );
};

interface ContentRowProps {
  label: string;
  content: string;
  detail?: string;
}

export const ContentRow = ({ label, content, detail }: ContentRowProps) => (
  <li className="px-3 py-2.5">
    <p className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
      <span className="font-medium">{label}</span>
      <span className="text-muted-foreground">{content}</span>
    </p>
    {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
  </li>
);

interface ChoiceRowProps {
  isChecked: boolean;
  onChange: (isChecked: boolean) => void;
  /** Ids of its name and of what explains it, or all its text is read as its name. */
  labelledBy?: string;
  describedBy?: string;
  children: ReactNode;
}

export const ChoiceRow = ({
  isChecked,
  onChange,
  labelledBy,
  describedBy,
  children,
}: ChoiceRowProps) => (
  <li>
    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 pointer-coarse:py-3">
      <Checkbox
        className="mt-0.5 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        checked={isChecked}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
      {children}
    </label>
  </li>
);

export const ContentList = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y divide-border/60 rounded-xl border border-border/60 text-sm">
    {children}
  </ul>
);

/** A copy of the set with the item in or out. */
export const withItem = <T,>(items: ReadonlySet<T>, item: T, isIn: boolean) => {
  const next = new Set(items);
  if (isIn) next.add(item);
  else next.delete(item);
  return next;
};
