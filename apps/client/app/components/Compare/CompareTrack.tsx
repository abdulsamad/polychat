import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronRightIcon, LayoutGridIcon, PlusIcon, TrophyIcon } from 'lucide-react';

import type { IImageMessage } from '@/store';
import { cn } from '@/utils';
import type { AnswerOutcome } from '@/utils/compare-metrics';
import ComparePicture from '@/components/Compare/ComparePicture';
import OutcomeMark from '@/components/Compare/OutcomeMark';
import { Button } from '@/components/ui/button';
import {
  EASE_OUT,
  PANE_LAYOUT_SPRING,
  PANE_MORPH_SPRING,
  PaneOverviewContext,
  paneFrameLayoutId,
} from '@/components/Compare/pane-motion';
import { useBackDismiss } from '@/hooks/useBackDismiss';

/** Without `scrollend` (older iOS Safari), a scroll counts as settled after this much quiet. */
const SCROLL_IDLE_MS = 120;
const SCROLL_SETTLE_CAP_MS = 900;
/** Page dots: one 24px step per pane (the minimum target size), a 6px dot centered in each. */
const DOT_STEP = 24;
const DOT_SIZE = 6;
/** Frames fly back from the overview with the morph spring; panes then drop their frames. */
const OVERVIEW_CLOSE_MS = 450;

export interface CompareTrackHandle {
  /** Brings a pane to its snap position and resolves once the scroll has settled. */
  scrollToIndex: (index: number, options?: { smooth?: boolean }) => Promise<void>;
}

/** What the dots and the overview grid show for one pane. Never a hidden model's identity. */
export interface PaneSummary {
  key: string;
  label: string;
  status: string;
  /** How its answer ended, shown in place of the plain status. */
  outcome?: AnswerOutcome;
  /** Plain text of the answer so far, or the error. */
  excerpt?: string;
  image?: IImageMessage['image_url'];
  isWinner?: boolean;
  hasProblem?: boolean;
}

interface CompareTrackProps {
  ref?: Ref<CompareTrackHandle>;
  /** One summary per pane, in pane order, keyed like the panes. */
  panes: readonly PaneSummary[];
  maxPanes: number;
  canAdd: boolean;
  /** Why adding is unavailable, or a note once the row is past a comfortable size. */
  addHint?: string;
  onAdd: () => void;
  /** The key of the pane the user just removed, so only that pane fades out. */
  removedKey: string | null;
  /** The panes, each a keyed ComparePane. */
  children: ReactNode;
}

const waitForScrollEnd = (scroller: HTMLElement) =>
  new Promise<void>((resolve) => {
    let idle = 0;
    const finish = () => {
      window.clearTimeout(idle);
      window.clearTimeout(cap);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('scrollend', finish);
      resolve();
    };
    const onScroll = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(finish, SCROLL_IDLE_MS);
    };
    const cap = window.setTimeout(finish, SCROLL_SETTLE_CAP_MS);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('scrollend', finish);
    // A target that is already in place never scrolls at all.
    idle = window.setTimeout(finish, SCROLL_IDLE_MS);
  });

/**
 * The row of compare panes. Native scroll snap does the swiping, so momentum, rubber banding
 * and one-pane-per-flick come from the platform. Phones show one pane at a time with a floating
 * edge button (next pane, or add on the last); wider screens end the row with an add strip.
 * When the panes do not all fit, page dots follow the scroll 1:1 and an overview grid shows
 * every pane at once; each grid card grows out of its pane and flies back when one is picked.
 */
const CompareTrack = ({
  ref,
  panes,
  maxPanes,
  canAdd,
  addHint,
  onAdd,
  removedKey,
  children,
}: CompareTrackProps) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  /** How many panes fit side by side at this width. */
  const [visibleCount, setVisibleCount] = useState(1);
  const [isOverviewOpen, setIsOverviewOpen] = useState(false);
  const [isOverviewClosing, setIsOverviewClosing] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const paneCount = panes.length;
  const isOverflowing = paneCount > visibleCount;

  const getPanes = () =>
    Array.from(scrollerRef.current?.querySelectorAll<HTMLElement>('[data-pane]') ?? []);
  const getSnapOffset = (scroller: HTMLElement) =>
    parseFloat(getComputedStyle(scroller).scrollPaddingLeft) || 0;

  const scrollToIndex = useCallback(
    async (index: number, { smooth = true }: { smooth?: boolean } = {}) => {
      const scroller = scrollerRef.current;
      const pane = getPanes()[index];
      if (!scroller || !pane) return;
      const settled = waitForScrollEnd(scroller);
      scroller.scrollTo({
        left: pane.offsetLeft - getSnapOffset(scroller),
        behavior: smooth && !shouldReduceMotion ? 'smooth' : 'auto',
      });
      await settled;
    },
    [shouldReduceMotion]
  );
  useImperativeHandle(ref, () => ({ scrollToIndex }), [scrollToIndex]);

  // One pass per frame while scrolling: the dot indicator moves 1:1 with the scroll (written
  // straight to the DOM, no easing), and the pane nearest the snap edge becomes the active one.
  // The first pass runs before paint, so a row that fits never flashes its dots.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const items = getPanes();
      if (!items.length) return;
      const snapOffset = getSnapOffset(scroller);
      const stride = items.length > 1 ? items[1].offsetLeft - items[0].offsetLeft : 0;
      const target = scroller.scrollLeft + snapOffset;
      let nearest = 0;
      items.forEach((pane, index) => {
        if (Math.abs(pane.offsetLeft - target) < Math.abs(items[nearest].offsetLeft - target)) {
          nearest = index;
        }
      });
      setActiveIndex(nearest);
      if (stride > 0) {
        const style = getComputedStyle(scroller);
        const inner =
          scroller.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const gap = stride - items[0].offsetWidth;
        setVisibleCount(Math.max(1, Math.floor((inner + gap + 1) / stride)));
        if (indicatorRef.current) {
          indicatorRef.current.style.transform = `translateX(${(scroller.scrollLeft / stride) * DOT_STEP}px)`;
        }
      } else {
        setVisibleCount(1);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const resize = new ResizeObserver(onScroll);
    resize.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [paneCount, isOverflowing]);

  const overviewRef = useRef<HTMLDivElement>(null);
  const overviewToggleRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the overview closes: the picked pane, or back to the toggle. */
  const focusAfterClose = useRef<HTMLElement | null>(null);
  const openOverview = () => setIsOverviewOpen(true);
  const closeOverview = useCallback((focusTarget: HTMLElement | null = null) => {
    focusAfterClose.current = focusTarget ?? overviewToggleRef.current;
    setIsOverviewOpen(false);
    setIsOverviewClosing(true);
  }, []);
  useBackDismiss(closeOverview, isOverviewOpen, true);
  // The overview only exists while the row overflows.
  useEffect(() => {
    if (!isOverflowing) setIsOverviewOpen(false);
  }, [isOverflowing]);
  // Focus follows the view: into the grid (on the pane in view) when it opens, and to the picked
  // pane or the toggle when it closes. Scrolling is never moved by focus.
  useEffect(() => {
    if (isOverviewOpen) {
      const card =
        overviewRef.current?.querySelector<HTMLElement>('button[aria-current="true"]') ??
        overviewRef.current?.querySelector<HTMLElement>('button');
      card?.focus({ preventScroll: true });
      return;
    }
    focusAfterClose.current?.focus({ preventScroll: true });
    focusAfterClose.current = null;
  }, [isOverviewOpen]);
  useEffect(() => {
    if (!isOverviewClosing) return undefined;
    const timer = window.setTimeout(() => setIsOverviewClosing(false), OVERVIEW_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [isOverviewClosing]);
  /** Jumps the hidden row to a pane first, so its frame flies back to where the pane now is. */
  const openFromOverview = (index: number) => {
    const scroller = scrollerRef.current;
    const pane = getPanes()[index];
    if (scroller && pane) scroller.scrollLeft = pane.offsetLeft - getSnapOffset(scroller);
    // The pane's model control (its card, or the answer's header) rather than its remove button.
    closeOverview(
      pane?.querySelector<HTMLElement>('button[aria-label*="Change model"]') ??
        pane?.querySelector<HTMLElement>('button') ??
        null
    );
  };

  const isLast = activeIndex >= paneCount - 1;
  const edgeAction = isLast ? (canAdd ? 'add' : null) : 'next';
  const overviewState = useMemo(
    () => ({ isOpen: isOverviewOpen, isClosing: isOverviewClosing }),
    [isOverviewClosing, isOverviewOpen]
  );
  const frameTransition = shouldReduceMotion ? { duration: 0 } : PANE_MORPH_SPRING;

  return (
    <PaneOverviewContext.Provider value={overviewState}>
      {/* Short phones scroll the answers section rather than squeeze the panes. */}
      <div className="relative flex min-h-[24rem] min-w-0 flex-1 flex-col sm:min-h-0">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <motion.div
            ref={scrollerRef}
            layoutScroll
            inert={isOverviewOpen}
            className="relative flex min-h-0 min-w-0 flex-1 snap-x snap-mandatory scroll-px-3 gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 py-3 [scrollbar-width:none] sm:scroll-px-5 sm:px-5 lg:scroll-px-8 lg:gap-4 lg:px-8 lg:py-5 [&::-webkit-scrollbar]:hidden">
            <AnimatePresence initial={false} mode="popLayout" custom={removedKey}>
              {children}
            </AnimatePresence>
            {paneCount < maxPanes && (
              <motion.button
                type="button"
                layout="position"
                layoutDependency={paneCount}
                transition={{ layout: shouldReduceMotion ? { duration: 0 } : PANE_LAYOUT_SPRING }}
                disabled={!canAdd}
                title={addHint}
                aria-label={addHint ? `Add a model. ${addHint}` : 'Add a model'}
                onClick={onAdd}
                className="group hidden w-14 shrink-0 snap-end flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-xs font-medium text-muted-foreground transition-colors duration-150 hover:border-primary/60 hover:bg-accent hover:text-accent-foreground disabled:opacity-50 disabled:hover:border-border disabled:hover:bg-transparent disabled:hover:text-muted-foreground sm:flex">
                <span className="flex size-9 items-center justify-center rounded-xl border bg-card text-foreground transition-[scale] duration-150 ease-[var(--ease-out)] group-active:scale-[0.92] motion-reduce:transition-none">
                  <PlusIcon className="size-4" />
                </span>
                Add
                <span className="font-mono text-[0.6875rem] tabular-nums">
                  {paneCount}/{maxPanes}
                </span>
              </motion.button>
            )}
            {/* Lets the last pane reach its snap position on phones. */}
            <div aria-hidden="true" className="w-0 shrink-0 sm:hidden" />
          </motion.div>

          <AnimatePresence initial={false}>
            {edgeAction && !isOverviewOpen && (
              <motion.button
                key="edge"
                type="button"
                title={edgeAction === 'add' ? addHint : undefined}
                aria-label={
                  edgeAction === 'add'
                    ? addHint
                      ? `Add a model. ${addHint}`
                      : 'Add a model'
                    : 'Show the next pane'
                }
                onClick={() =>
                  edgeAction === 'add' ? onAdd() : void scrollToIndex(activeIndex + 1)
                }
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                whileTap={shouldReduceMotion ? undefined : { scale: 0.92 }}
                transition={{ duration: 0.18, ease: EASE_OUT }}
                className="absolute top-1/2 right-1.5 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full border border-border/70 bg-background/75 text-foreground shadow-lg backdrop-blur-md sm:hidden">
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span
                    key={edgeAction}
                    className="flex items-center justify-center"
                    initial={
                      shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7, rotate: -45 }
                    }
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={
                      shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7, rotate: 45 }
                    }
                    transition={{ duration: 0.18, ease: EASE_OUT }}>
                    {edgeAction === 'add' ? (
                      <PlusIcon className="size-5" />
                    ) : (
                      <ChevronRightIcon className="size-5" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {isOverviewOpen && (
              <motion.div
                key="overview"
                ref={overviewRef}
                role="dialog"
                aria-label="All panes"
                className="absolute inset-0 z-20 overflow-hidden"
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  // Prevented too, or the back button's watcher would take the same key.
                  event.preventDefault();
                  event.stopPropagation();
                  closeOverview();
                }}
                exit={{ opacity: 1, transition: { duration: 0.3 } }}>
                <motion.div
                  aria-hidden="true"
                  className="absolute inset-0 bg-background"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.15, ease: EASE_OUT } }}
                  exit={{ opacity: 0, transition: { duration: 0 } }}
                />
                <motion.ul
                  layoutScroll
                  className="absolute inset-0 grid auto-rows-[11rem] grid-cols-2 content-start gap-3 overflow-x-hidden overflow-y-auto p-3 [scrollbar-width:none] sm:grid-cols-3 sm:p-5 lg:grid-cols-4 lg:px-8">
                  {panes.map((pane, index) => (
                    <li key={pane.key} className="relative min-w-0">
                      <motion.div
                        aria-hidden="true"
                        layoutId={paneFrameLayoutId(pane.key)}
                        layoutCrossfade={false}
                        transition={frameTransition}
                        style={{ borderRadius: 16 }}
                        className={cn(
                          'absolute inset-0 rounded-2xl border bg-card shadow-sm',
                          index === activeIndex && 'border-primary/60',
                          pane.hasProblem && 'border-destructive/60'
                        )}
                      />
                      <motion.button
                        type="button"
                        aria-label={`Pane ${index + 1}: ${pane.label}. ${pane.status}`}
                        aria-describedby={`missing-${pane.key}`}
                        aria-current={index === activeIndex}
                        onClick={() => openFromOverview(index)}
                        initial={{ opacity: 0 }}
                        animate={{
                          opacity: 1,
                          transition: {
                            duration: 0.15,
                            ease: EASE_OUT,
                            delay: 0.1 + Math.min(index, 6) * 0.03,
                          },
                        }}
                        exit={{ opacity: 0, transition: { duration: 0.1 } }}
                        className="relative flex size-full min-w-0 flex-col gap-1.5 overflow-hidden rounded-2xl p-3 text-left transition-[scale] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:active:scale-100">
                        <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                          {pane.label}
                        </span>
                        {pane.outcome ? (
                          <OutcomeMark
                            outcome={pane.outcome}
                            className="text-[0.6875rem]"
                            iconClassName="size-3"
                          />
                        ) : (
                          <span className="text-[0.6875rem] text-muted-foreground">
                            {pane.status}
                          </span>
                        )}
                        {pane.image?.url || pane.image?.fileId ? (
                          <ComparePicture
                            image={pane.image}
                            alt=""
                            missingId={`missing-${pane.key}`}
                            className="min-h-0 flex-1 rounded-lg bg-muted object-cover"
                          />
                        ) : (
                          pane.excerpt && (
                            <span className="line-clamp-4 text-xs leading-relaxed text-muted-foreground">
                              {pane.excerpt}
                            </span>
                          )
                        )}
                        {pane.isWinner && (
                          <span className="mt-auto inline-flex items-center gap-1 self-start rounded-full bg-accent px-2 py-0.5 text-[0.6875rem] font-medium text-accent-foreground">
                            <TrophyIcon className="size-3" aria-hidden="true" />
                            Your pick
                          </span>
                        )}
                      </motion.button>
                    </li>
                  ))}
                </motion.ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {isOverflowing && (
          <div className="relative flex h-9 shrink-0 items-center justify-center px-14">
            <div role="group" aria-label="Panes" className="relative flex">
              {panes.map((pane, index) => (
                <button
                  key={pane.key}
                  type="button"
                  aria-label={`Pane ${index + 1}: ${pane.label}${pane.hasProblem ? ', needs a fix' : ''}`}
                  aria-current={index === activeIndex}
                  onClick={() =>
                    isOverviewOpen ? openFromOverview(index) : void scrollToIndex(index)
                  }
                  className="flex h-8 w-6 items-center justify-center">
                  <span
                    className={cn(
                      'size-1.5 rounded-full transition-colors duration-150',
                      pane.hasProblem ? 'bg-destructive' : 'bg-muted-foreground/35'
                    )}
                  />
                </button>
              ))}
              <span
                ref={indicatorRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-foreground will-change-transform"
                style={{
                  left: (DOT_STEP - DOT_SIZE) / 2,
                  width: Math.min(visibleCount, paneCount) * DOT_STEP - (DOT_STEP - DOT_SIZE),
                }}
              />
            </div>
            <Button
              ref={overviewToggleRef}
              type="button"
              variant="ghost"
              size="icon"
              aria-pressed={isOverviewOpen}
              aria-label={isOverviewOpen ? 'Back to the panes' : 'Show every pane'}
              title={isOverviewOpen ? 'Back to the panes' : 'Show every pane'}
              onClick={() => (isOverviewOpen ? closeOverview() : openOverview())}
              className={cn(
                'absolute right-2 size-9 rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-inset focus-visible:ring-offset-0 sm:right-4 lg:right-7',
                isOverviewOpen &&
                  'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground'
              )}>
              <LayoutGridIcon className="size-4" />
            </Button>
          </div>
        )}
      </div>
    </PaneOverviewContext.Provider>
  );
};

export default CompareTrack;
