import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store/index';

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
}

export const chatImageId = (messageId: string, attachmentId?: string) =>
  attachmentId ? `${messageId}:${attachmentId}` : `${messageId}:image`;

export const isViewableAttachment = ({ mediaType, dataUrl }: ImageAttachment) =>
  mediaType.startsWith('image/') && Boolean(dataUrl);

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
 * message carries (attached or made by its image tool).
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
    return images;
  });
