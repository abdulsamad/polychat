import { readFileAsDataUrl } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { anySignal } from '@/utils/any-signal';
import { getPictureType, removePhotoDetails } from '@/utils/photo-details';

export interface ExportPicture {
  dataUrl: string;
  bytes: number;
  /** Nothing when the browser can't show it. */
  size?: { width: number; height: number };
  /** It may hold a place, a camera or a name that couldn't be taken out. */
  mayHaveDetails: boolean;
}

const readBytes = async (src: string, signal: AbortSignal) => {
  if (/^data:[^,]*;base64,/i.test(src)) {
    return { bytes: decodeDataUrl(src), type: /^data:([^;,]*)/i.exec(src)![1] };
  }
  const response = await fetch(src, {
    // A host that never answers must not hold the export forever.
    signal: anySignal([signal, AbortSignal.timeout(10_000)]),
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error(`The picture answered ${response.status}`);
  const blob = await response.blob();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
};

const measure = async (blob: Blob) => {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
};

const read = async (src: string, signal: AbortSignal): Promise<ExportPicture | undefined> => {
  try {
    const { bytes, type } = await readBytes(src, signal);
    // Generated pictures are all labeled PNG, whatever the model made.
    const mediaType = getPictureType(bytes) ?? type.toLowerCase();
    // An address on this site can answer with the app's own page.
    if (!mediaType.startsWith('image/')) return undefined;
    const cleaned = removePhotoDetails(bytes);
    const blob = new Blob([(cleaned ?? bytes) as BlobPart], { type: mediaType });
    return {
      dataUrl: await readFileAsDataUrl(blob),
      bytes: blob.size,
      size: await measure(blob),
      mayHaveDetails: !cleaned && !mediaType.startsWith('image/svg'),
    };
  } catch {
    return undefined;
  }
};

/** Reads each picture once for the file, without its hidden details. */
export const createPictureReader = (signal: AbortSignal) => {
  const pictures = new Map<string, Promise<ExportPicture | undefined>>();
  const sizes = new Map<string, ExportPicture['size']>();
  return {
    /** Nothing if it can't be read. */
    read: (src: string) => {
      const known =
        pictures.get(src) ??
        read(src, signal).then((picture) => {
          if (picture) sizes.set(picture.dataUrl, picture.size);
          return picture;
        });
      pictures.set(src, known);
      return known;
    },
    /** The size of a picture read before, by its new content. */
    getSize: (dataUrl: string) => sizes.get(dataUrl),
  };
};

export type PictureReader = ReturnType<typeof createPictureReader>;
