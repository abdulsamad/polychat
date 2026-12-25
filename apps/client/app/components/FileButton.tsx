import type { ComponentProps } from 'react';
import { ChevronRightIcon, type LucideIcon } from 'lucide-react';

import FileTypeIcon from '@/components/FileTypeIcon';
import { cn } from '@/utils';

interface FileButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'children'> {
  name: string;
  /** What is in the file, or what a press does. */
  line: string;
  icon?: LucideIcon;
  iconClassName?: string;
}

/** A file's name and icon as a button that opens it. */
const FileButton = ({
  name,
  line,
  icon: Icon = ChevronRightIcon,
  className,
  iconClassName,
  ...props
}: FileButtonProps) => {
  const words = line.split(' ');
  const last = words.pop();

  return (
    <button
      type="button"
      className={cn(
        'group/file flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
      {...props}>
      <span
        className={cn(
          'flex shrink-0 items-center justify-center rounded-lg bg-muted transition-colors duration-150 group-hover/file:bg-accent',
          iconClassName
        )}>
        <FileTypeIcon name={name} className="size-9 sm:size-10" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-foreground">{name}</span>
        <span className="line-clamp-3 text-xs text-muted-foreground">
          {words.join(' ')} {/* Together, so the arrow never stands on a line of its own. */}
          <span className="whitespace-nowrap">
            {last}
            <Icon className="ml-0.5 inline size-3.5 align-text-bottom" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
};

export default FileButton;
