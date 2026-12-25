import { Outlet } from 'react-router';

import ChatQueueProvider from '@/components/ChatQueueProvider';
import { useIncognitoLeaveWarning } from '@/hooks/useIncognitoLeaveWarning';

/**
 * Runs replies for the app and for the reading pages beside it. It must stay mounted between them:
 * going back from a chat to /privacy would otherwise cut its reply off.
 */
const Chats = () => {
  useIncognitoLeaveWarning();

  return (
    <>
      <ChatQueueProvider />
      <Outlet />
    </>
  );
};

export default Chats;
