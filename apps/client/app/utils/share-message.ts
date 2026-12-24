import type { ImageAttachment } from 'utils';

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
  const files = await Promise.all(
    attachments.map(async ({ dataUrl, name, mediaType }) => {
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error(`Attachment request failed: ${response.status}`);
      const blob = await response.blob();
      return new File([blob], name, { type: mediaType || blob.type });
    })
  );
  const shareable = files.filter((file) => canShareFiles([file]));
  if (!canShareFiles(shareable)) return navigator.share({ text: summary });

  const left = files.filter((file) => !shareable.includes(file)).map(({ name }) => name);
  return navigator.share({
    text: [text.trim(), ...left].filter(Boolean).join('\n') || undefined,
    files: shareable,
  });
};
