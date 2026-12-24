import { ChevronRightIcon, FileTextIcon, TableIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { useDataCheckHint } from '@/hooks/useDataCheck';
import { cn } from '@/utils';
import { cleanText } from '@/utils/data-check/values';

/** Marks the button that opened a check by its file's id, so closing it returns focus there. */
export const DATA_FILE_ATTRIBUTE = 'data-check-file';

interface DataFileButtonProps {
  attachment: ImageAttachment;
  /** Shown until there is something better to say. */
  size?: string;
  /** Whether to check the file by itself, as for one just attached. */
  isUnasked?: boolean;
  onOpen: () => void;
  className?: string;
  iconClassName?: string;
}

/** A data file's name and what is in it. Pressing it opens the check. */
const DataFileButton = ({
  attachment,
  size,
  isUnasked = false,
  onOpen,
  className,
  iconClassName,
}: DataFileButtonProps) => {
  const name = cleanText(attachment.name, 200);
  const hint = useDataCheckHint(attachment, isUnasked);
  const words = (hint ?? (size ? `${size}, see what's in it` : "See what's in it")).split(' ');
  const last = words.pop();
  const Icon = hint ? TableIcon : FileTextIcon;

  return (
    <button
      type="button"
      onClick={onOpen}
      {...{ [DATA_FILE_ATTRIBUTE]: attachment.id }}
      title={`See what's in ${name}`}
      className={cn(
        'group/file flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}>
      <span
        className={cn(
          'flex shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors duration-150 group-hover/file:bg-accent group-hover/file:text-accent-foreground',
          iconClassName
        )}>
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-foreground">{name}</span>
        <span className="line-clamp-3 text-xs text-muted-foreground">
          {words.join(' ')} {/* Together, so the arrow never stands on a line of its own. */}
          <span className="whitespace-nowrap">
            {last}
            <ChevronRightIcon
              className="ml-0.5 inline size-3.5 align-text-bottom"
              aria-hidden="true"
            />
          </span>
        </span>
      </span>
    </button>
  );
};

export default DataFileButton;
