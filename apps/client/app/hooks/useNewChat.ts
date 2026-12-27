import { useCallback } from 'react';
import { useMatch, useNavigate } from 'react-router';
import { useAtomValue } from 'jotai';

import { hasMessagesAtom, threadAtom } from '@/store';
import { threadProjectAtom } from '@/store/projects';
import { useSidebar } from '@/components/ui/sidebar';

/** What every "New chat" does, and whether the open page is one already. */
export const useNewChat = () => {
  const hasMessages = useAtomValue(hasMessagesAtom);
  const isIncognito = Boolean(useAtomValue(threadAtom)?.metadata.incognito);
  const isInProject = Boolean(useAtomValue(threadProjectAtom));
  const isCompareRoute = Boolean(useMatch('/compare'));
  const isMovieRoute = Boolean(useMatch('/movie/*'));
  const isProjectRoute = Boolean(useMatch('/project/:projectId'));
  const navigate = useNavigate();
  const { setOpenMobile, isMobile } = useSidebar();

  // It isn't listed until its first message, so New chat stands for it. One in a project isn't what
  // New chat opens.
  const isInNewChat =
    !hasMessages &&
    !isIncognito &&
    !isInProject &&
    !isCompareRoute &&
    !isMovieRoute &&
    !isProjectRoute;

  const openNewChat = useCallback(() => {
    setOpenMobile(false);

    if (isInNewChat) {
      // Nothing to open: go straight to typing. Phones skip it, so the keyboard doesn't jump up.
      if (!isMobile) document.querySelector<HTMLElement>('.composer-editor')?.focus();
      return;
    }

    navigate('/');
  }, [isInNewChat, isMobile, navigate, setOpenMobile]);

  return { isInNewChat, openNewChat };
};
