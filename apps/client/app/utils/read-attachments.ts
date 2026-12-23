import type { ImageAttachment } from 'utils';

import { getAttachmentKind, getFileMediaType, readFileAsDataUrl } from '@/utils';
import { canOpenSpreadsheet, isSpreadsheet } from '@/utils/python/chat-files';

/** Reads files for the composer. Workbooks that can't be opened are named in `problem` instead. */
export const readAttachments = async (files: readonly File[]) => {
  const read = await Promise.all(
    files.map(async (file) => {
      const mediaType = getFileMediaType(file);
      const dataUrl = (await readFileAsDataUrl(file)).replace(
        /^data:[^,]*,/,
        `data:${mediaType};base64,`
      );
      const attachment = {
        id: crypto.randomUUID(),
        name: file.name,
        mediaType,
        size: file.size,
        dataUrl,
      };
      const canOpen = !isSpreadsheet(attachment) || (await canOpenSpreadsheet(attachment));
      return { attachment, canOpen };
    })
  );
  const closed = read.filter(({ canOpen }) => !canOpen).map(({ attachment }) => attachment.name);
  return {
    attachments: read.flatMap(({ attachment, canOpen }): ImageAttachment[] =>
      canOpen ? [attachment] : []
    ),
    problem:
      closed.length === 1
        ? `Couldn't open ${closed[0]}. Remove its password, or save a new copy in Excel.`
        : closed.length > 1
          ? `Couldn't open ${closed[0]} and ${closed.length - 1} more. Remove their passwords, or save new copies in Excel.`
          : undefined,
  };
};

/** What to tell someone whose files are of a type no model takes. */
export const describeUnsupportedFiles = (files: readonly File[], otherwise: string) => {
  const unsupported = files.filter((file) => !getAttachmentKind(getFileMediaType(file)));
  const [first, ...others] = unsupported.filter(({ name }) =>
    /\.(?:xls|xlsm|xlsb|ods)$/i.test(name)
  );
  if (!first || others.length + 1 < unsupported.length) return otherwise;
  return others.length
    ? `Open ${first.name} and ${others.length} more in Excel, save them as .xlsx, then attach those.`
    : `Open ${first.name} in Excel, save it as .xlsx, then attach that.`;
};
