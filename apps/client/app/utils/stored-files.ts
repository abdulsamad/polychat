/*
 * Files and pictures of chats, kept apart from their messages: each once, as a Blob named by its
 * SHA-256, with a pointer in the messages: a `fileId` and no `dataUrl`, or no `url` for a generated
 * picture (`image_url`). In memory either may be there, and one just attached or made keeps its data
 * until a reload, so whatever needs the content gets it through `withFile` or `withFiles`.
 */
import type { ImageAttachment } from 'utils';

import type { IImageMessage, IMessage } from '@/store';
import { readFileAsDataUrl } from '@/utils';
import { decodeDataUrl, isBase64Url } from '@/utils/data-url';
import { fetchDemoFile } from '@/utils/demo-files';
import { readImageHeader } from '@/utils/document-pictures/image-size';
import { canKeepBlobs, hasChatFile, hashFile, readChatFile, saveChatFile } from '@/utils/storage';
import { isStorageFull } from '@/utils/save-status';

/**
 * On: these files are kept once each, apart from their messages. Turning it off
 * writes new ones into their messages again, and the stored ones stay readable. A version from before
 * pointers can't open them, so never go back to one.
 */
export const fileStore = { isWriting: true };

export const FILE_MISSING_TEXT = 'This file is no longer in this browser';
export const PICTURE_MISSING_TEXT = 'This picture is no longer in this browser.';

export const isFileId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);

export const isPointer = ({ dataUrl, fileId }: ImageAttachment) => !dataUrl && Boolean(fileId);

/** Not an example chat's picture, which is only an address on this site. */
export const isKeptHere = (attachment: ImageAttachment) =>
  isPointer(attachment) || attachment.dataUrl.startsWith('data:');

/**
 * The file of a pointer, or null when this browser no longer has it whole. An example's is fetched,
 * and throws a `DemoFileError` when that fails.
 */
export const readStoredFile = async ({ fileId, mediaType }: ImageAttachment) => {
  const blob = fileId ? ((await readChatFile(fileId)) ?? (await fetchDemoFile(fileId))) : null;
  // The same bytes may have been saved first under another type.
  return blob && blob.slice(0, blob.size, mediaType);
};

/** The attachment as it was attached. One whose file is gone comes back as it is. */
export const withFile = async (attachment: ImageAttachment): Promise<ImageAttachment> => {
  if (!isPointer(attachment)) return attachment;
  const blob = await readStoredFile(attachment);
  if (!blob) return attachment;
  const { fileId: _fileId, width: _width, height: _height, ...file } = attachment;
  return { ...file, dataUrl: await readFileAsDataUrl(blob) };
};

/** A generated picture in the shape of an attachment, which whatever reads files takes. */
export const pictureAsAttachment = ({
  url,
  fileId,
  mediaType = 'image/png',
  bytes = 0,
}: Partial<IImageMessage['image_url']>): ImageAttachment => ({
  id: fileId ?? '',
  name: 'Generated picture',
  mediaType: mediaType as ImageAttachment['mediaType'],
  size: bytes,
  dataUrl: url ?? '',
  fileId,
});

/** The attachment as a file of its own, or null when this browser no longer has it. */
export const toFile = async (attachment: ImageAttachment) => {
  const { dataUrl, name, mediaType } = attachment;
  const content = isPointer(attachment)
    ? await readStoredFile(attachment)
    : dataUrl && decodeDataUrl(dataUrl);
  return content ? new File([content], name, { type: mediaType }) : null;
};

type WithAttachments = Pick<IMessage, 'imageAttachments' | 'fileAttachments'> &
  Partial<Pick<IImageMessage, 'image_url'>>;

const mapAttachments = async <T extends WithAttachments>(
  message: T,
  change: (attachment: ImageAttachment) => Promise<ImageAttachment>
): Promise<T> => {
  const next = { ...message };
  for (const part of ['imageAttachments', 'fileAttachments'] as const) {
    const list = message[part];
    if (list?.length) next[part] = await Promise.all(list.map(change));
  }
  return next;
};

const hasAttachment = (
  { imageAttachments = [], fileAttachments = [] }: WithAttachments,
  test: (attachment: ImageAttachment) => boolean
) => imageAttachments.some(test) || fileAttachments.some(test);

const withPicture = async <T extends WithAttachments>(
  message: T,
  picture: ImageAttachment
): Promise<T> => {
  const { dataUrl } = await withFile(picture);
  const { alt = '', size = '' } = message.image_url ?? {};
  return dataUrl ? { ...message, image_url: { url: dataUrl, alt, size } } : message;
};

/**
 * The messages with their files in them, or only those `isWanted`: a request must not read every
 * picture of its chat. Messages without such a pointer are handed back as they are.
 */
export const withFiles = <T extends WithAttachments>(
  messages: readonly T[],
  isWanted: (file: ImageAttachment) => boolean = () => true
): Promise<T[]> => {
  const isRead = (file: ImageAttachment) => isPointer(file) && isWanted(file);
  return Promise.all(
    messages.map(async (message) => {
      const picture = message.image_url && pictureAsAttachment(message.image_url);
      const next = picture && isRead(picture) ? await withPicture(message, picture) : message;
      return hasAttachment(next, isRead)
        ? mapAttachments(next, async (file) => (isRead(file) ? withFile(file) : file))
        : next;
    })
  );
};

/** Each once, however often the chat has it. */
const uniqueFiles = (files: readonly ImageAttachment[]) => [
  ...new Map(files.map((file) => [file.fileId, file])).values(),
];

/** Those still pointers once `withFiles` has read what is here. */
export const getMissingFiles = (messages: readonly WithAttachments[]) =>
  uniqueFiles(
    messages
      .flatMap(({ imageAttachments = [], fileAttachments = [], image_url: picture }) => [
        ...(picture ? [pictureAsAttachment(picture)] : []),
        ...imageAttachments,
        ...fileAttachments,
      ])
      .filter(isPointer)
  );

const describeGone = (files: readonly ImageAttachment[]) => {
  const names = files.map(({ name }) => name).join(', ');
  return files.length === 1
    ? { is: `${names} is no longer in this browser`, attach: 'Attach it again in a new message.' }
    : {
        is: `${names} are no longer in this browser`,
        attach: 'Attach them again in a new message.',
      };
};

/** Why a prompt can't be sent again to a model that works from its files, if it can't. */
export const findMissingFiles = async (files: readonly ImageAttachment[]) => {
  const gone: ImageAttachment[] = [];
  // One at a time: they are only checked, not kept.
  for (const file of uniqueFiles(files.filter(isPointer))) {
    if (!(await readStoredFile(file))) gone.push(file);
  }
  if (!gone.length) return undefined;
  const { is, attach } = describeGone(gone);
  return `${is}. ${attach}`;
};

export class MissingFileError extends Error {}

/**
 * For models that take pictures and videos to work from. They can't be told that one is gone, and
 * would charge for a result made without it, so nothing is sent then.
 */
export const readReferences = async (files: readonly ImageAttachment[]) => {
  const read = await Promise.all(files.map(withFile));
  const missing = uniqueFiles(read.filter(isPointer));
  if (missing.length) {
    const { is, attach } = describeGone(missing);
    throw new MissingFileError(`${is}, so nothing was sent. ${attach}`);
  }
  return read;
};

/** For a model: a file still missing after `withFiles` is named as such in place of its content. */
export const nameMissingFiles = <T extends WithAttachments & { content: string }>(
  message: T
): T => {
  if (!hasAttachment(message, isPointer)) return message;
  const { imageAttachments, fileAttachments } = message;
  const missing = [...(imageAttachments ?? []), ...(fileAttachments ?? [])].filter(isPointer);
  const notes = missing.map(
    ({ name }) =>
      `[Attached file: ${name}. It is no longer in the user's browser, so it can't be read.]`
  );
  const without = (list?: ImageAttachment[]) => list?.filter((file) => !isPointer(file));
  return {
    ...message,
    content: [...notes, message.content].filter(Boolean).join('\n\n'),
    imageAttachments: without(imageAttachments),
    fileAttachments: without(fileAttachments),
  };
};

/** Of files and pictures saved from this tab, so later saves of their chat don't read them again. */
const pointers = new WeakMap<object, Partial<ImageAttachment>>();

const isStorable = (attachment: ImageAttachment) => isBase64Url(attachment.dataUrl);

/** As it is shown, so its place can be kept until it is read. */
const getPictureSize = (bytes: Uint8Array) => {
  const header = readImageHeader(bytes);
  if (!header) return {};
  const { width, height, orientation } = header;
  return orientation >= 5 ? { width: height, height: width } : { width, height };
};

interface StoreContext {
  /** The ids of the files saved are added here. */
  stored: Set<string>;
  save: typeof saveChatFile;
}

/**
 * Saves the file and gives what points to it. Nothing for one that stays in its message, as in a
 * browser that can't keep Blobs. `source` is what holds it in memory.
 */
const storeFile = async (
  source: object,
  attachment: ImageAttachment,
  { stored, save }: StoreContext
): Promise<Partial<ImageAttachment> | undefined> => {
  let result: Awaited<ReturnType<typeof saveChatFile>> = 'failed';
  let pointer = pointers.get(source);
  try {
    // Looked for each time: another tab may have deleted all chats since.
    if (pointer?.fileId && (await hasChatFile(pointer.fileId).catch(() => false))) result = 'saved';
    else {
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = decodeDataUrl(attachment.dataUrl);
      } catch {
        // An imported chat may hold one that is no file at all.
        return undefined;
      }
      const blob = new Blob([bytes], { type: attachment.mediaType });
      const fileId = await hashFile(blob);
      const size = attachment.mediaType.startsWith('image/') ? getPictureSize(bytes) : {};
      pointer = { fileId, size: blob.size, ...size };
      result = await save(fileId, blob);
      if (result === 'saved') pointers.set(source, pointer);
    }
  } catch (error) {
    console.error('Failed to keep a file apart', error);
    if (isStorageFull(error)) result = 'full';
  }
  if (result === 'saved' && pointer?.fileId) {
    stored.add(pointer.fileId);
    return pointer;
  }
  if (result === 'full') throw new DOMException('No room for a file', 'QuotaExceededError');
  // A full disk often fails under another name, and in its message the file would fail that too.
  if (await canKeepBlobs()) throw new Error("A file couldn't be saved");
  return undefined;
};

type Picture = IImageMessage['image_url'];

/** The generated picture as a pointer, or as it is when it has no data or stays where it is. */
const storePicture = async (picture: Picture, context: StoreContext): Promise<Picture> => {
  const { url, ...rest } = picture;
  const mediaType = isBase64Url(url) && /^data:([^;,]+)/i.exec(url)?.[1];
  if (!mediaType) return picture;
  const pointer = await storeFile(picture, pictureAsAttachment({ url, mediaType }), context);
  if (!pointer) return picture;
  const { size: bytes, ...file } = pointer;
  return { ...rest, url: '', mediaType, bytes, ...file };
};

const storeMessage = async (message: IMessage, context: StoreContext): Promise<IMessage> => {
  let next = message;
  if (hasAttachment(message, isStorable)) {
    next = await mapAttachments(message, async (attachment) => {
      const pointer = isStorable(attachment) && (await storeFile(attachment, attachment, context));
      return pointer
        ? { ...attachment, dataUrl: '', ...pointer, size: attachment.size }
        : attachment;
    });
  }
  if (next.type !== 'image_url') return next;
  const picture = await storePicture(next.image_url, context);
  return picture === next.image_url ? next : { ...next, image_url: picture };
};

/**
 * Saves a file that no message has yet and gives the pointer to it, or nothing when it can't be kept
 * apart. Until a message names it, only `fileHoldersAtom` keeps it from being swept.
 */
export const storeAttachment = async (attachment: ImageAttachment) => {
  if (!fileStore.isWriting || !isStorable(attachment)) return undefined;
  const pointer = await storeFile(attachment, attachment, {
    stored: new Set(),
    save: saveChatFile,
  });
  return pointer && { ...attachment, dataUrl: '', ...pointer, size: attachment.size };
};

/**
 * Saves the files of the chats' messages and gives the messages with pointers in their place, and the
 * ids of the files. Save the messages right after, or the files are swept again. A chat whose files
 * don't fit is left out, and `error` says so: the others can still be saved.
 */
export const storeFiles = async (
  messagesByThread: Record<string, IMessage[]>,
  save = saveChatFile
) => {
  const stored: Record<string, IMessage[]> = {};
  const fileIds: Record<string, ReadonlySet<string>> = {};
  let error: unknown;
  for (const [threadId, messages] of Object.entries(messagesByThread)) {
    try {
      const own = new Set<string>();
      const context = { stored: own, save };
      const next: IMessage[] = [];
      for (const message of messages) next.push(await storeMessage(message, context));
      stored[threadId] = next;
      fileIds[threadId] = own;
    } catch (failure) {
      error = failure;
    }
  }
  return { stored, fileIds, error };
};

/** A project's files, which are only ever pointers. Throws when one can't be stored. */
export const storeProjectFiles = async (files: readonly ImageAttachment[]) => {
  const stored: ImageAttachment[] = [];
  for (const file of files) {
    const pointer = await storeFile(file, file, { stored: new Set(), save: saveChatFile });
    if (!pointer?.fileId) throw new Error("This browser can't keep files apart");
    const { id, name, mediaType, size } = file;
    stored.push({ id, name, mediaType, size, dataUrl: '', fileId: pointer.fileId });
  }
  return stored;
};

/** The same for the pictures of Compare runs. */
export const storeRunPictures = async <Run extends { columns: { image?: Picture }[] }>(
  runs: readonly Run[]
) => {
  const fileIds = new Set<string>();
  if (!fileStore.isWriting) return { stored: [...runs], fileIds };
  const stored: Run[] = [];
  for (const run of runs) {
    const columns: Run['columns'] = [];
    for (const column of run.columns) {
      const image =
        column.image && (await storePicture(column.image, { stored: fileIds, save: saveChatFile }));
      columns.push(image === column.image ? column : { ...column, image });
    }
    stored.push({ ...run, columns });
  }
  return { stored, fileIds };
};

/** Compare runs with their pictures in them. */
export const withRunPictures = <Run extends { columns: { image?: Picture }[] }>(
  runs: readonly Run[]
): Promise<Run[]> =>
  Promise.all(
    runs.map(async (run) => ({
      ...run,
      columns: await Promise.all(
        run.columns.map(async (column) => {
          const [{ image_url: image }] = await withFiles([{ image_url: column.image }]);
          return image === column.image ? column : { ...column, image };
        })
      ),
    }))
  );
