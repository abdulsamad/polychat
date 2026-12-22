import { useCallback, useRef } from 'react';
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

/** A panel whose open state is in the address (see `utils/url-panels.ts`). */
export const useUrlPanel = (panel: UrlPanel) => {
  const location = useLocation();
  const navigate = useNavigate();
  const locationRef = useRef(location);
  locationRef.current = location;

  const open = useCallback(
    (value: string) => {
      const { to, options } = openPanel(locationRef.current, panel, value);
      void navigate(to, options);
    },
    [navigate, panel]
  );

  const close = useCallback(() => {
    const step = closePanel(locationRef.current, panel);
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

/** Settings, opened at one of its sections or at the top. */
export const useSettingsPanel = () => {
  const { value, location, open, close } = useUrlPanel('settings');
  const setScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const isWorkspaceReady = useAtomValue(workspaceReadyAtom);

  const openSettings = useCallback(
    (section?: UserSettingsScrollTarget) => {
      setScrollTarget(section ?? null);
      open(section ?? 'general');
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
