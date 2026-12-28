import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { cn } from '@/utils';
import { dragCrop, type CropHandle, type CropRect } from '@/utils/crop-rect';
import type { Box } from '@/utils/zoom-view';

/** The smallest crop side on screen, so it stays big enough to grab. */
const MIN_SIDE = 48;
/** One arrow key press, as a fraction of each side. */
const KEY_STEP = 0.01;
/** Below this side the frame shows corner handles only. */
const EDGE_HANDLE_SIDE = 120;

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
const EDGES = ['n', 's', 'w', 'e'] as const;

const handlePlace: Record<Exclude<CropHandle, 'move'>, string> = {
  nw: 'top-0 left-0 cursor-nwse-resize',
  ne: 'top-0 left-full cursor-nesw-resize',
  sw: 'top-full left-0 cursor-nesw-resize',
  se: 'top-full left-full cursor-nwse-resize',
  n: 'top-0 left-1/2 cursor-ns-resize',
  s: 'top-full left-1/2 cursor-ns-resize',
  w: 'top-1/2 left-0 cursor-ew-resize',
  e: 'top-1/2 left-full cursor-ew-resize',
};

/** The visible mark: an L at a corner, a short bar on an edge, drawn just inside the frame. */
const markShape: Record<Exclude<CropHandle, 'move'>, string> = {
  nw: 'size-5 translate-x-1/2 translate-y-1/2 border-t-[3px] border-l-[3px]',
  ne: 'size-5 -translate-x-1/2 translate-y-1/2 border-t-[3px] border-r-[3px]',
  sw: 'size-5 translate-x-1/2 -translate-y-1/2 border-b-[3px] border-l-[3px]',
  se: 'size-5 -translate-x-1/2 -translate-y-1/2 border-r-[3px] border-b-[3px]',
  n: 'h-[3px] w-6 translate-y-[3px] rounded-full bg-white',
  s: 'h-[3px] w-6 -translate-y-[3px] rounded-full bg-white',
  w: 'h-6 w-[3px] translate-x-[3px] rounded-full bg-white',
  e: 'h-6 w-[3px] -translate-x-[3px] rounded-full bg-white',
};

interface CropFrameProps {
  /** The crop, as fractions of the image as shown. */
  rect: CropRect;
  /** Where the whole image shows, in the stage's pixels. */
  area: Box;
  /** Width over height in fractions of the image, when the shape is locked. */
  aspect?: number;
  onChange: (rect: CropRect) => void;
  /** Enter keeps the crop, as Done does. */
  onCommit: () => void;
}

/** A crop frame over the image: drag it to move, its corners and edges to resize. */
const CropFrame = ({ rect, area, aspect, onChange, onCommit }: CropFrameProps) => {
  const drag = useRef<{ handle: CropHandle; x: number; y: number; rect: CropRect }>(undefined);
  const [isDragging, setIsDragging] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);

  // Cropping starts from a button that is then disabled, so the frame takes over its focus.
  useEffect(() => frameRef.current?.focus({ preventScroll: true }), []);
  const min = {
    width: Math.min(1, MIN_SIDE / area.width),
    height: Math.min(1, MIN_SIDE / area.height),
  };

  const onPointerDown = (handle: CropHandle) => (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { handle, x: event.clientX, y: event.clientY, rect };
    setIsDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = (event.clientX - start.x) / area.width;
    const dy = (event.clientY - start.y) / area.height;
    onChange(dragCrop(start.rect, start.handle, dx, dy, { min, aspect }));
  };

  const onPointerEnd = () => {
    drag.current = undefined;
    setIsDragging(false);
  };

  // Arrows move the frame; with Shift they resize it from its bottom-right corner.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onCommit();
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const [x = 0, y = 0] = step;
    const handle = event.shiftKey ? 'se' : 'move';
    onChange(dragCrop(rect, handle, x * KEY_STEP, y * KEY_STEP, { min, aspect }));
  };

  // Edge handles crowd out the middle of a small frame, which then can't be grabbed to move it.
  const isRoomy =
    rect.width * area.width >= EDGE_HANDLE_SIDE && rect.height * area.height >= EDGE_HANDLE_SIDE;
  const handles = aspect || !isRoomy ? CORNERS : [...CORNERS, ...EDGES];
  const percent = (value: number) => Math.round(value * 100);

  return (
    <div className="pointer-events-none absolute inset-0 touch-none select-none">
      <div
        ref={frameRef}
        role="group"
        tabIndex={0}
        aria-label={`Crop area, ${percent(rect.width)}% wide and ${percent(rect.height)}% tall. Arrow keys move it; Shift and arrow keys resize it.`}
        className="pointer-events-auto absolute cursor-move border border-white/90 shadow-[0_0_0_9999px_rgb(0_0_0/0.55)] outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        style={{
          left: area.x + rect.x * area.width,
          top: area.y + rect.y * area.height,
          width: rect.width * area.width,
          height: rect.height * area.height,
        }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown('move')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}>
        {/* Thirds, brighter while the frame moves, to line things up by. */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none',
            isDragging ? 'opacity-100' : 'opacity-40'
          )}>
          <div className="absolute inset-y-0 left-1/3 w-px bg-white/50" />
          <div className="absolute inset-y-0 left-2/3 w-px bg-white/50" />
          <div className="absolute inset-x-0 top-1/3 h-px bg-white/50" />
          <div className="absolute inset-x-0 top-2/3 h-px bg-white/50" />
        </div>
        {handles.map((handle) => (
          <div
            key={handle}
            aria-hidden="true"
            className={cn(
              'absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center pointer-fine:size-7',
              handlePlace[handle]
            )}
            // Moves and lifts bubble to the frame, which follows them.
            onPointerDown={onPointerDown(handle)}>
            <span
              className={cn(
                'block border-white drop-shadow-[0_0_1px_rgb(0_0_0/0.9)]',
                markShape[handle]
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export default CropFrame;
