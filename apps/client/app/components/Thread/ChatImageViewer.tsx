import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { useAtomValue } from 'jotai';

import type { IMessage } from '@/store/index';
import { getChatImages, type ViewerImage } from '@/utils/chat-images';
import { findViewedPicture, isEditablePicture } from '@/utils/chat-pictures';
import { composerAtom } from '@/hooks/useChatTools';
import { unavailableImages } from '@/components/Message/FoundImages';
import ImageEditorDialog from '@/components/Message/ImageEditorDialog';

const OpenChatImageContext = createContext<((id: string) => void) | undefined>(undefined);

/** Opens a picture of the open chat in the viewer, by its `chatImageId`. */
export const useOpenChatImage = () => useContext(OpenChatImageContext);

interface ChatImageViewerProps {
  messages: readonly IMessage[];
  children: ReactNode;
}

/**
 * One viewer for every picture in the chat, so it can move between them. The opener is a stable
 * state setter, so messages that use it are not rendered again when it opens.
 */
export const ChatImageViewer = ({ messages, children }: ChatImageViewerProps) => {
  const [openId, setOpenId] = useState<string>();
  // Listed only while open: the chat changes on every streamed token.
  // Found pictures whose site refused them are not in the chat, so they are skipped here too.
  const images = openId
    ? getChatImages(messages).filter(({ id, url }) => id === openId || !unavailableImages.has(url))
    : [];
  const index = images.findIndex(({ id }) => id === openId);
  const editPicture = useAtomValue(composerAtom)?.editPicture;
  const getEditWithAI = ({ id }: ViewerImage) => {
    const picture = editPicture && findViewedPicture(messages, id);
    return picture && isEditablePicture(picture) ? () => editPicture(picture) : undefined;
  };

  // A picture deleted while it is shown closes the viewer.
  useEffect(() => {
    if (openId && index === -1) setOpenId(undefined);
  }, [openId, index]);

  return (
    <OpenChatImageContext.Provider value={setOpenId}>
      {children}
      <ImageEditorDialog
        images={images}
        index={Math.max(0, index)}
        onIndexChange={(next) => setOpenId(images[next]?.id)}
        open={index !== -1}
        getEditWithAI={getEditWithAI}
        // A found picture the grid had not tried yet: left out from the next move on.
        onImageError={({ url, pageUrl }) => {
          if (pageUrl) unavailableImages.add(url);
        }}
        onOpenChange={(open) => {
          if (!open) setOpenId(undefined);
        }}
      />
    </OpenChatImageContext.Provider>
  );
};
