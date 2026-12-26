import { Component, type RefObject } from 'react';

const MOVE_MS = 200;
const ENTER_MS = 160;
/** Lets moving rows clear a new row's place before it shows. */
const ENTER_DELAY_MS = 60;

interface Props {
  listRef: RefObject<HTMLElement | null>;
  /** The query the list shows. Only a change of it moves the rows. */
  query: string;
  isInstant: boolean;
}

export const getListViewport = (list: HTMLElement | null) =>
  list?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');

/** Where each row in view is on screen, partway through a move included. */
const getVisibleTops = (viewport: HTMLElement) => {
  const view = viewport.getBoundingClientRect();
  const tops = new Map<string, { row: HTMLElement; top: number }>();
  viewport.querySelectorAll<HTMLElement>('[data-thread-id]').forEach((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    if (bottom > view.top && top < view.bottom) tops.set(row.dataset.threadId!, { row, top });
  });
  return tops;
};

/**
 * Starts the list at its top for each new query, gliding the chats that stay to their new place
 * and fading in the rest. It renders nothing, and is a class since only getSnapshotBeforeUpdate
 * can read the old places.
 */
class SearchResultsMotion extends Component<Props> {
  private moves: Animation[] = [];

  getSnapshotBeforeUpdate(previous: Props) {
    const viewport = getListViewport(this.props.listRef.current);
    return previous.query !== this.props.query && viewport ? getVisibleTops(viewport) : null;
  }

  componentDidUpdate(
    _previous: Props,
    _state: unknown,
    before: ReturnType<typeof getVisibleTops> | null
  ) {
    const viewport = getListViewport(this.props.listRef.current);
    if (!before || !viewport) return;
    this.moves.forEach((move) => move.cancel());
    this.moves = [];
    viewport.scrollTop = 0;
    if (this.props.isInstant || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const easing = getComputedStyle(viewport).getPropertyValue('--ease-out').trim() || 'ease-out';
    const entered: HTMLElement[] = [];
    getVisibleTops(viewport).forEach(({ row, top }, id) => {
      const from = before.get(id);
      if (!from) {
        entered.push(row);
      } else if (Math.abs(from.top - top) >= 1) {
        this.moves.push(
          row.animate(
            { transform: [`translateY(${from.top - top}px)`, 'none'] },
            { duration: MOVE_MS, easing }
          )
        );
      }
    });
    const delay = this.moves.length ? ENTER_DELAY_MS : 0;
    entered.forEach((row) =>
      row.animate({ opacity: [0, 1] }, { duration: ENTER_MS, delay, easing, fill: 'backwards' })
    );
  }

  render() {
    return null;
  }
}

export default SearchResultsMotion;
