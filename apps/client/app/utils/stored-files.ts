/*
 * Data, Word, PowerPoint and PDF files of chats, kept apart from their messages: each once, as a Blob
 * named by its SHA-256 (`chatFileKey`), with a pointer in the messages: a `fileId` and no `dataUrl`. In
 * memory an attachment may be either, and one just attached keeps its `dataUrl` until a reload, so
 * whatever needs the content gets it through `withFile` or `withFiles`.
 *
 * Pictures and text files are still written into their messages, but may be pointers too: so may a
 * generated picture (`image_url`). PDFs of older chats stay until their chat is saved again.
 */
import type { ImageAttachment } from 'utils';

import type { IImageMessage, IMessage } from '@/store';
import { readFileAsDataUrl } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { fetchDemoFile } from '@/utils/demo-files';
import { canKeepBlobs, getChatFile, hashFile, readChatFile, saveChatFile } from '@/utils/lforage';
import { isPythonFile } from '@/utils/python/chat-files';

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

/** The ids of files saved from this tab, so later saves of their chat don't read them again. */
const fileIds = new WeakMap<ImageAttachment, string>();

const isStorable = (attachment: ImageAttachment) =>
  isPythonFile(attachment) && attachment.dataUrl.startsWith('data:');

/**
 * Saves the file and gives the pointer to it. A browser that can't keep Blobs keeps the file in its
 * message.
 */
const toPointer = async (attachment: ImageAttachment): Promise<ImageAttachment> => {
  if (!isStorable(attachment)) return attachment;
  let result: Awaited<ReturnType<typeof saveChatFile>> | undefined;
  let fileId = fileIds.get(attachment);
  try {
    // Looked for each time: another tab may have deleted all chats since.
    if (fileId && (await getChatFile(fileId).catch(() => null))) result = 'saved';
    else {
      const blob = new Blob([decodeDataUrl(attachment.dataUrl)], { type: attachment.mediaType });
      fileId = await hashFile(blob);
      result = await saveChatFile(fileId, blob);
      if (result === 'saved') fileIds.set(attachment, fileId);
    }
  } catch (error) {
    console.error('Failed to keep a file apart', error);
  }
  // Once pictures are kept apart too, their pointers must carry `width` and `height`.
  if (result === 'saved' && fileId) return { ...attachment, dataUrl: '', fileId };
  if (result === 'full') throw new DOMException('No room for a file', 'QuotaExceededError');
  // A full disk often fails under another name. In its message the file would fail the save of
  // every chat.
  if (result === 'failed' && (await canKeepBlobs())) throw new Error("A file couldn't be saved");
  return attachment;
};

/**
 * Saves the files of the chats' messages and leaves pointers in them: only within `updateMessages`.
 * A chat whose files don't fit is left out, and `error` says so: the other chats can still be saved.
 */
export const storeFiles = async (messagesByThread: Record<string, IMessage[]>) => {
  const stored: Record<string, IMessage[]> = {};
  let error: unknown;
  for (const [threadId, messages] of Object.entries(messagesByThread)) {
    try {
      const next: IMessage[] = [];
      for (const message of messages) {
        next.push(
          hasAttachment(message, isStorable) ? await mapAttachments(message, toPointer) : message
        );
      }
      stored[threadId] = next;
    } catch (failure) {
      error = failure;
    }
  }
  return { stored, error };
};
