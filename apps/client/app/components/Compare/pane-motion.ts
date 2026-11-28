import { createContext, useContext } from 'react';

/** The app's strong ease-out (`--ease-out`), for entrances and exits. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Panes slide into a closed gap or a new slot with a critically damped spring. */
export const PANE_LAYOUT_SPRING = { type: 'spring', bounce: 0, duration: 0.35 } as const;
/** Shared-element moves (a name into its header, a pane into the overview grid). */
export const PANE_MORPH_SPRING = { type: 'spring', bounce: 0, duration: 0.3 } as const;

/** Shared-layout ids, so a pane's frame and its model name can travel between surfaces. */
export const paneFrameLayoutId = (paneKey: string) => `compare-pane-frame-${paneKey}`;
export const paneNameLayoutId = (slotId: string, sample: number) =>
  `compare-pane-name-${slotId}:${sample}`;

interface PaneOverviewState {
  /** The overview grid is showing; panes hand their frames to it and fade their content. */
  isOpen: boolean;
  /** The overview just closed; frames are flying back to their panes. */
  isClosing: boolean;
}

export const PaneOverviewContext = createContext<PaneOverviewState>({
  isOpen: false,
  isClosing: false,
});

export const usePaneOverview = () => useContext(PaneOverviewContext);
