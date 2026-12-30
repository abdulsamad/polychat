import { moveThread } from '@/hooks/useFollowLatest';

const OPENING_MS = 300;
const GAP_PX = 16;

/** Scrolls along as a box at the thread's end opens, so far that its top stays in view. */
export const keepOpeningInView = (box: HTMLElement) => {
  const viewport = box.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  if (!viewport) return;
  const startedAt = performance.now();
  let position = viewport.scrollTop;
  const step = () => {
    // The reader scrolls, and goes first.
    if (Math.abs(viewport.scrollTop - position) > 1) return;
    const view = viewport.getBoundingClientRect();
    const { top, bottom } = box.getBoundingClientRect();
    const hidden = Math.min(bottom + GAP_PX - view.bottom, top - GAP_PX - view.top);
    if (hidden > 0) moveThread(viewport, viewport.scrollTop + hidden);
    position = viewport.scrollTop;
    if (performance.now() - startedAt < OPENING_MS) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};
