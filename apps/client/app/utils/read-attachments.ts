import type { ImageAttachment } from 'utils';

import {
  DOCX_MEDIA_TYPE,
  getAttachmentKind,
  getFileMediaType,
  isTouchDevice,
  PARQUET_MEDIA_TYPE,
  PDF_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  readFileAsDataUrl,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import { hasPdfMark, PDF_MARK_WITHIN } from '@/utils/pdf';
import { ParquetFileError, readParquetStart } from '@/utils/parquet';
import {
  canOpenOfficeFile,
  isOfficeFile,
  isParquet,
  isPdf,
  isPythonFile,
} from '@/utils/python/chat-files';
import { findOldOfficeType } from '@/utils/old-office';
import { FILE_MISSING_TEXT, toFile } from '@/utils/stored-files';

type FileInfo = Pick<File, 'name' | 'type' | 'size'>;

/** A file, or one from an earlier message, which is loaded only when its turn comes. */
export type FileToAttach = File | (FileInfo & { attached: ImageAttachment });

export const attachAgain = (attached: ImageAttachment): FileToAttach => ({
  name: attached.name,
  type: attached.mediaType,
  size: attached.size,
  attached,
});

const MB = 1024 * 1024;

const TABLE_ADVICE = 'Keep only the columns or rows you need';

/**
 * In MB, from measurements: Python holds a file and its table in memory, which phones have little of,
 * and takes over a second a megabyte to open an Excel file, of the minute that a run has.
 */
const sizeLimits = [
  { mediaType: 'text/csv', kind: 'CSV', limit: 100, touchLimit: 10, advice: TABLE_ADVICE },
  {
    mediaType: 'application/json',
    kind: 'JSON',
    limit: 100,
    touchLimit: 10,
    advice: 'Keep only the records you need',
  },
  { mediaType: XLSX_MEDIA_TYPE, kind: 'Excel', limit: 10, touchLimit: 5, advice: TABLE_ADVICE },
  // One can unpack to many times its size, which Python checks for itself.
  {
    mediaType: PARQUET_MEDIA_TYPE,
    kind: 'Parquet',
    limit: 100,
    touchLimit: 10,
    advice: TABLE_ADVICE,
  },
  {
    mediaType: DOCX_MEDIA_TYPE,
    kind: 'Word',
    limit: 25,
    touchLimit: 5,
    advice: 'Compress its pictures or keep only the pages you need',
  },
  {
    mediaType: PPTX_MEDIA_TYPE,
    kind: 'PowerPoint',
    limit: 25,
    touchLimit: 5,
    advice: 'Compress its pictures or keep only the slides you need',
  },
  {
    mediaType: PDF_MEDIA_TYPE,
    kind: 'PDF',
    limit: 100,
    // An export, a third larger, must stay under what importing takes on a phone.
    touchLimit: 30,
    advice: 'Keep only the pages you need',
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

const isTooLarge = (file: FileInfo) => {
  const limits = sizeLimits.find(({ mediaType }) => mediaType === getFileMediaType(file));
  return Boolean(limits && file.size > (isTouchDevice() ? limits.touchLimit : limits.limit) * MB);
};

/** Python holds all of a chat's files at once: 400 MB of them took 3 GB, more than a tab may get. */
const MAX_CHAT_MB = 200;

/**
 * Leaves out the files that would be too much together with those the chat has. One too large for
 * any chat stays in, as `readAttachments` says so.
 */
export const fitInChat = <T extends FileInfo>(
  files: readonly T[],
  held: readonly Pick<ImageAttachment, 'name' | 'mediaType' | 'size'>[]
) => {
  // One attached again is opened once.
  const sizes = new Map<string, number>();
  const add = ({ name, size }: { name: string; size: number }) =>
    sizes.set(`${size} ${name}`, size);
  held.filter(isPythonFile).forEach(add);
  const leftOut: string[] = [];
  const fitting = files.filter((file) => {
    const key = `${file.size} ${file.name}`;
    const isCounted = isPythonFile({ mediaType: getFileMediaType(file) }) && !isTooLarge(file);
    if (!isCounted || sizes.has(key)) return true;
    const total = [...sizes.values()].reduce((sum, size) => sum + size, file.size);
    if (total <= MAX_CHAT_MB * MB) return Boolean(add(file));
    leftOut.push(file.name);
    return false;
  });
  const [first, ...others] = leftOut;
  return {
    fitting,
    problem:
      first &&
      `A chat can hold up to ${MAX_CHAT_MB} MB of data, Word, PowerPoint and PDF files. To use ${first}${others.length ? ` and ${others.length} more` : ''}, start a new chat.`,
  };
};

/** One message for each kind of file, which names the first of them. */
const describeLargeFiles = (files: readonly FileInfo[]) => {
  const isTouch = isTouchDevice();
  return sizeLimits.flatMap(({ mediaType, kind, limit, touchLimit, advice }) => {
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
};

const describeClosedPdfs = ([first, ...others]: readonly ImageAttachment[]) =>
  first
    ? [
        others.length
          ? `Couldn't open ${first.name} and ${others.length} more. Check that they open, then attach new copies.`
          : `Couldn't open ${first.name}. Check that it opens, then attach a new copy.`,
      ]
    : [];

type ParquetProblem = Exclude<ParquetFileError['problem'], 'unavailable'>;

const parquetProblems: Record<ParquetProblem, (names: string, isOne: boolean) => string> = {
  empty: (names, isOne) =>
    isOne
      ? `${names} is empty. Save it again, then attach the new copy.`
      : `${names} are empty. Save them again, then attach the new copies.`,
  encrypted: (names, isOne) =>
    isOne
      ? `${names} is encrypted. Save a copy without encryption, then attach that.`
      : `${names} are encrypted. Save copies without encryption, then attach those.`,
  'not-parquet': (names, isOne) =>
    isOne
      ? `${names} isn't a Parquet file, only named like one. Attach it under its real name.`
      : `${names} aren't Parquet files, only named like them. Attach them under their real names.`,
  damaged: (names, isOne) =>
    `Couldn't open ${names}. ${isOne ? 'It' : 'They'} may be damaged or only partly downloaded. Get ${isOne ? 'a new copy, then attach that' : 'new copies, then attach those'}.`,
  'too-big': (names, isOne) =>
    `${names} ${isOne ? 'is' : 'are'} too large to open once unpacked. ${TABLE_ADVICE}, then attach ${isOne ? 'it' : 'them'} again.`,
  'too-slow': (names, isOne) =>
    `${names} ${isOne ? 'takes' : 'take'} too long to open. ${TABLE_ADVICE}, then attach ${isOne ? 'it' : 'them'} again.`,
};

/** One message for each problem, which names the first file that has it. */
const describeClosedParquet = (closed: readonly { name: string; problem: ParquetProblem }[]) =>
  [...new Set(closed.map(({ problem }) => problem))].map((problem) => {
    const [{ name }, ...others] = closed.filter((file) => file.problem === problem);
    return parquetProblems[problem](
      others.length ? `${name} and ${others.length} more` : name,
      !others.length
    );
  });

/** What is wrong with a Parquet file, or nothing when that can't be told here. */
const findParquetProblem = async (file: Blob): Promise<ParquetProblem | undefined> => {
  try {
    await readParquetStart(file, 1);
    return undefined;
  } catch (error) {
    const problem = error instanceof ParquetFileError ? error.problem : 'damaged';
    return problem === 'unavailable' ? undefined : problem;
  }
};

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

/** For files in the Office 97-2003 format with a new file's name. */
const describeOldFiles = (old: readonly { name: string; oldType: string }[]) =>
  [...new Set(old.map(({ oldType }) => oldType))].flatMap((type) => {
    const format = otherFormats.find(({ mediaType }) => mediaType === type);
    const [first, ...others] = old.filter(({ oldType }) => oldType === type);
    if (!format || !first) return [];
    const { app, extension } = format;
    const named = /\.[^.]+$/.exec(first.name)?.[0] ?? extension;
    return [
      others.length
        ? `${first.name} and ${others.length} more are old ${app} files, only named like new ones. Open them in ${app}, save them as ${extension}, then attach those.`
        : `${first.name} is an old ${app} file, only named ${named}. Open it in ${app}, save it as ${extension}, then attach that.`,
    ];
  });

const describeUnread = ([first, ...others]: readonly FileInfo[]) =>
  first
    ? [
        `Couldn't read ${first.name}${others.length ? ` and ${others.length} more` : ''}. Check that you can still open ${others.length ? 'them' : 'it'}, then try again.`,
      ]
    : [];

/**
 * Reads files for the composer, except those named in `problem`: too large, damaged or unreadable.
 * One after the other, so large ones take no more memory than they have to. Any no longer wanted
 * is left out.
 */
export const readAttachments = async (
  files: readonly FileToAttach[],
  isWanted: (file: FileToAttach) => boolean = () => true
) => {
  const read: {
    file: FileToAttach;
    attachment: ImageAttachment;
    canOpen: boolean;
    oldType?: string;
  }[] = [];
  const unread: FileToAttach[] = [];
  const parquet: { file: FileToAttach; problem: ParquetProblem }[] = [];
  let isMissing = false;
  for (const file of files) {
    if (isTooLarge(file) || !isWanted(file)) continue;
    const mediaType = getFileMediaType(file);
    try {
      const content = 'attached' in file ? await toFile(file.attached) : file;
      if (!content) {
        isMissing = true;
        continue;
      }
      const parquetProblem = isParquet({ mediaType }) && (await findParquetProblem(content));
      if (parquetProblem) {
        parquet.push({ file, problem: parquetProblem });
        continue;
      }
      const attachment: ImageAttachment = {
        id: crypto.randomUUID(),
        name: file.name,
        mediaType,
        size: content.size,
        // The type goes in first: changing it in the data URL would copy a large file.
        dataUrl: await readFileAsDataUrl(content.slice(0, content.size, mediaType)),
        ...('attached' in file &&
          file.attached.editOf && {
            editOf: file.attached.editOf,
            description: file.attached.description,
          }),
      };
      const canOpen = isPdf(attachment)
        ? hasPdfMark(new Uint8Array(await content.slice(0, PDF_MARK_WITHIN).arrayBuffer()))
        : !isOfficeFile(attachment) ||
          isParquet(attachment) ||
          (await canOpenOfficeFile(attachment));
      const oldType =
        !canOpen && isOfficeFile(attachment)
          ? await findOldOfficeType(content, mediaType)
          : undefined;
      read.push({ file, attachment, canOpen, oldType });
    } catch (error) {
      console.error('Failed to read a file', error);
      unread.push(file);
    }
  }
  // Asked again, since a file can be taken out while a later one is read.
  const wanted = read.filter(({ file }) => isWanted(file));
  const closed = wanted
    .filter(({ canOpen, oldType }) => !canOpen && !oldType)
    .map(({ attachment }) => attachment);
  return {
    attachments: wanted.filter(({ canOpen }) => canOpen).map(({ attachment }) => attachment),
    problem:
      [
        ...describeLargeFiles(files.filter(isTooLarge)),
        ...describeClosedPdfs(closed.filter(isPdf)),
        ...describeClosedFiles(closed.filter((file) => !isPdf(file))),
        ...describeOldFiles(
          wanted.flatMap(({ file: { name }, oldType }) => (oldType ? [{ name, oldType }] : []))
        ),
        ...describeClosedParquet(
          parquet.flatMap(({ file, problem }) =>
            isWanted(file) ? [{ name: file.name, problem }] : []
          )
        ),
        ...describeUnread(unread.filter(isWanted)),
        ...(isMissing ? [`${FILE_MISSING_TEXT}.`] : []),
      ].join(' ') || undefined,
  };
};

/** What to tell someone whose files are of a type no model takes. */
export const describeUnsupportedFiles = (files: readonly FileInfo[], otherwise: string) => {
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
