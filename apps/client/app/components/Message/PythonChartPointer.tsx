import {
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

import { OWN_ESCAPE_ATTRIBUTE } from '@/utils/back-dismiss';
import { placeTip, type Box } from '@/utils/python/chart-marks';

/** How the charts Python makes answer to a mouse, a finger and the keyboard. */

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
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const { left, top } = placeTip(about, size, bounds, isBeside);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  });
  return (
    <div
      ref={ref}
      role="status"
      aria-live="assertive"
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
}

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
  cursor: 'band' | 'line' | 'point' | 'shape';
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
  const mark = active === undefined ? undefined : getMark(active);
  return (
    <div ref={ref} className="relative" {...handlers}>
      {children}
      {mark && (
        <>
          <svg
            {...size}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 overflow-visible">
            {cursor === 'band' && <rect {...mark.about} className="fill-foreground/7" />}
            {cursor === 'line' && (
              <line
                x1={mark.about.x}
                x2={mark.about.x}
                y1={mark.about.y}
                y2={mark.about.y + mark.about.height}
                className="stroke-muted-foreground"
              />
            )}
            {mark.outline && (
              <path
                d={mark.outline}
                className="fill-foreground/7 stroke-foreground"
                strokeWidth={2}
                strokeLinejoin="round"
              />
            )}
            {mark.dots?.map(({ x, y, color }, at) => (
              <circle
                key={at}
                cx={x}
                cy={y}
                r={5}
                fill={color}
                className="stroke-card"
                strokeWidth={2}
              />
            ))}
          </svg>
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
