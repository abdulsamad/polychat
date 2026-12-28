import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DownloadIcon, ExternalLinkIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { downloadAttachment } from '@/utils/download-attachment';
import { opensPdfInTab } from '@/utils/open-pdf';
import { openPdfFile, type PdfView, type PdfViewProblem } from '@/utils/pdf-view';
import {
  findPage,
  getPageHeight,
  getPageTops,
  getReadPage,
  PAGE_GAP,
  toOffset,
  toPlace,
  type PageSize,
  type PdfPlace,
} from '@/utils/pdf-view/layout';
import FileProblem, { problems } from './FileProblem';
import { usePinch } from '@/hooks/usePinch';
import { showPdf } from './show-pdf';

const ZOOMS = [1, 1.5, 2, 3];
const MAX_ZOOM = ZOOMS[ZOOMS.length - 1];
const DOUBLE_TAP_ZOOM = 2;
/** Narrower than this, a zoomed page keeps the start of its lines in view, not their middle. */
const NARROW = 640;
const SIDE_GAP = 12;
/** Pages passed by while scrolling fast are never drawn. */
const DRAW_AFTER_MS = 80;

/** Where a PDF is being read. Kept outside the view, which starts anew when a phone is turned. */
export interface PdfReading {
  place: PdfPlace;
  zoom: number;
}

/** Changes with the browser's zoom, and on a screen with another sharpness. */
const useDensity = () => {
  const [density, setDensity] = useState(window.devicePixelRatio);
  useEffect(() => {
    const query = window.matchMedia(`(resolution: ${density}dppx)`);
    const update = () => setDensity(window.devicePixelRatio);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [density]);
  return density;
};

interface PdfPageProps {
  view: PdfView;
  /** From 1. */
  number: number;
  top: number;
  width: number;
  height: number;
  density: number;
  onSize: (number: number, size: PageSize) => void;
}

const PdfPage = ({ view, number, top, width, height, density, onSize }: PdfPageProps) => {
  const frame = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'drawing' | 'drawn' | 'failed'>('drawing');
  const [text, setText] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Apart from the page until it is done, so the last drawing stays while a sharper one is made.
    const canvas = document.createElement('canvas');
    canvas.className = 'block size-full';
    let isShown = false;
    const draw = async () => {
      await view.draw(number, canvas, {
        width,
        density,
        signal,
        onSize: (size) => onSize(number, size),
      });
      if (signal.aborted) return;
      release(frame.current);
      frame.current?.replaceChildren(canvas);
      isShown = true;
      setState('drawn');
    };
    const start = setTimeout(() => {
      draw().catch(() => {
        // A page that was drawn before is still there, only less sharp.
        if (!signal.aborted && !frame.current?.firstChild) setState('failed');
      });
    }, DRAW_AFTER_MS);
    return () => {
      clearTimeout(start);
      controller.abort();
      if (!isShown) canvas.width = 0;
    };
  }, [view, number, width, density, onSize]);

  // After the picture, which everyone else waits for.
  const isDrawn = state === 'drawn';
  useEffect(() => {
    if (!isDrawn) return;
    const controller = new AbortController();
    void view.readText(number, controller.signal).then((next) => {
      if (!controller.signal.aborted) setText(next);
    });
    return () => controller.abort();
  }, [view, number, isDrawn]);

  useEffect(() => {
    const shown = frame.current;
    return () => release(shown);
  }, []);

  return (
    <div
      role="group"
      aria-label={state === 'failed' ? `Page ${number}, can't be shown` : `Page ${number}`}
      className="absolute overflow-hidden bg-white text-neutral-600 shadow-sm ring-1 ring-black/10"
      style={{ top, left: SIDE_GAP, width, height }}>
      <div ref={frame} aria-hidden="true" className="size-full" />
      {text !== undefined && (
        <p className="sr-only">{text || 'This page has no text. It may be a scan or a picture.'}</p>
      )}
      {state !== 'drawn' && (
        <div className="absolute inset-0 flex items-center justify-center text-sm">
          {state === 'failed' ? (
            "This page can't be shown"
          ) : (
            <Spinner className="size-4 delay-300 duration-150 fill-mode-backwards animate-in fade-in-0" />
          )}
        </div>
      )}
    </div>
  );
};

/** Safari keeps a canvas's memory for a while unless it is made empty. */
const release = (frame: HTMLElement | null) => {
  const canvas = frame?.querySelector('canvas');
  if (canvas) canvas.width = 0;
};

const Pages = ({
  view,
  reading,
  zoom,
  name,
  onPage,
  onZoom,
}: {
  view: PdfView;
  reading: PdfReading;
  zoom: number;
  name: string;
  onPage: (page: number) => void;
  onZoom: (zoom: number) => void;
}) => {
  const region = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [sizes, setSizes] = useState<ReadonlyMap<number, PageSize>>(new Map());
  const [range, setRange] = useState({ first: 0, last: -1 });
  const density = useDensity();

  const width = Math.max(1, Math.round((box.width - SIDE_GAP * 2) * zoom));
  const pages = useMemo(
    () => Array.from({ length: view.shownCount }, (_, at) => sizes.get(at + 1) ?? view.firstSize),
    [sizes, view]
  );
  const tops = useMemo(() => getPageTops(pages, width), [pages, width]);

  const follow = useCallback(() => {
    const element = region.current;
    if (!element || !box.width) return;
    const { scrollTop, clientHeight } = element;
    reading.place = toPlace(tops, scrollTop);
    onPage(getReadPage(tops, scrollTop, clientHeight) + 1);
    const first = findPage(tops, scrollTop - clientHeight / 2);
    const last = findPage(tops, scrollTop + clientHeight * 1.5);
    setRange((range) => (range.first === first && range.last === last ? range : { first, last }));
  }, [box.width, onPage, reading, tops]);

  // The dialog has the focus until there are pages to scroll.
  useEffect(() => {
    const element = region.current;
    if (element?.parentElement === document.activeElement) element?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // What a pinch or a double tap holds: a spot of a page, and where in the view it has to be.
  const held = useRef<{ place: PdfPlace; across: number; x: number; y: number }>(undefined);
  const pinchedFrom = useRef(zoom);
  // Whether the zoom that comes next is a gesture's, not a button's.
  const isGesture = useRef(false);
  const hold = (x: number, y: number) => {
    const element = region.current;
    if (!element) return;
    const across = (element.scrollLeft + x - SIDE_GAP) / width;
    held.current = { place: toPlace(tops, element.scrollTop + y), across, x, y };
  };
  const putHeld = (element: HTMLElement) => {
    if (!held.current) return false;
    const { place, across, x, y } = held.current;
    element.scrollTop = toOffset(tops, place) - y;
    element.scrollLeft = SIDE_GAP + across * width - x;
    return true;
  };
  usePinch(region, {
    onStart: ({ x, y }) => {
      pinchedFrom.current = zoom;
      hold(x, y);
    },
    onPinch: (ratio, { x, y }) => {
      if (!held.current) return;
      held.current = { ...held.current, x, y };
      const next = Math.min(MAX_ZOOM, Math.max(1, pinchedFrom.current * ratio));
      if (next !== zoom) {
        isGesture.current = true;
        onZoom(next);
      } else if (region.current) putHeld(region.current);
    },
    onDoubleTap: ({ x, y }) => {
      hold(x, y);
      isGesture.current = true;
      onZoom(zoom > 1 ? 1 : DOUBLE_TAP_ZOOM);
    },
  });

  // Pages above get their real size only once they are drawn, and nothing being read may move.
  const lastWidth = useRef(width);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element || !box.width) return;
    const before = lastWidth.current;
    lastWidth.current = width;
    const wasGesture = isGesture.current;
    isGesture.current = false;
    if (before !== width && wasGesture && putHeld(element)) {
      follow();
      return;
    }
    if (before !== width && before > 1) {
      const kept = box.width < NARROW ? 0 : element.clientWidth / 2;
      element.scrollLeft = ((element.scrollLeft + kept) * width) / before - kept;
    }
    const { place } = reading;
    const y = toOffset(tops, place) - (place.part === 0 ? PAGE_GAP : 0);
    if (Math.abs(element.scrollTop - y) > 1) element.scrollTop = y;
    follow();
    // Reading it back would move the place a little each time.
    reading.place = place;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tops` changes with the width.
  }, [tops, box, follow, reading]);

  const keepSize = useCallback(
    (number: number, size: PageSize) =>
      setSizes((sizes) => {
        const known = sizes.get(number) ?? view.firstSize;
        return known.width === size.width && known.height === size.height
          ? sizes
          : new Map(sizes).set(number, size);
      }),
    [view]
  );

  const shown = Array.from({ length: range.last - range.first + 1 }, (_, at) => range.first + at);
  return (
    <div
      ref={region}
      tabIndex={0}
      role="region"
      aria-label={`Pages of ${name}`}
      onScroll={follow}
      className="min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain rounded-b-2xl bg-muted/60 [overflow-anchor:none] [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
      <div className="relative" style={{ width: width + SIDE_GAP * 2, height: tops.at(-1) }}>
        {box.width > 0 &&
          shown.map((at) => (
            <PdfPage
              key={at}
              view={view}
              number={at + 1}
              top={tops[at]}
              width={width}
              height={getPageHeight(pages[at], width)}
              density={density}
              onSize={keepSize}
            />
          ))}
      </div>
    </div>
  );
};

interface PdfPreviewProps {
  attachment: ImageAttachment;
  name: string;
  /** Where to open it. It is kept up to date. */
  reading: PdfReading;
}

/** The pages of a PDF as they look. */
const PdfPreview = ({ attachment, name, reading }: PdfPreviewProps) => {
  const [result, setResult] = useState<PdfView | { problem: PdfViewProblem }>();
  const [attempt, setAttempt] = useState(0);
  const [current, setCurrent] = useState(reading.place.page + 1);
  const [zoom, setZoom] = useState(reading.zoom);
  useEffect(() => {
    reading.zoom = zoom;
  }, [reading, zoom]);

  useEffect(() => {
    const controller = new AbortController();
    let view: PdfView | undefined;
    void openPdfFile(attachment, controller.signal).then((next) => {
      if (controller.signal.aborted) {
        if ('close' in next) next.close();
        return;
      }
      if ('close' in next) {
        view = next;
        // A source can name a page that the file doesn't have.
        const page = Math.min(Math.max(0, reading.place.page), next.shownCount - 1);
        if (page !== reading.place.page) reading.place = { page, part: 0 };
      }
      setResult(next);
    });
    return () => {
      controller.abort();
      view?.close();
    };
  }, [attachment, attempt, reading]);

  const problem = result && 'problem' in result ? result.problem : undefined;
  const view = result && 'close' in result ? result : undefined;
  const isThere = problem !== 'missing' && problem !== 'not-loaded';
  const iconButton = 'size-8 pointer-coarse:size-11';
  return (
    <>
      <p role="status" className="sr-only">
        {problem ? problems[problem].title : view ? '' : 'Opening the file'}
      </p>
      {result && isThere && (
        <div className="flex shrink-0 items-center justify-end gap-1 border-b px-3 py-1.5">
          {view && (
            <>
              <p className="mr-auto pl-1 text-sm text-muted-foreground tabular-nums">
                Page {Math.min(current, view.shownCount)} of {view.pageCount.toLocaleString()}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconButton}
                aria-label="Zoom out"
                title="Zoom out"
                aria-disabled={zoom <= 1}
                onClick={() => setZoom((from) => ZOOMS.findLast((each) => each < from) ?? 1)}>
                <ZoomOutIcon aria-hidden="true" className={zoom <= 1 ? 'opacity-40' : ''} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconButton}
                aria-label="Zoom in"
                title="Zoom in"
                aria-disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((from) => ZOOMS.find((each) => each > from) ?? MAX_ZOOM)}>
                <ZoomInIcon aria-hidden="true" className={zoom >= MAX_ZOOM ? 'opacity-40' : ''} />
              </Button>
            </>
          )}
          {opensPdfInTab() && problem !== 'damaged' && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={iconButton}
              aria-label="Open in a new tab"
              title="Open in a new tab, to search, copy or print"
              onClick={() => void showPdf(attachment, current)}>
              <ExternalLinkIcon aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label="Download"
            title="Download"
            onClick={() => void downloadAttachment(attachment)}>
            <DownloadIcon aria-hidden="true" />
          </Button>
        </div>
      )}
      {!result && (
        <p
          aria-hidden="true"
          className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Opening the file
        </p>
      )}
      {problem && (
        <FileProblem
          {...problems[problem]}
          onRetry={
            problem === 'not-loaded'
              ? () => {
                  setResult(undefined);
                  setAttempt((count) => count + 1);
                }
              : undefined
          }
        />
      )}
      {view && (
        <>
          {view.shownCount < view.pageCount && (
            <p className="shrink-0 border-b px-4 py-2 text-sm text-muted-foreground">
              Only the first {view.shownCount.toLocaleString()} pages are shown here. Download the
              file to see the rest.
            </p>
          )}
          <Pages
            view={view}
            reading={reading}
            zoom={zoom}
            name={name}
            onPage={setCurrent}
            onZoom={setZoom}
          />
        </>
      )}
    </>
  );
};

export default PdfPreview;
