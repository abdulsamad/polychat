import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';

import { cn } from '@/utils';
import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { getHits, type HitShape } from '@/utils/python/chart-hits';
import { placeTip, type Box } from '@/utils/python/chart-marks';

/** How the charts Python makes answer to a mouse, a finger and the keyboard. */

/**
 * On while a chart is drawn for an exported file, which runs no script. The chart then holds every
 * mark's tip at once, each behind the area it answers to, and CSS shows one
 * (`components/ThreadExport/draw.tsx`).
 */
export const DrawsForFileContext = createContext(false);

/** A week by the hour still gets tips. More would make the file heavy. */
const MAX_FILE_TIPS = 168;

/** How the drawing itself is announced and reached. */
export const useDrawingProps = (name: string) => {
  const drawsForFile = useContext(DrawsForFileContext);
  return drawsForFile
    ? { role: 'img', 'aria-label': `${name}. Its numbers are in the table below.` }
    : {
        role: 'application',
        tabIndex: 0,
        'aria-label': `${name}. Use the arrow keys to read its values.`,
      };
};

export const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    setWidth(element.clientWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Through things in one row, whichever way they are laid out. */
export const stepThrough = (key: string, from: number, count: number) => {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return key in steps ? Math.max(0, Math.min(count - 1, from + steps[key])) : undefined;
};

/** Which of a chart's marks is pointed at. A tap elsewhere and Escape close it. */
export const usePointing = ({
  count,
  find,
  step,
}: {
  count: number;
  /** The mark at a place, from the chart's top left corner. */
  find: (x: number, y: number) => number | undefined;
  step: (key: string, from: number) => number | undefined;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const touch = useRef({ x: 0, y: 0 });
  const [pointed, setPointed] = useState<number>();
  // The chart can change while one of its marks is pointed at.
  const active = pointed !== undefined && pointed < count ? pointed : undefined;
  const isOpen = active !== undefined;

  useEffect(() => {
    if (!isOpen) return;
    const close = ({ target }: Event) => {
      if (!ref.current?.contains(target as Node)) setPointed(undefined);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [isOpen]);

  const point = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setPointed(find(clientX - box.left, clientY - box.top));
  };
  const handlers = {
    onPointerMove: (event: PointerEvent) => event.pointerType !== 'touch' && point(event),
    onPointerLeave: (event: PointerEvent) => event.pointerType !== 'touch' && setPointed(undefined),
    // Only a tap: a finger that scrolls past opens nothing.
    onClick: (event: MouseEvent) => point(event),
    onTouchStart: ({ touches }: TouchEvent) => {
      touch.current = { x: touches[0].clientX, y: touches[0].clientY };
    },
    onTouchMove: ({ touches }: TouchEvent) => {
      const finger = touches[0];
      const across = Math.abs(finger.clientX - touch.current.x);
      if (across > 8 && across > Math.abs(finger.clientY - touch.current.y)) point(finger);
    },
    onFocus: ({ target }: FocusEvent) => {
      if (target.matches(':focus-visible')) setPointed((shown) => shown ?? 0);
    },
    // Once focus has moved on: a dialog that sees the tip go before then takes focus back itself.
    onBlur: () =>
      setTimeout(() => {
        if (!ref.current?.contains(document.activeElement)) setPointed(undefined);
      }),
    // A dialog around the chart leaves Escape to an open tip.
    ...(isOpen && { [OWN_ESCAPE_ATTRIBUTE]: '' }),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        setPointed(undefined);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const next = step(event.key, active ?? -1);
      if (next === undefined) return;
      event.preventDefault();
      setPointed(next);
    },
  };
  return { ref, active, handlers };
};

export interface TipEntry {
  label: string;
  value: string;
  color?: string;
}

const MAX_TIP_WIDTH = 288;

const getShare = (place: number, room: number) =>
  `${room > 0 ? Math.round(Math.max(0, place / room) * 1000) / 10 : 0}%`;

export const TipCard = ({
  title,
  entries,
  about,
  bounds,
  isBeside = false,
}: {
  title: string;
  entries: TipEntry[];
  /** What it tells about, and the chart it stays within. */
  about: Box;
  bounds: Box;
  isBeside?: boolean;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const drawsForFile = useContext(DrawsForFileContext);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const { left, top } = placeTip(about, size, bounds, isBeside);
    if (drawsForFile) {
      // As shares of the room left, so it stays inside a chart that is shown smaller.
      const across = getShare(left - bounds.x, bounds.width - size.width);
      const down = getShare(top - bounds.y, bounds.height - size.height);
      card.style.left = across;
      card.style.top = down;
      card.style.translate = `-${across} -${down}`;
      return;
    }
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  });
  return (
    <div
      ref={ref}
      {...(!drawsForFile && { role: 'status', 'aria-live': 'assertive' })}
      style={{ maxWidth: Math.min(MAX_TIP_WIDTH, bounds.width) }}
      className="pointer-events-none absolute z-10 grid w-max min-w-32 gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs whitespace-normal shadow-xl [overflow-wrap:anywhere]">
      {title && <p className="font-medium text-foreground">{title}</p>}
      {entries.map(({ label, value, color }, at) => (
        <p key={at} className="flex items-baseline gap-2">
          {color && (
            <span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
          )}
          <span className="min-w-12 flex-1 text-muted-foreground">{label}</span>{' '}
          <span className="text-right font-mono font-medium text-foreground tabular-nums">
            {value}
          </span>
        </p>
      ))}
    </div>
  );
};

export interface Mark {
  about: Box;
  title: string;
  entries: TipEntry[];
  dots?: { x: number; y: number; color: string }[];
  /** The outline of a mark that is no band or point. */
  outline?: string;
  isUnder?: boolean;
}

/** What shows which mark a tip is about. */
const Cursor = ({
  mark: { about, outline, dots },
  size,
  shape,
}: {
  mark: Mark;
  size: { width: number; height: number };
  shape: HitShape;
}) => {
  const drawsForFile = useContext(DrawsForFileContext);
  return (
    <svg
      {...(drawsForFile ? { viewBox: `0 0 ${size.width} ${size.height}` } : size)}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute top-0 left-0 overflow-visible',
        drawsForFile && 'size-full'
      )}>
      {shape === 'band' && <rect {...about} className="fill-foreground/7" />}
      {shape === 'cell' && (
        <rect {...about} rx={3} fill="none" strokeWidth={2} className="stroke-foreground" />
      )}
      {shape === 'line' && (
        <line
          x1={about.x}
          x2={about.x}
          y1={about.y}
          y2={about.y + about.height}
          className="stroke-muted-foreground"
        />
      )}
      {outline && (
        <path
          d={outline}
          className="fill-foreground/7 stroke-foreground"
          strokeWidth={2}
          strokeLinejoin="round"
        />
      )}
      {dots?.map(({ x, y, color }, at) => (
        <circle key={at} cx={x} cy={y} r={5} fill={color} className="stroke-card" strokeWidth={2} />
      ))}
    </svg>
  );
};

/** Every mark's tip, for a file. Without room for that many, the table has the numbers. */
export const FileTips = ({
  count,
  size,
  shape,
  isBeside = false,
  getMark,
}: {
  count: number;
  size: { width: number; height: number };
  shape: HitShape;
  isBeside?: boolean;
  getMark: (at: number) => Mark;
}) => {
  if (count > MAX_FILE_TIPS) return null;
  const marks = Array.from({ length: count }, (_, at) => getMark(at));
  const area = (className: string, path: string) => (
    <svg
      viewBox={`0 0 ${size.width} ${size.height}`}
      aria-hidden="true"
      className={`absolute ${className}`}>
      <path tabIndex={-1} d={path} />
    </svg>
  );
  return getHits(marks, size, shape, isBeside).map(({ at, path }) => (
    <Fragment key={at}>
      {/* Slices and flows can be too thin to hit, so the room beside them answers too. */}
      {shape === 'shape' && area('drawn-near', path)}
      {area('drawn-hit', path)}
      <div className="drawn-tip" aria-hidden="true">
        <Cursor mark={marks[at]} size={size} shape={shape} />
        <TipCard
          title={marks[at].title}
          entries={marks[at].entries}
          about={marks[at].about}
          bounds={{ x: 0, y: 0, ...size }}
          isBeside={isBeside}
        />
      </div>
    </Fragment>
  ));
};

/** Marks what is pointed at on top of the drawing, so the drawing itself never changes. */
export const Pointable = ({
  count,
  size,
  cursor,
  isBeside,
  find,
  getMark,
  children,
}: {
  count: number;
  size: { width: number; height: number };
  cursor: HitShape;
  isBeside: boolean;
  find: (x: number, y: number) => number | undefined;
  getMark: (at: number) => Mark;
  children: ReactNode;
}) => {
  const { ref, active, handlers } = usePointing({
    count,
    find,
    step: (key, from) => stepThrough(key, from, count),
  });
  const drawsForFile = useContext(DrawsForFileContext);
  if (drawsForFile) {
    return (
      <div className="relative">
        {children}
        <FileTips {...{ count, size, isBeside, getMark }} shape={cursor} />
      </div>
    );
  }
  const mark = active === undefined ? undefined : getMark(active);
  return (
    <div ref={ref} className="relative" {...handlers}>
      {children}
      {mark && (
        <>
          <Cursor mark={mark} size={size} shape={cursor} />
          <TipCard
            title={mark.title}
            entries={mark.entries}
            about={mark.about}
            bounds={{ x: 0, y: 0, ...size }}
            isBeside={isBeside}
          />
        </>
      )}
    </div>
  );
};
