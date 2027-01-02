/** What the full screen view draws of the answers, by column id. */
export interface SlideViews {
  /** Drawn. They stay so, or their scroll position and what was run in them would be lost. */
  opened: ReadonlySet<string>;
  /** On screen now. Only these follow a growing answer. */
  visible: ReadonlySet<string>;
}

export const openViews = (columnId: string): SlideViews => ({
  opened: new Set([columnId]),
  visible: new Set([columnId]),
});

const withChange = (ids: ReadonlySet<string>, id: string, isIn: boolean) => {
  if (ids.has(id) === isIn) return ids;
  const next = new Set(ids);
  if (isIn) next.add(id);
  else next.delete(id);
  return next;
};

/** Keeps its identity when nothing changed, so React has nothing to render. */
export const noteSlide = (
  views: SlideViews,
  id: string,
  { isNear, isVisible }: { isNear?: boolean; isVisible?: boolean }
): SlideViews => {
  const opened = isNear || isVisible ? withChange(views.opened, id, true) : views.opened;
  const visible =
    isVisible === undefined ? views.visible : withChange(views.visible, id, isVisible);
  return opened === views.opened && visible === views.visible ? views : { opened, visible };
};

/**
 * The answer that counts as current once `shown` are on screen: the same one while it still is,
 * or while the view scrolls to `target`, and otherwise the nearest.
 */
export const getActiveSlide = (active: number, shown: ReadonlySet<number>, target?: number) => {
  if (target !== undefined) return target;
  if (!shown.size || shown.has(active)) return active;
  return [...shown].reduce((nearest, index) =>
    Math.abs(index - active) < Math.abs(nearest - active) ? index : nearest
  );
};

/** Where a press on previous or next goes side by side: one answer further in the row. */
export const getRowStep = (shown: ReadonlySet<number>, step: -1 | 1, count: number) => {
  if (!shown.size || shown.has(step < 0 ? 0 : count - 1)) return undefined;
  return Math.min(...shown) + step;
};

const ARROW_KEY_TAGS = new Set(['AUDIO', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO']);
const ARROW_KEY_ROLES = new Set([
  'combobox',
  'grid',
  'listbox',
  'menu',
  'option',
  'radio',
  'slider',
  'spinbutton',
  'tab',
  'textbox',
]);

interface KeyTarget<T> {
  tagName: string;
  isContentEditable?: boolean;
  scrollWidth: number;
  clientWidth: number;
  parentElement: T | null;
  getAttribute: (name: string) => string | null;
}

/**
 * Whether the left and right arrows belong to what has the focus: a control that uses them, or
 * something wide that they scroll. Also true outside of `view`, as a popover opened from it is
 * elsewhere on the page while React still hands its keys to the view.
 */
export const ownsSideArrows = <T extends KeyTarget<T>>(
  target: T,
  view: T,
  getOverflowX: (element: T) => string
) => {
  for (let element: T | null = target; element; element = element.parentElement) {
    if (element === view) return false;
    if (
      ARROW_KEY_TAGS.has(element.tagName) ||
      element.isContentEditable ||
      ARROW_KEY_ROLES.has(element.getAttribute('role') ?? '')
    ) {
      return true;
    }
    if (
      element.scrollWidth > element.clientWidth &&
      /auto|scroll/.test(getOverflowX(element)) &&
      element.getAttribute('data-slides') === null
    ) {
      return true;
    }
  }
  return true;
};

interface Box {
  top: number;
  height: number;
}

export interface ReadingPlace {
  /** The block at the top of the view. */
  index: number;
  /** How much of it is above the view, from 0 to 1. Its height changes with its width. */
  share: number;
}

/** Where someone is in an answer, to find it again after its text wraps at another width. */
export const findReadingPlace = (
  blocks: readonly Box[],
  viewTop: number
): ReadingPlace | undefined => {
  const index = blocks.findIndex(({ top, height }) => top + height > viewTop);
  if (index < 0) return undefined;
  const { top, height } = blocks[index];
  return { index, share: Math.max(0, (viewTop - top) / height) };
};

/** How far to scroll for the view to start at that place again. */
export const getPlaceOffset = (
  blocks: readonly Box[],
  viewTop: number,
  { index, share }: ReadingPlace
) => {
  const block = blocks[index];
  return block ? block.top + block.height * share - viewTop : 0;
};
