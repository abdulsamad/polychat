import type { ImageAttachment } from 'utils';

import FileButton from '@/components/FileButton';
import { useDataCheckHint } from '@/hooks/useDataCheck';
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

  return (
    <FileButton
      name={name}
      line={hint ?? (size ? `${size}, see what's in it` : "See what's in it")}
      title={`See what's in ${name}`}
      onClick={onOpen}
      {...{ [DATA_FILE_ATTRIBUTE]: attachment.id }}
      className={className}
      iconClassName={iconClassName}
    />
  );
};

export default DataFileButton;
