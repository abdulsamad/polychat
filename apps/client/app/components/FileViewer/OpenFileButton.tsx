import type { MouseEvent } from 'react';
import { ExternalLinkIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import FileButton from '@/components/FileButton';
import { cleanText } from '@/utils/data-check/values';
import { opensPdfInTab } from '@/utils/open-pdf';
import { useOpenFile } from '.';
import { showPdf } from './show-pdf';

interface OpenFileButtonProps {
  attachment: ImageAttachment;
  opening: 'text' | 'pdf';
  /** Such as "Word, 36 KB". */
  detail?: string;
  className?: string;
  iconClassName?: string;
}

/** The name of a document or PDF. Pressing it opens the text of one, or the other in a new tab. */
const OpenFileButton = ({ attachment, opening, detail, ...classNames }: OpenFileButtonProps) => {
  const open = useOpenFile();
  const name = cleanText(attachment.name, 200);
  const isPdf = opening === 'pdf';
  const action = !isPdf
    ? 'read the text'
    : opensPdfInTab()
      ? 'opens in a new tab'
      : 'opens outside PolyChat';
  const line = detail ? `${detail}, ${action}` : `${action[0].toUpperCase()}${action.slice(1)}`;

  const press = (event: MouseEvent<HTMLButtonElement>) => {
    if (isPdf) void showPdf(attachment);
    else open(attachment, 'text', event.currentTarget);
  };

  return (
    <FileButton
      name={name}
      line={line}
      icon={isPdf ? ExternalLinkIcon : undefined}
      title={isPdf ? `Open ${name}` : `Read the text of ${name}`}
      onClick={press}
      {...classNames}
    />
  );
};

export default OpenFileButton;
