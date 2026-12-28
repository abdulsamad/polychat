import type { MouseEvent } from 'react';
import type { ImageAttachment } from 'utils';

import FileButton from '@/components/FileButton';
import { cleanText } from '@/utils/data-check/values';
import { useOpenFile } from '.';

interface OpenFileButtonProps {
  attachment: ImageAttachment;
  opening: 'text' | 'pdf';
  /** Such as "Word, 36 KB". */
  detail?: string;
  className?: string;
  iconClassName?: string;
}

/** The name of a document or PDF. Pressing it opens the text of one, or the pages of the other. */
const OpenFileButton = ({ attachment, opening, detail, ...classNames }: OpenFileButtonProps) => {
  const open = useOpenFile();
  const name = cleanText(attachment.name, 200);
  const isPdf = opening === 'pdf';
  const action = isPdf ? 'see the pages' : 'read the text';
  const line = detail ? `${detail}, ${action}` : `${action[0].toUpperCase()}${action.slice(1)}`;

  const press = (event: MouseEvent<HTMLButtonElement>) =>
    open(attachment, opening, event.currentTarget);

  return (
    <FileButton
      name={name}
      line={line}
      title={isPdf ? `Open ${name}` : `Read the text of ${name}`}
      onClick={press}
      {...classNames}
    />
  );
};

export default OpenFileButton;
