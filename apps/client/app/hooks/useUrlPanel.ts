import { useCallback } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useLocation, useNavigate } from 'react-router';

import {
  userSettingsScrollTargetAtom,
  workspaceReadyAtom,
  type UserSettingsScrollTarget,
} from '@/store';
import { closePanel, openPanel, readPanel, wasOpenedHere, type UrlPanel } from '@/utils/url-panels';

// Going back takes a moment; a second close meanwhile would leave the page.
let isGoingBack = false;

/**
 * The address as it is now. The rendered one can lag behind: React may still be drawing the last
 * change, and a toast's action can outlive the page that made it. The router keeps an entry's
 * state under `usr`.
 */
export const getCurrentLocation = () => {
  const { pathname, search, hash } = window.location;
  return { pathname, search, hash, state: window.history.state?.usr ?? null };
};

/** A panel whose open state is in the address (see `utils/url-panels.ts`). */
export const useUrlPanel = (panel: UrlPanel) => {
  const location = useLocation();
  const navigate = useNavigate();

  const open = useCallback(
    (value: string) => {
      const { to, options } = openPanel(getCurrentLocation(), panel, value);
      void navigate(to, options);
    },
    [navigate, panel]
  );

  const close = useCallback(() => {
    const step = closePanel(getCurrentLocation(), panel);
    if (!step || isGoingBack) return;
    if (step !== 'back') {
      void navigate(step.to, step.options);
      return;
    }
    isGoingBack = true;
    window.addEventListener('popstate', () => (isGoingBack = false), { once: true });
    void navigate(-1);
  }, [navigate, panel]);

  return { value: readPanel(location.search, panel), location, open, close };
};

/** Settings, opened at one of its sections or at its first page. */
export const useSettingsPanel = () => {
  const { value, location, open, close } = useUrlPanel('settings');
  const setScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const isWorkspaceReady = useAtomValue(workspaceReadyAtom);

  const openSettings = useCallback(
    (section?: UserSettingsScrollTarget) => {
      setScrollTarget(section ?? null);
      // Not the name of a page: which one is first depends on the account.
      open(section ?? 'start');
    },
    [open, setScrollTarget]
  );

  return {
    section: value,
    // Opened by its address, it waits for the account whose settings it shows.
    isOpen: value !== null && (isWorkspaceReady || wasOpenedHere(location)),
    openSettings,
    closeSettings: close,
  };
};
