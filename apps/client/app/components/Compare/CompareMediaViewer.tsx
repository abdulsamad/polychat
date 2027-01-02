import {
  startTransition,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  FilmIcon,
  ImageOffIcon,
  Maximize2Icon,
  RectangleHorizontalIcon,
  XIcon,
} from 'lucide-react';

import { cn } from '@/utils';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { useIsMobile } from '@/hooks/use-mobile';
import type { CompareColumnState } from '@/hooks/useCompareRun';
import { getRankableColumns, getRankingBlocker } from '@/utils/compare-metrics';
import {
  findReadingPlace,
  getActiveSlide,
  getPlaceOffset,
  getRowStep,
  noteSlide,
  openViews,
  ownsSideArrows,
  type ReadingPlace,
} from '@/utils/compare-viewer';
import {
  AnswerStatus,
  AnswerStopButton,
  describeVariant,
  type CompareAnswerProps,
} from '@/components/Compare/CompareAnswer';
import ComparePicture from '@/components/Compare/ComparePicture';
import CompareRunVerdicts from '@/components/Compare/CompareRunVerdicts';
import CompareTextSlide from '@/components/Compare/CompareTextSlide';
import CompareVoteButton from '@/components/Compare/CompareVoteButton';
import ExpandablePrompt from '@/components/Compare/ExpandablePrompt';
import ViewerIdentity from '@/components/Compare/ViewerIdentity';
import ImageEditorDialog from '@/components/Message/ImageEditorDialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import {
  DialogClose,
  DialogDescription,
  DialogPortal,
  DialogTitle,
  Dialog,
} from '@/components/ui/dialog';
import { useBackDismissRef } from '@/hooks/useBackDismiss';

export interface CompareViewerHandle {
  /**
   * Shows a notice inside the view, with a column id in that answer's notes. False when it has no
   * place for one.
   */
  say: (notice: string, columnId?: string) => boolean;
}

interface CompareMediaViewerProps {
  ref?: Ref<CompareViewerHandle>;
  columns: CompareColumnState[];
  /** The text answers to show, one per column. Left out for pictures and videos. */
  answers?: CompareAnswerProps[];
  /** Shown over text answers. */
  prompt: string;
  initialColumnId: string;
  /** Letters per column in a blind run. */
  blindLetters?: readonly string[];
  isIdentityHidden: boolean;
  /** A tie or none, for its pressed state. */
  winner?: string | null;
  winnerColumnId?: string;
  canJudge: boolean;
  isRunning: boolean;
  /** Blob URLs owned by each column's inline player, so nothing downloads twice. */
  videoPlaybackUrls: Record<string, string>;
  onVote: (winner: CompareColumnState['model'] | 'tie' | 'none', columnId?: string) => void;
  onClose: () => void;
}

const statusNote = ({ status, video }: CompareColumnState, playbackUrl?: string) => {
  if (status === 'waiting' || status === 'streaming' || video?.status === 'generating') {
    return { isLoading: true, text: 'Generating' };
  }
  if (video?.status === 'expired') return { text: 'This video is no longer available.' };
  if (video?.status === 'failed') return { text: 'This video could not be finished.' };
  if (video && !playbackUrl) return { isLoading: true, text: 'Loading video' };
  return { text: 'This model did not return a result.' };
};

const GRID_PADDING_PX = 16;

/** What is read in an answer, from top to bottom. */
const getBlocks = (scroller: Element) =>
  Array.from(
    scroller.querySelectorAll(':scope > div > :not(.message), :scope > div > .message > *')
  );

/**
 * Full screen review of a run. Focus and side by side are the same slides under different CSS, so
 * switching never remounts an answer or restarts a video.
 */
const CompareMediaViewer = ({
  ref,
  columns,
  answers,
  prompt,
  initialColumnId,
  blindLetters,
  isIdentityHidden,
  winner,
  winnerColumnId,
  canJudge,
  isRunning,
  videoPlaybackUrls,
  onVote,
  onClose,
}: CompareMediaViewerProps) => {
  const isText = answers !== undefined;
  const isMobile = useIsMobile();
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<'focus' | 'grid'>('focus');
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(
      0,
      columns.findIndex(({ id }) => id === initialColumnId)
    )
  );
  const [editingColumnId, setEditingColumnId] = useState<string>();
  /** Why the last press was refused, for the result it was about. */
  const [refusal, setRefusal] = useState<{ reason: string; index?: number; columnId?: string }>();
  const [retryProblems, setRetryProblems] = useState<Record<string, string>>({});
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const contentRef = useRef<HTMLDivElement>(null);
  const backDismissRef = useBackDismissRef(contentRef);
  const wasEditingRef = useRef(false);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const isGrid = layout === 'grid' && !isMobile;
  const [views, setViews] = useState(() => openViews(initialColumnId));
  const placesRef = useRef(new Map<Element, ReadingPlace>());
  /** The slides mostly on screen, by index. */
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set([activeIndex]));
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** Where a scroll of our own is going, past the slides between. */
  const targetRef = useRef<number>(undefined);

  const getLabel = (index: number) => {
    const letter = blindLetters?.[index];
    return isIdentityHidden ? `Model ${letter}` : (columns[index]?.modelLabel ?? '');
  };
  const rankable = getRankableColumns({ columns });
  const refuse = (reason: string) =>
    setRefusal({ reason, index: isText ? undefined : activeIndex });
  const refuseAnswer = useCallback(
    (columnId: string, reason: string) => setRefusal({ reason, columnId }),
    []
  );
  useImperativeHandle(
    ref,
    () => ({
      say: (notice, columnId) => {
        if (!isText) return false;
        if (columnId) setRetryProblems((current) => ({ ...current, [columnId]: notice }));
        const index = columns.findIndex(({ id }) => id === columnId);
        if (!shownRef.current.has(index)) setRefusal({ reason: notice });
        return true;
      },
    }),
    [isText, columns]
  );
  const retriedAgain = columns.find(
    ({ id, status }) => retryProblems[id] && (status === 'waiting' || status === 'streaming')
  );
  if (retriedAgain) {
    const { [retriedAgain.id]: _solved, ...rest } = retryProblems;
    setRetryProblems(rest);
  }
  const castVote: typeof onVote = (...choice) => {
    setRefusal(undefined);
    onVote(...choice);
  };
  const isColumnWinner = (column: CompareColumnState) => winnerColumnId === column.id;

  const slideAt = useCallback(
    (index: number) => scroller?.querySelector<HTMLElement>(`[data-slide="${index}"]`),
    [scroller]
  );

  const getSlideLeft = useCallback(
    (index: number) => {
      const slide = slideAt(index);
      // Side by side, the answers keep the gap they have at the start of the row.
      return slide ? Math.max(0, slide.offsetLeft - (isGrid ? GRID_PADDING_PX : 0)) : undefined;
    },
    [slideAt, isGrid]
  );

  // Starts on the tapped result, and returns to the active one when leaving side by side.
  useLayoutEffect(() => {
    if (!scroller) return;
    for (const [answer, place] of placesRef.current) {
      const boxes = getBlocks(answer).map((block) => block.getBoundingClientRect());
      answer.scrollTop += getPlaceOffset(boxes, answer.getBoundingClientRect().top, place);
    }
    placesRef.current.clear();
    if (isGrid && !isText) return;
    scroller.scrollTo({ left: getSlideLeft(activeIndexRef.current) ?? 0 });
  }, [scroller, isGrid, isText, getSlideLeft]);

  // Only the answers on screen follow their stream, and the ones beside them are drawn ahead.
  useEffect(() => {
    if (!scroller || !isText) return;
    const note = (key: 'isNear' | 'isVisible') => (entries: IntersectionObserverEntry[]) => {
      const update = () =>
        setViews((current) =>
          entries.reduce(
            (next, { target, isIntersecting }) =>
              noteSlide(next, (target as HTMLElement).dataset.column!, { [key]: isIntersecting }),
            current
          )
        );
      if (key === 'isNear') startTransition(update);
      else update();
    };
    // Slides touch, and touching counts as being in view.
    const visible = new IntersectionObserver(note('isVisible'), {
      root: scroller,
      rootMargin: '0px -1px',
    });
    const near = new IntersectionObserver(note('isNear'), {
      root: scroller,
      rootMargin: '0px 50%',
    });
    scroller.querySelectorAll('[data-slide]').forEach((slide) => {
      visible.observe(slide);
      near.observe(slide);
    });
    return () => {
      visible.disconnect();
      near.disconnect();
    };
  }, [scroller, isText, columns.length]);

  useEffect(() => {
    if (!scroller || (isGrid && !isText)) return;
    let current: ReadonlySet<number> = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        const next = new Set(current);
        for (const { target, isIntersecting } of entries) {
          const index = Number((target as HTMLElement).dataset.slide);
          if (isIntersecting) next.add(index);
          else next.delete(index);
        }
        current = next;
        setShown(next);
        const target = targetRef.current;
        if (target !== undefined && next.has(target)) targetRef.current = undefined;
        setActiveIndex((active) => getActiveSlide(active, next, target));
      },
      { root: scroller, threshold: 0.6 }
    );
    scroller.querySelectorAll('[data-slide]').forEach((slide) => observer.observe(slide));
    return () => observer.disconnect();
  }, [scroller, isGrid, isText, columns.length]);

  // A result swiped out of view must not keep playing unseen.
  useEffect(() => {
    if (!scroller || isGrid) return;
    scroller
      .querySelectorAll<HTMLVideoElement>(`[data-slide]:not([data-slide="${activeIndex}"]) video`)
      .forEach((video) => video.pause());
  }, [scroller, isGrid, activeIndex]);

  // Arrow keys need focus back inside the viewer. The editor returns focus to its Open button
  // itself, but when the image failed that button is gone, and this is where focus lands.
  useEffect(() => {
    if (!editingColumnId && wasEditingRef.current) contentRef.current?.focus();
    wasEditingRef.current = Boolean(editingColumnId);
  }, [editingColumnId]);

  const goTo = (index: number) => {
    const left = getSlideLeft(index);
    if (left === undefined || !scroller) return;
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ left, behavior: isReduced ? 'auto' : 'smooth' });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((isGrid && !isText) || editingColumnId || event.defaultPrevented) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    // With a modifier they select text or go back a page.
    if (isText && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
    const target = event.target as HTMLElement;
    if (
      ownsSideArrows<HTMLElement>(
        target,
        event.currentTarget,
        (element) => getComputedStyle(element).overflowX
      )
    ) {
      return;
    }
    event.preventDefault();
    show(activeIndex + (event.key === 'ArrowLeft' ? -1 : 1));
  };

  const focusSlide = (index: number) =>
    slideAt(index)
      ?.querySelector<HTMLElement>('[data-answer-scroller]')
      ?.focus({ preventScroll: true });

  const show = (index: number) => {
    goTo(index);
    if (!isText || !columns[index]) return;
    targetRef.current = shown.has(index) ? undefined : index;
    setActiveIndex(index);
    // So the keys that scroll, and the buttons after it, are those of the answer now shown.
    focusSlide(index);
  };

  const changeLayout = (next: typeof layout) => {
    if (next === layout) return;
    scroller?.querySelectorAll('[data-answer-scroller]').forEach((answer) => {
      if (!answer.scrollTop) return;
      const boxes = getBlocks(answer).map((block) => block.getBoundingClientRect());
      const place = findReadingPlace(boxes, answer.getBoundingClientRect().top);
      if (place) placesRef.current.set(answer, place);
    });
    targetRef.current = undefined;
    setLayout(next);
  };

  const handleEscape = (event: globalThis.KeyboardEvent) => {
    if (!document.activeElement?.closest(`[${OWN_ESCAPE_ATTRIBUTE}]`)) return;
    event.preventDefault();
    // The back button's Escape goes to the page, so an open chart tip only sees the focus leave.
    if (event.target === document) focusSlide(activeIndex);
  };

  /** To the answer last read, whose pane can be off screen. */
  const returnFocus = () => {
    const id = columns[activeIndex]?.id;
    const button =
      isText && id
        ? document.querySelector<HTMLElement>(`[data-expand="${CSS.escape(id)}"]`)
        : undefined;
    button
      ?.closest('[data-pane]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    (button ?? opener)?.focus({ preventScroll: Boolean(button) });
  };

  const pauseOtherVideos = (playing: HTMLVideoElement) => {
    scroller?.querySelectorAll('video').forEach((video) => {
      if (video !== playing) video.pause();
    });
  };

  const voteButton = (column: CompareColumnState, index: number) => (
    <CompareVoteButton
      label={getLabel(index)}
      isWinner={isColumnWinner(column)}
      disabled={!canJudge || !rankable.includes(column)}
      blocker={canJudge ? getRankingBlocker(column) : undefined}
      onBlocked={refuse}
      onVote={() => castVote(column.model, column.id)}
    />
  );

  const identity = (column: CompareColumnState, index: number) => (
    <ViewerIdentity
      column={column}
      label={getLabel(index)}
      isBlind={Boolean(blindLetters)}
      isHidden={isIdentityHidden}
      isUnvotable={!isRunning && !rankable.length}
      isWinner={isColumnWinner(column)}
      variant={isText ? describeVariant(column) : undefined}
    />
  );

  const rowStep = (step: -1 | 1) => {
    const index = getRowStep(shown, step, columns.length);
    const Icon = step < 0 ? ChevronLeftIcon : ChevronRightIcon;
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 rounded-full text-muted-foreground hover:text-foreground"
        aria-label={step < 0 ? 'Previous result' : 'Next result'}
        disabled={index === undefined}
        onClick={() => index !== undefined && show(index)}>
        <Icon />
      </Button>
    );
  };

  const active = columns[activeIndex] ?? columns[0];
  const editingColumn = columns.find(({ id }) => id === editingColumnId);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPortal>
        <DialogPrimitive.Content
          ref={backDismissRef}
          onKeyDown={handleKeyDown}
          onEscapeKeyDown={handleEscape}
          onClickCapture={isText ? () => setRefusal(undefined) : undefined}
          // Focus starts on the viewer itself, so arrow keys work without a stray focus ring.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const view = event.currentTarget as HTMLElement;
            const answer = `[data-slide="${activeIndex}"] [data-answer-scroller]`;
            (view.querySelector<HTMLElement>(answer) ?? view).focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
          className="fixed inset-0 z-50 flex h-dvh min-h-0 w-full min-w-0 flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] duration-150 ease-[var(--ease-out)] outline-none animate-in fade-in-0">
          <DialogTitle className="sr-only">Compare results full screen</DialogTitle>
          <DialogDescription className="sr-only">
            Review each result and vote for the best one.
          </DialogDescription>

          <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border/70 px-3 py-1.5 lg:px-5">
            <div className="min-w-0 flex-1" aria-live="polite">
              {!isGrid && active && identity(active, activeIndex)}
              {isGrid && (
                <p className="text-sm font-semibold tracking-tight text-foreground">
                  {columns.length} results
                </p>
              )}
            </div>
            {isText && !isGrid && active && (
              <>
                <AnswerStatus column={active} isIdentityHidden={isIdentityHidden} isMedia={false} />
                <AnswerStopButton
                  column={active}
                  label={getLabel(activeIndex)}
                  onStop={(columnId) => {
                    focusSlide(activeIndex);
                    answers[activeIndex]?.onStop(columnId);
                  }}
                />
              </>
            )}
            {!isGrid && (
              <p
                className={cn(
                  'shrink-0 text-xs text-muted-foreground tabular-nums',
                  // On a phone its room goes to the name beside Stop. The dots tell the same.
                  isText &&
                    (active?.status === 'waiting' || active?.status === 'streaming') &&
                    'max-sm:sr-only'
                )}>
                {activeIndex + 1} of {columns.length}
              </p>
            )}
            <div
              role="group"
              aria-label="Layout"
              className="hidden shrink-0 items-center gap-0.5 rounded-full bg-muted p-0.5 md:flex">
              {(
                [
                  ['focus', 'One at a time', RectangleHorizontalIcon],
                  ['grid', 'Side by side', Columns2Icon],
                ] as const
              ).map(([value, label, Icon]) => (
                <Button
                  key={value}
                  type="button"
                  size="icon"
                  variant="ghost"
                  title={label}
                  aria-label={label}
                  aria-pressed={layout === value}
                  className={cn(
                    'size-8 rounded-full text-muted-foreground hover:bg-background/60 hover:text-foreground',
                    layout === value &&
                      'bg-background text-foreground shadow-sm hover:bg-background dark:bg-accent dark:text-accent-foreground dark:hover:bg-accent'
                  )}
                  onClick={() => changeLayout(value)}>
                  <Icon />
                </Button>
              ))}
            </div>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 rounded-full"
                aria-label="Close full screen view">
                <XIcon />
              </Button>
            </DialogClose>
          </header>

          {isText && (
            <div className="shrink-0 border-b border-border/70 px-3 py-2 lg:px-5">
              <ExpandablePrompt prompt={prompt} />
            </div>
          )}

          <div className="relative flex min-h-0 min-w-0 flex-1">
            <div
              ref={setScroller}
              data-slides
              // A hand on the row ends a scroll of our own.
              onPointerDownCapture={() => (targetRef.current = undefined)}
              onWheelCapture={() => (targetRef.current = undefined)}
              className={cn(
                'relative min-h-0 min-w-0 flex-1',
                isGrid && isText
                  ? cn(
                      'flex gap-4 overflow-x-auto overscroll-x-contain p-4',
                      // With more than two, the edge of the third shows that there is more.
                      columns.length > 2 ? '[--answer-inset:2.5rem]' : '[--answer-inset:0.5rem]'
                    )
                  : isGrid
                    ? cn(
                        'grid gap-3 overflow-y-auto p-3 lg:gap-4 lg:p-4',
                        columns.length === 3
                          ? 'grid-cols-3'
                          : columns.length > 4
                            ? 'grid-cols-3 lg:grid-cols-4'
                            : 'grid-cols-2'
                      )
                    : 'flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]'
              )}>
              {answers?.map((answer, index) => {
                const { id } = answer.column;
                return (
                  <CompareTextSlide
                    key={id}
                    {...answer}
                    index={index}
                    isGrid={isGrid}
                    isOpened={views.opened.has(id)}
                    isVisible={views.visible.has(id)}
                    refusal={refusal?.columnId === id ? refusal.reason : undefined}
                    retryProblem={retryProblems[id]}
                    onBlocked={refuseAnswer}
                    // One at a time, focus can come back to an answer that was swiped away.
                    onActive={isGrid ? setActiveIndex : undefined}
                  />
                );
              })}
              {(isText ? [] : columns).map((column, index) => {
                const { id, image, video } = column;
                const playbackUrl = videoPlaybackUrls[id];
                const note = statusNote(column, playbackUrl);
                const label = getLabel(index);
                return (
                  <section
                    key={id}
                    data-slide={index}
                    aria-label={label}
                    className={cn(
                      'relative flex min-h-0 min-w-0 flex-col gap-2',
                      !isGrid && 'w-full shrink-0 snap-start snap-always p-2'
                    )}>
                    {isGrid && (
                      <div className="flex min-w-0 shrink-0 items-center gap-2">
                        <div className="min-w-0 flex-1">{identity(column, index)}</div>
                        {voteButton(column, index)}
                      </div>
                    )}
                    <div
                      className={cn(
                        'relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-muted/50',
                        isGrid && isColumnWinner(column) && 'ring-2 ring-primary/70'
                      )}>
                      {(image?.url || image?.fileId) && !failedImages[id] ? (
                        <>
                          <ComparePicture
                            image={image}
                            alt={`Generated image from ${label}`}
                            className="block size-full object-contain"
                            onError={() =>
                              setFailedImages((current) => ({ ...current, [id]: true }))
                            }
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="absolute top-2 right-2 size-9 bg-background/85 shadow-sm backdrop-blur-sm"
                            title="Open image"
                            aria-label={`Open image from ${label}`}
                            onClick={() => setEditingColumnId(id)}>
                            <Maximize2Icon />
                          </Button>
                        </>
                      ) : video && playbackUrl && video.status !== 'expired' ? (
                        <video
                          className="block size-full object-contain"
                          src={playbackUrl}
                          controls
                          playsInline
                          preload="metadata"
                          aria-label={`Generated video from ${label}`}
                          onPlay={(event) => pauseOtherVideos(event.currentTarget)}
                        />
                      ) : (
                        <p
                          role="status"
                          className="flex flex-col items-center gap-2 px-4 text-center text-sm text-muted-foreground">
                          {image ? (
                            <ImageOffIcon className="size-7" aria-hidden="true" />
                          ) : note.isLoading ? (
                            <Spinner className="size-7 text-primary" aria-hidden="true" />
                          ) : (
                            <FilmIcon className="size-7" aria-hidden="true" />
                          )}
                          {image ? 'This image is no longer available.' : note.text}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
            {!isGrid &&
              (
                [
                  [-1, 'Previous result', ChevronLeftIcon, 'left-4'],
                  [1, 'Next result', ChevronRightIcon, 'right-4'],
                ] as const
              ).map(([step, label, Icon, position]) => (
                <Button
                  key={step}
                  type="button"
                  variant="outline"
                  size="icon"
                  className={cn(
                    'absolute top-1/2 hidden size-11 -translate-y-1/2 rounded-full bg-background/85 shadow-sm backdrop-blur-sm md:flex',
                    position
                  )}
                  aria-label={label}
                  disabled={activeIndex + step < 0 || activeIndex + step >= columns.length}
                  onClick={() => show(activeIndex + step)}>
                  <Icon />
                </Button>
              ))}
          </div>

          <footer className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2 lg:px-5">
            {/* A toast would be under this dialog. */}
            <p role="status" className="w-full text-right text-xs text-foreground">
              {refusal &&
                !refusal.columnId &&
                (refusal.index ?? activeIndex) === activeIndex &&
                refusal.reason}
            </p>
            {(!isGrid || (isText && shown.size < columns.length)) && (
              <nav aria-label="Results" className="flex items-center">
                {isGrid && rowStep(-1)}
                {columns.map((column, index) => (
                  <button
                    key={column.id}
                    type="button"
                    className={cn(
                      'flex h-9 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      // Up to eight dots still fit beside the verdicts on a phone.
                      columns.length > 4 ? 'w-6' : 'w-9'
                    )}
                    aria-label={`Show ${getLabel(index)}`}
                    aria-current={index === activeIndex ? 'true' : undefined}
                    onClick={() => show(index)}>
                    <span
                      className={cn(
                        'size-2 rounded-full transition-colors duration-150 motion-reduce:transition-none',
                        (isGrid ? shown.has(index) : index === activeIndex)
                          ? 'bg-primary'
                          : 'bg-muted-foreground/40'
                      )}
                    />
                  </button>
                ))}
                {isGrid && rowStep(1)}
              </nav>
            )}
            <div className="ml-auto flex min-w-0 items-center gap-2">
              {!answers?.[0]?.isExample && (
                <CompareRunVerdicts
                  winner={winner}
                  canJudge={canJudge}
                  isRunning={isRunning}
                  columns={columns}
                  onBlocked={refuse}
                  onVote={(choice) => castVote(choice)}
                />
              )}
              {!isGrid && !isText && active && voteButton(active, activeIndex)}
            </div>
          </footer>

          {editingColumn?.image && (
            <ImageEditorDialog
              // The revised prompt could identify a blind model, so it waits for the vote.
              images={[
                {
                  id: editingColumn.id,
                  ...editingColumn.image,
                  alt: isIdentityHidden ? '' : editingColumn.image.alt,
                },
              ]}
              index={0}
              open
              onOpenChange={(open) => !open && setEditingColumnId(undefined)}
              onImageError={() => {
                setFailedImages((current) => ({ ...current, [editingColumn.id]: true }));
                setEditingColumnId(undefined);
              }}
            />
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
};

export default CompareMediaViewer;
