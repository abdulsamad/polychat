import type { MouseEvent } from 'react';
import { ExternalLinkIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';

import FileButton from '@/components/FileButton';
import { cleanText } from '@/utils/data-check/values';
import { DEMO_FILE_PROBLEM } from '@/utils/demo-files';
import { openPdf, opensPdfInTab } from '@/utils/open-pdf';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';
import { useOpenFile } from '.';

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

  const press = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!isPdf) return open(attachment, 'text', event.currentTarget);
    const result = await openPdf(attachment);
    if (result === 'blocked') {
      toast.error('Your browser blocked the new tab', {
        description: 'Allow pop-ups for PolyChat, or download the file.',
      });
    } else if (result === 'missing') {
      toast.error(FILE_MISSING_TEXT);
    } else if (result === 'not-loaded') {
      toast.error(DEMO_FILE_PROBLEM.title, { description: DEMO_FILE_PROBLEM.detail });
    } else if (result === 'not-pdf') {
      toast.error("This file can't be opened as a PDF", {
        description: 'It may be damaged or another kind of file. You can still download it.',
      });
    }
  };

  return (
    <FileButton
      name={name}
      line={line}
      icon={isPdf ? ExternalLinkIcon : undefined}
      title={isPdf ? `Open ${name}` : `Read the text of ${name}`}
      onClick={(event) => void press(event)}
      {...classNames}
    />
  );
};

export default OpenFileButton;
