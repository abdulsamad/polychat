import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import type { IMessage } from '@/store/index';
import { getChatImages } from '@/utils/chat-images';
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
  const images = openId ? getChatImages(messages) : [];
  const index = images.findIndex(({ id }) => id === openId);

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
        onOpenChange={(open) => {
          if (!open) setOpenId(undefined);
        }}
      />
    </OpenChatImageContext.Provider>
  );
};
