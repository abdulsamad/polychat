import type { Location, NavigateOptions, To } from 'react-router';

/**
 * Panels that are places of their own, kept in the address: they survive a reload, can be linked
 * to, and the browser's back closes them. Short-lived layers (the sidebar, menus, questions) stay
 * out of it; back closes those through `utils/back-dismiss.ts`.
 *
 * However many are open, they share one history entry, which closing the last one steps out of.
 */
export const urlPanels = ['settings', 'suite'] as const;
export type UrlPanel = (typeof urlPanels)[number];

type PanelLocation = Pick<Location, 'pathname' | 'search' | 'hash' | 'state'>;
type Navigation = { to: To; options: NavigateOptions };

/** Tells an entry added since this page loaded from one that a reload brought back. */
const pageId = Math.random().toString(36).slice(2);

const getPanelEntry = (location: Pick<Location, 'state'>): unknown => location.state?.panelEntry;

/** Whether the panel was opened by a press on this page, rather than by its address. */
export const wasOpenedHere = (location: Pick<Location, 'state'>) =>
  getPanelEntry(location) === pageId;

export const readPanel = (search: string, panel: UrlPanel) =>
  new URLSearchParams(search).get(panel);

/** The same address with the panel open, for coming back to it from elsewhere. */
export const withPanel = (path: string, panel: UrlPanel, value: string) => {
  const url = new URL(path, 'https://local.invalid');
  url.searchParams.set(panel, value);
  return url.pathname + url.search + url.hash;
};

const withSearch = (location: PanelLocation, params: URLSearchParams): To => ({
  pathname: location.pathname,
  search: params.toString(),
  hash: location.hash,
});

export const openPanel = (location: PanelLocation, panel: UrlPanel, value: string): Navigation => {
  const params = new URLSearchParams(location.search);
  const isAnyOpen = urlPanels.some((name) => params.has(name));
  params.set(panel, value);
  return {
    to: withSearch(location, params),
    options: isAnyOpen
      ? { replace: true, state: location.state, preventScrollReset: true }
      : { state: { ...location.state, panelEntry: pageId }, preventScrollReset: true },
  };
};

/** 'back' when the panel's own entry is on top; null when it isn't open. */
export const closePanel = (
  location: PanelLocation,
  panel: UrlPanel
): Navigation | 'back' | null => {
  const params = new URLSearchParams(location.search);
  if (!params.has(panel)) return null;
  params.delete(panel);
  const isAnotherOpen = urlPanels.some((name) => params.has(name));
  if (getPanelEntry(location) && !isAnotherOpen) return 'back';
  return {
    to: withSearch(location, params),
    options: { replace: true, state: location.state, preventScrollReset: true },
  };
};
