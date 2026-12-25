import type { ImageAttachment } from 'utils';

import { isBase64Url } from '@/utils/data-url';
import { isPointer, toFile } from '@/utils/stored-files';

const canShareFiles = (files: File[]) =>
  files.length > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files });

/** Whether the device's share sheet takes a file of this kind. */
export const canShareFile = (name: string, type: string) =>
  typeof navigator.share === 'function' && canShareFiles([new File([''], name, { type })]);

/**
 * Opens the system share sheet with a message's text and the files the device can share. Files it
 * can't are named in the text. `summary` is shared when no file can be, so it should name them all.
 */
export const shareWithFiles = async (
  text: string,
  attachments: readonly ImageAttachment[],
  summary: string
) => {
  const read = await Promise.all(
    attachments.map(async (attachment) => {
      const { dataUrl, name, mediaType } = attachment;
      // Safari can't fetch a large data URL.
      if (isPointer(attachment) || isBase64Url(dataUrl)) return toFile(attachment);
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error(`Attachment request failed: ${response.status}`);
      const blob = await response.blob();
      return new File([blob], name, { type: mediaType || blob.type });
    })
  );
  const files = read.filter((file) => file !== null);
  const shareable = files.filter((file) => canShareFiles([file]));
  if (!canShareFiles(shareable)) return navigator.share({ text: summary });

  const left = [
    ...files.filter((file) => !shareable.includes(file)),
    // Gone from this browser.
    ...attachments.filter((_, at) => !read[at]),
  ].map(({ name }) => name);
  return navigator.share({
    text: [text.trim(), ...left].filter(Boolean).join('\n') || undefined,
    files: shareable,
  });
};
