import type { ImageAttachment } from 'utils';

import type { IImageMessage, IMessage } from '@/store/index';
import { isDrawableImage } from '@/utils';
import { isPointer, pictureAsAttachment, readStoredFile } from '@/utils/stored-files';

/** One picture in the full screen viewer. */
export interface ViewerImage {
  id: string;
  /** Empty for a picture kept apart from its message, which `fileId` names. */
  url: string;
  fileId?: string;
  mediaType?: string;
  /** The model's revised prompt for a generated image, or the file name of an attachment. */
  alt: string;
  /** The size a generated image was asked for. */
  size?: string;
  /** The file name, for an attachment. */
  name?: string;
  /** The page a found picture is on. Its site rarely lets the app read it, so it is only viewed. */
  pageUrl?: string;
}

export const chatImageId = (messageId: string, attachmentId?: string) =>
  attachmentId ? `${messageId}:${attachmentId}` : `${messageId}:image`;

export const foundImageId = (messageId: string, index: number) =>
  chatImageId(messageId, `found-${index}`);

/** A found picture's size in pixels, as text. An SVG has none: it is as sharp at any size. */
export const resolutionOf = (url: string, width: number, height: number) =>
  width && height && !/\.svg(?:[?#]|$)/i.test(url) ? `${width} x ${height}` : undefined;

export const isViewableAttachment = (attachment: ImageAttachment) =>
  (Boolean(attachment.dataUrl) || isPointer(attachment)) && isDrawableImage(attachment);

export const attachmentToViewerImage = (
  attachment: ImageAttachment,
  id = attachment.id
): ViewerImage => ({
  id,
  url: attachment.dataUrl,
  alt: attachment.name,
  name: attachment.name,
  ...(isPointer(attachment) && { fileId: attachment.fileId, mediaType: attachment.mediaType }),
});

/** What "Copy image" copies of a message: the picture that was generated, or the first attached. */
export const getMainPicture = ({
  type,
  image_url: picture,
  imageAttachments,
}: Pick<IMessage, 'type' | 'imageAttachments'> & Partial<Pick<IImageMessage, 'image_url'>>) => {
  const main =
    type === 'image_url'
      ? picture && pictureAsAttachment(picture)
      : imageAttachments?.find(isDrawableImage);
  return main && (main.dataUrl || isPointer(main)) ? main : undefined;
};

/** The picture's content, or null when this browser no longer has it. */
export const readPicture = async (picture: ImageAttachment) => {
  if (isPointer(picture)) return readStoredFile(picture);
  const response = await fetch(picture.dataUrl);
  if (!response.ok) throw new Error(`Image request failed: ${response.status}`);
  return response.blob();
};

/**
 * Every picture in a chat, in the order the chat shows them: a generated image, then the images a
 * message carries (attached or made by its image tool), then the ones it found on the web.
 */
export const getChatImages = (messages: readonly IMessage[]): ViewerImage[] =>
  messages.flatMap((message) => {
    const images: ViewerImage[] = [];
    if (message.type === 'image_url' && getMainPicture(message) && message.image_url.size) {
      images.push({ id: chatImageId(message.id), ...message.image_url });
    }
    for (const attachment of [
      ...(message.imageAttachments ?? []),
      ...(message.fileAttachments ?? []),
    ]) {
      if (isViewableAttachment(attachment)) {
        images.push(attachmentToViewerImage(attachment, chatImageId(message.id, attachment.id)));
      }
    }
    message.foundImages?.forEach(({ url, pageUrl, title }, index) => {
      images.push({ id: foundImageId(message.id, index), url, alt: title ?? '', pageUrl });
    });
    return images;
  });
