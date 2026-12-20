/**
 * Which drop target a file drag belongs to. Targets come in two kinds: `area` targets (the
 * sidebar, for importing chats) take a drag only while it is over them and they accept its files,
 * and `page` targets (a composer) take it anywhere else on the page: an image dragged over the
 * sidebar still attaches. A target that is gone, or covered (behind a
 * dialog, an inert page), takes nothing. Of several matches, the one added last wins: it is the
 * newest on screen. Run `utils/file-drop-target.test.ts` (see its header) after changing it.
 */
export interface DropTargetCandidate {
  scope: 'page' | 'area';
  /** On the page and not covered. */
  available: boolean;
  /** The element under the pointer is inside the target. */
  under: boolean;
  /** The target would take the files dragged. */
  accepts: boolean;
}

/** The index of the target for the drag, or -1 when no target takes it. */
export const pickDropTarget = (candidates: readonly DropTargetCandidate[]) => {
  let page = -1;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const { scope, available, under, accepts } = candidates[index];
    if (!available) continue;
    if (scope === 'area' && under && accepts) return index;
    if (scope === 'page' && page < 0) page = index;
  }
  return page;
};
