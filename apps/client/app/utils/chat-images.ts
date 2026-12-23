import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store/index';
import { isDrawableImage } from '@/utils';

/** One picture in the full screen viewer. */
export interface ViewerImage {
  id: string;
  url: string;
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

export const isViewableAttachment = (attachment: ImageAttachment) =>
  Boolean(attachment.dataUrl) && isDrawableImage(attachment);

export const attachmentToViewerImage = (
  attachment: ImageAttachment,
  id = attachment.id
): ViewerImage => ({
  id,
  url: attachment.dataUrl,
  alt: attachment.name,
  name: attachment.name,
});

/**
 * Every picture in a chat, in the order the chat shows them: a generated image, then the images a
 * message carries (attached or made by its image tool), then the ones it found on the web.
 */
export const getChatImages = (messages: readonly IMessage[]): ViewerImage[] =>
  messages.flatMap((message) => {
    const images: ViewerImage[] = [];
    if (message.type === 'image_url' && message.image_url.url && message.image_url.size) {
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
