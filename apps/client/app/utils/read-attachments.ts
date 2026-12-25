import type { ImageAttachment } from 'utils';

import {
  DOCX_MEDIA_TYPE,
  getAttachmentKind,
  getFileMediaType,
  isTouchDevice,
  PPTX_MEDIA_TYPE,
  readFileAsDataUrl,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import { canOpenOfficeFile, isOfficeFile } from '@/utils/python/chat-files';

const MB = 1024 * 1024;

const TABLE_ADVICE = 'Keep only the columns or rows you need';

/** In MB: every message save writes a chat's files again, so large ones slow the app and fill storage. */
const sizeLimits = [
  { mediaType: 'text/csv', kind: 'CSV', limit: 25, touchLimit: 10, advice: TABLE_ADVICE },
  {
    mediaType: 'application/json',
    kind: 'JSON',
    limit: 25,
    touchLimit: 10,
    advice: 'Keep only the records you need',
  },
  { mediaType: XLSX_MEDIA_TYPE, kind: 'Excel', limit: 10, touchLimit: 5, advice: TABLE_ADVICE },
  {
    mediaType: DOCX_MEDIA_TYPE,
    kind: 'Word',
    limit: 10,
    touchLimit: 5,
    advice: 'Compress its pictures or keep only the pages you need',
  },
  {
    mediaType: PPTX_MEDIA_TYPE,
    kind: 'PowerPoint',
    limit: 10,
    touchLimit: 5,
    advice: 'Compress its pictures or keep only the slides you need',
  },
];

/** The formats that need saving as another, by the app that does it. Apple's apps call it exporting. */
const otherFormats = [
  {
    app: 'Excel',
    extension: '.xlsx',
    mediaType: XLSX_MEDIA_TYPE,
    names: /\.(?:xls|xlsm|xlsb|ods)$/i,
    mediaTypes: /^application\/vnd\.(?:ms-excel\.|oasis\.opendocument\.spreadsheet$)/i,
  },
  {
    app: 'Word',
    extension: '.docx',
    mediaType: DOCX_MEDIA_TYPE,
    names: /\.(?:doc|docm|dot|dotx|dotm|odt|rtf)$/i,
    mediaTypes:
      /^(?:application\/(?:msword|rtf|vnd\.(?:ms-word\.|oasis\.opendocument\.text$|openxmlformats-officedocument\.wordprocessingml\.template))|text\/rtf$)/i,
  },
  {
    app: 'PowerPoint',
    extension: '.pptx',
    mediaType: PPTX_MEDIA_TYPE,
    names: /\.(?:ppt|pptm|pps|ppsx|ppsm|pot|potx|potm|odp)$/i,
    mediaTypes:
      /^application\/vnd\.(?:ms-powerpoint|oasis\.opendocument\.presentation$|openxmlformats-officedocument\.presentationml\.(?:slideshow|template))/i,
  },
  {
    app: 'Pages',
    extension: '.docx',
    mediaType: DOCX_MEDIA_TYPE,
    names: /\.pages$/i,
    mediaTypes: /^application\/(?:vnd\.apple\.pages|x-iwork-pages)/i,
    verb: 'export',
  },
  {
    app: 'Keynote',
    extension: '.pptx',
    mediaType: PPTX_MEDIA_TYPE,
    names: /\.key$/i,
    mediaTypes: /^application\/(?:vnd\.apple\.keynote|x-iwork-keynote)/i,
    verb: 'export',
  },
  {
    app: 'Numbers',
    extension: '.xlsx',
    mediaType: XLSX_MEDIA_TYPE,
    names: /\.numbers$/i,
    mediaTypes: /^application\/(?:vnd\.apple\.numbers|x-iwork-numbers)/i,
    verb: 'export',
  },
];

/** Can be picked too, so a message can say what to do with one. */
export const OLD_OFFICE_ACCEPT = ['.doc', '.ppt', '.xls', '.pages', '.key', '.numbers'];

/** What to save dragged files as first, when they are all of one app's other formats. */
export const getFormatToSaveAs = (
  mediaTypes: readonly string[],
  canAttach: (mediaType: string) => boolean
) =>
  mediaTypes.length
    ? otherFormats.find(
        (format) =>
          canAttach(format.mediaType) &&
          mediaTypes.every((mediaType) => format.mediaTypes.test(mediaType))
      )?.extension
    : undefined;

/** What free models and comparisons count towards their limit: Office files are never uploaded. */
export const getUploadBytes = (file: Pick<ImageAttachment, 'mediaType' | 'size'>) =>
  isOfficeFile(file) ? 0 : file.size;

/** One message for each kind of file, which names the first of them. */
const describeLargeFiles = (files: readonly File[], isTouch: boolean) =>
  sizeLimits.flatMap(({ mediaType, kind, limit, touchLimit, advice }) => {
    const [first, ...others] = files.filter((file) => getFileMediaType(file) === mediaType);
    if (!first) return [];
    // Rounded up, or a file just over the limit would seem to be right on it.
    const size = Math.ceil((first.size / MB) * 10) / 10;
    const more = others.length
      ? `, and ${others.length} more ${others.length === 1 ? 'is' : 'are'} too large`
      : '';
    return [
      `${first.name} is ${size} MB${more}. ${kind} files can be up to ${isTouch ? touchLimit : limit} MB${isTouch ? ' on phones and tablets' : ''}. ${advice}, then attach it again.`,
    ];
  });

const describeClosedFiles = ([first, ...others]: readonly ImageAttachment[]) => {
  if (!first) return [];
  const app = otherFormats.find(({ mediaType }) => mediaType === first.mediaType)?.app;
  // A copy each in the app it belongs to.
  const place = others.some(({ mediaType }) => mediaType !== first.mediaType) ? '' : ` in ${app}`;
  return [
    others.length
      ? `Couldn't open ${first.name} and ${others.length} more. Remove their passwords, or save new copies${place}.`
      : `Couldn't open ${first.name}. Remove its password, or save a new copy${place}.`,
  ];
};

/** Reads files for the composer, except those named in `problem`: too large, or damaged. */
export const readAttachments = async (files: readonly File[]) => {
  const isTouch = isTouchDevice();
  const isTooLarge = (file: File) => {
    const limits = sizeLimits.find(({ mediaType }) => mediaType === getFileMediaType(file));
    return Boolean(limits && file.size > (isTouch ? limits.touchLimit : limits.limit) * MB);
  };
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
        const attachment: ImageAttachment = {
          id: crypto.randomUUID(),
          name: file.name,
          mediaType,
          size: file.size,
          dataUrl,
        };
        const canOpen = !isOfficeFile(attachment) || (await canOpenOfficeFile(attachment));
        return { attachment, canOpen };
      })
  );
  const closed = read.filter(({ canOpen }) => !canOpen).map(({ attachment }) => attachment);
  return {
    attachments: read.flatMap(({ attachment, canOpen }) => (canOpen ? [attachment] : [])),
    problem: [...tooLarge, ...describeClosedFiles(closed)].join(' ') || undefined,
  };
};

/** What to tell someone whose files are of a type no model takes. */
export const describeUnsupportedFiles = (files: readonly File[], otherwise: string) => {
  const unsupported = files.filter((file) => !getAttachmentKind(getFileMediaType(file)));
  let explained = 0;
  const steps = otherFormats.flatMap(({ app, extension, names, verb = 'save' }) => {
    const [first, ...others] = unsupported.filter(({ name }) => names.test(name));
    if (!first) return [];
    explained += others.length + 1;
    return [
      others.length
        ? `Open ${first.name} and ${others.length} more in ${app}, ${verb} them as ${extension}, then attach those.`
        : `Open ${first.name} in ${app}, ${verb} it as ${extension}, then attach that.`,
    ];
  });
  return steps.length && explained === unsupported.length ? steps.join(' ') : otherwise;
};
