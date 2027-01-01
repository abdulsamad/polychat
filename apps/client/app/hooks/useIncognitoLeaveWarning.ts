import { useEffect } from 'react';
import { useAtomValue } from 'jotai';

import { hasIncognitoMessagesAtom, incognitoIdsWithMessagesAtom } from '@/store';
import { rememberIncognitoChats } from '@/utils/incognito-session';

/**
 * Asks the browser to confirm leaving the page while an incognito chat has messages, since a
 * reload, close or sign-in redirect ends it. Mobile browsers mostly skip the prompt; the incognito
 * bar and the notice after a reload cover them. That notice needs the chat ids, kept for the tab.
 * Android's pull to refresh is off meanwhile (`data-no-pull` in `app.css`), as it is easily done by
 * accident.
 */
export const useIncognitoLeaveWarning = () => {
  const hasIncognitoMessages = useAtomValue(hasIncognitoMessagesAtom);
  const incognitoIds = useAtomValue(incognitoIdsWithMessagesAtom);

  useEffect(() => {
    rememberIncognitoChats(incognitoIds ? incognitoIds.split(',') : []);
  }, [incognitoIds]);

  useEffect(() => {
    if (!hasIncognitoMessages) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers need returnValue set; the text itself is never shown.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    document.body.toggleAttribute('data-no-pull', true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.body.toggleAttribute('data-no-pull', false);
    };
  }, [hasIncognitoMessages]);
};
