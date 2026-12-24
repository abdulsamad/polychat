import type { ComponentProps } from 'react';
import type { ImageAttachment } from 'utils';

import { DataCheckProvider } from '@/components/DataCheck';
import { ChatImageViewer } from './ChatImageViewer';

type ChatViewersProps = ComponentProps<typeof ChatImageViewer> &
  Pick<ComponentProps<typeof DataCheckProvider>, 'chatId' | 'onAsk'>;

/** What the files in a chat open in: the picture viewer, and the check of a data file. */
export const ChatViewers = ({ messages, chatId, onAsk, children }: ChatViewersProps) => {
  const isInChat = ({ id }: ImageAttachment) =>
    messages.some(({ imageAttachments = [], fileAttachments = [] }) =>
      [...imageAttachments, ...fileAttachments].some((file) => file.id === id)
    );
  return (
    <DataCheckProvider chatId={chatId} isInChat={isInChat} onAsk={onAsk}>
      <ChatImageViewer messages={messages}>{children}</ChatImageViewer>
    </DataCheckProvider>
  );
};
