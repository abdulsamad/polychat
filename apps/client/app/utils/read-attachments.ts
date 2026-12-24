import type { ImageAttachment } from 'utils';

import { getAttachmentKind, getFileMediaType, isTouchDevice, readFileAsDataUrl } from '@/utils';
import { canOpenSpreadsheet, isDataFile, isSpreadsheet } from '@/utils/python/chat-files';

const MB = 1024 * 1024;

/** Every message save writes a chat's files again, so large ones slow the app and fill storage. */
const getSizeLimit = (mediaType: string, isTouch: boolean) => {
  if (!isDataFile({ mediaType })) return Number.POSITIVE_INFINITY;
  if (isSpreadsheet({ mediaType })) return (isTouch ? 5 : 10) * MB;
  return (isTouch ? 10 : 25) * MB;
};

const getDataKind = (mediaType: string) =>
  isSpreadsheet({ mediaType }) ? 'Excel' : mediaType === 'text/csv' ? 'CSV' : 'JSON';

/** One message for each kind of file, which names the first of them. */
const describeLargeFiles = (files: readonly File[], isTouch: boolean) =>
  ['CSV', 'JSON', 'Excel'].flatMap((kind) => {
    const [first, ...others] = files.filter((file) => getDataKind(getFileMediaType(file)) === kind);
    if (!first) return [];
    // Rounded up, or a file just over the limit would seem to be right on it.
    const size = Math.ceil((first.size / MB) * 10) / 10;
    const limit = getSizeLimit(getFileMediaType(first), isTouch) / MB;
    const more = others.length
      ? `, and ${others.length} more ${others.length === 1 ? 'is' : 'are'} too large`
      : '';
    return [
      `${first.name} is ${size} MB${more}. ${kind} files can be up to ${limit} MB${isTouch ? ' on phones and tablets' : ''}. Keep only the ${kind === 'JSON' ? 'records' : 'columns or rows'} you need, then attach it again.`,
    ];
  });

/** Reads files for the composer, except those named in `problem`: too large, or damaged. */
export const readAttachments = async (files: readonly File[]) => {
  const isTouch = isTouchDevice();
  const isTooLarge = (file: File) => file.size > getSizeLimit(getFileMediaType(file), isTouch);
  const tooLarge = describeLargeFiles(files.filter(isTooLarge), isTouch);
  const read = await Promise.all(
    files
      .filter((file) => !isTooLarge(file))
      .map(async (file) => {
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
  const damaged =
    closed.length === 1
      ? `Couldn't open ${closed[0]}. Remove its password, or save a new copy in Excel.`
      : closed.length > 1
        ? `Couldn't open ${closed[0]} and ${closed.length - 1} more. Remove their passwords, or save new copies in Excel.`
        : undefined;
  return {
    attachments: read.flatMap(({ attachment, canOpen }): ImageAttachment[] =>
      canOpen ? [attachment] : []
    ),
    problem: [...tooLarge, ...(damaged ? [damaged] : [])].join(' ') || undefined,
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
