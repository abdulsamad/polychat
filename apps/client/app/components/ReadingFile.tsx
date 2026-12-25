import { XIcon } from 'lucide-react';

import FileTypeIcon from '@/components/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';

interface ReadingFileProps {
  name: string;
  onCancel: () => void;
  className?: string;
  iconClassName?: string;
}

/** Holds a file's place in a composer until it is read. Small files are in before it shows. */
const ReadingFile = ({ name, onCancel, className, iconClassName }: ReadingFileProps) => (
  <div
    className={cn(
      'flex min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-muted/50 p-1.5 delay-200 duration-150 fill-mode-backwards animate-in fade-in-0',
      className
    )}>
    <span
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted sm:size-14',
        iconClassName
      )}>
      <FileTypeIcon name={name} className="size-9 sm:size-10" />
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate text-foreground" title={name}>
        {name}
      </span>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner className="size-3" aria-hidden="true" />
        Reading...
      </span>
    </span>
    <Button
      type="button"
      variant="ghost"
      title={`Remove ${name}`}
      aria-label={`Remove ${name}`}
      className="mr-1 size-6 shrink-0 rounded-full p-0 pointer-coarse:size-11"
      onClick={onCancel}>
      <XIcon className="size-3.5" />
    </Button>
  </div>
);

export default ReadingFile;
