import type { ImageAttachment as Attachment } from 'utils';

import type { IMessage } from '@/store';
import { isDrawableImage, readFileAsDataUrl } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { EXPORT_FOLDER, linkInMarkdown, nameFolderFiles, namePicture } from '@/utils/export-folder';
import { anySignal } from '@/utils/any-signal';
import { getMissingFiles, isPointer } from '@/utils/stored-files';
import { formatThreadForSharing, getExportFileName, toMarkdownBlob } from '@/utils/thread-export';
import { createZip } from '@/utils/zip';
import { createPictureReader, type PictureReader } from './pictures';

const FILE_LIMIT_MS = 30_000;

/** Something to put in the folder, and what in the chat it is. */
interface Media {
  source: object;
  /** What the text calls it. */
  label: string;
  /** For the window, when it can't go in. */
  title: string;
  name: string;
  dataUrl: string;
  isPicture: boolean;
  mayHaveDetails: boolean;
}

const typeOf = (dataUrl: string) => /^data:([^;,]*)/i.exec(dataUrl)?.[1] ?? '';

const readAttachment = async (
  file: Attachment,
  pictures: PictureReader,
  signal: AbortSignal
): Promise<Media> => {
  const media = {
    source: file,
    label: file.name,
    title: file.name,
    name: file.name,
    dataUrl: file.dataUrl,
    isPicture: false,
    mayHaveDetails: false,
  };
  if (isDrawableImage(file) || /^image\/(?!svg)/i.test(file.mediaType)) {
    const picture = await pictures.read(file.dataUrl);
    if (!picture) {
      const isHere = /^data:/i.test(file.dataUrl);
      return { ...media, dataUrl: isHere ? file.dataUrl : '', mayHaveDetails: true };
    }
    const { dataUrl, mayHaveDetails } = picture;
    // One the browser can't show may still open elsewhere, so it goes in as a file.
    return picture.size
      ? {
          ...media,
          name: namePicture(file.name, typeOf(dataUrl)),
          dataUrl,
          isPicture: true,
          mayHaveDetails,
        }
      : { ...media, dataUrl, mayHaveDetails };
  }
  if (/^data:/i.test(file.dataUrl)) return media;
  // The example chats name files of this site.
  const response = await fetch(file.dataUrl, {
    signal: anySignal([signal, AbortSignal.timeout(FILE_LIMIT_MS)]),
  }).catch(() => undefined);
  return {
    ...media,
    dataUrl: response?.ok ? await readFileAsDataUrl(await response.blob()) : '',
  };
};

/** Reads a chat's pictures and files once, and makes its Markdown with and without them. */
export const prepareMarkdown = async (
  name: string,
  messages: readonly IMessage[],
  signal: AbortSignal
) => {
  const pictures = createPictureReader(signal);
  let generated = 0;
  const reading = messages.flatMap((message): Promise<Media>[] => {
    if (message.type === 'image_url') {
      const { image_url: source } = message;
      if (!source.url) return [];
      generated += 1;
      const fileName = `picture-${generated}`;
      return [
        pictures.read(source.url).then((picture) => ({
          source,
          label: source.alt || 'Generated picture',
          title: 'a generated picture',
          name: namePicture(fileName, typeOf(picture?.dataUrl ?? '')),
          dataUrl: (picture?.size && picture.dataUrl) || '',
          isPicture: true,
          mayHaveDetails: picture?.mayHaveDetails ?? false,
        })),
      ];
    }
    if (message.type !== 'text') return [];
    return [...(message.imageAttachments ?? []), ...(message.fileAttachments ?? [])]
      .filter((file) => !isPointer(file))
      .map((file) => readAttachment(file, pictures, signal));
  });
  const media = await Promise.all(reading);
  signal.throwIfAborted();

  const names = nameFolderFiles(media.filter(({ dataUrl }) => dataUrl));
  const contents = new Map<string, Uint8Array<ArrayBuffer>>();
  const links = new Map<object, string>();
  const kept: Media[] = [];
  const unread: string[] = [];
  for (const item of media) {
    const folderName = names.get(item);
    try {
      if (!folderName) throw new Error("The file couldn't be read");
      // The same file attached twice is there once.
      if (!contents.has(folderName)) {
        // Lets a press on Cancel through.
        await new Promise((resolve) => setTimeout(resolve));
        signal.throwIfAborted();
        contents.set(folderName, decodeDataUrl(item.dataUrl));
        kept.push(item);
      }
      links.set(item.source, linkInMarkdown({ ...item, folderName }));
    } catch (error) {
      signal.throwIfAborted();
      console.error('Failed to read a file for the export:', error);
      unread.push(item.title);
    }
  }

  const text = toMarkdownBlob(formatThreadForSharing(name, messages));
  const linked = new TextEncoder().encode(formatThreadForSharing(name, messages, links));
  return {
    text,
    /** Nothing when none of them could be read. */
    zip: contents.size
      ? createZip([
          { name: getExportFileName(name, 'md'), bytes: linked },
          ...Array.from(contents, ([file, bytes]) => ({ name: `${EXPORT_FOLDER}/${file}`, bytes })),
        ])
      : undefined,
    names: [...contents.keys()],
    size: Array.from(contents.values()).reduce((total, { length }) => total + length, 0),
    missing: getMissingFiles(messages).map((file) => file.name),
    unread,
    detailed: kept.filter(({ mayHaveDetails }) => mayHaveDetails).map(({ title }) => title),
  };
};

export type PreparedMarkdown = Awaited<ReturnType<typeof prepareMarkdown>>;
