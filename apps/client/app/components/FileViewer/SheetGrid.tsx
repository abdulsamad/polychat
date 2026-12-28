import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import type { Merge, SheetData, ViewLook, ViewRow } from '@/utils/sheet-view';
import { usePinch } from '@/hooks/usePinch';
import {
  countOn,
  findAt,
  findShown,
  fromSpot,
  getColumnAxis,
  getFrozen,
  getMaxZoom,
  getRowAxis,
  HEADER_HEIGHT,
  isIn,
  nameCell,
  nameColumn,
  step,
  toSpot,
  zoomSheet,
  type Axis,
} from '@/utils/sheet-view/layout';

/** Where a sheet is being looked at. */
export interface SheetPlace {
  x: number;
  y: number;
  row: number;
  column: number;
  zoom: number;
}

const FONT = 'Calibri, Carlito, "Helvetica Neue", Arial, sans-serif';
const PADDING = 3;
const SPARE = 200;
const MAX_DRAWN_MERGES = 500;
/** More than a very large screen has, unless its rows are made to be a pixel high. */
const MAX_DRAWN_CELLS = 10_000;
const MAX_LINE_CHARS = 1_000;
const MAX_WRAPPED_CHARS = 5_000;
/** How far text may run over empty cells. */
const MAX_RUN = 30;
/** Less than this and a number is no longer readable. */
const MIN_SQUEEZE = 0.7;
const MIN_ZOOM = 0.5;
/** Zoomed in steps, since each one measures the text on screen anew. */
const ZOOM_STEP = 0.05;
const GRID_COLOR = '#e1e1e1';

let ruler: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
const measure = (text: string, { bold, italic, size }: ViewLook) => {
  const font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${FONT}`;
  const key = `${font}|${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    ruler ??= document.createElement('canvas').getContext('2d');
    if (!ruler) return 0;
    ruler.font = font;
    width = ruler.measureText(text).width;
    if (widths.size > 5_000) widths.clear();
    widths.set(key, width);
  }
  return width;
};

const toLine = (text: string) => text.slice(0, MAX_LINE_CHARS).replace(/\r?\n/g, ' ');

/** A number cut off would read as another one, so it is shortened, squeezed or not shown at all. */
const fitNumber = (text: string, look: ViewLook, room: number) => {
  const width = measure(text, look);
  if (width <= room) return { text };
  if (look.isGeneral && /^-?\d+\.\d+$/.test(text)) {
    for (let decimals = Math.min(15, text.split('.')[1].length - 1); decimals >= 0; decimals -= 1) {
      const short = Number(text).toFixed(decimals);
      // One that comes out as 0 says nothing.
      if (Number(short) && measure(short, look) <= room) return { text: short };
    }
  }
  const squeeze = room / width;
  if (squeeze >= MIN_SQUEEZE) return { text, size: look.size * squeeze };
  return { text: '#'.repeat(Math.max(0, Math.floor(room / measure('#', look)))) };
};

interface Range {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Sheet {
  data: SheetData;
  /** By row number. */
  rows: ReadonlyMap<number, ViewRow>;
  rowAxis: Axis;
  columnAxis: Axis;
}

const findCell = ({ rows, data }: Sheet, row: number, column: number) => {
  const found = rows.get(row);
  const at = found ? found.columns.indexOf(column) : -1;
  if (!found || at < 0) return undefined;
  return {
    text: data.texts[found.texts[at]],
    value: data.texts[found.values?.[column] ?? found.texts[at]],
    look: data.looks[found.looks[at]],
  };
};

interface LayerProps {
  sheet: Sheet;
  range: Range;
  /** The first column and row that nothing of this part may reach. */
  endColumn: number;
  endRow: number;
  /** Text of cells before this one is drawn by the part that stays in place. */
  firstColumn?: number;
  /** Text of cells after this one is left to the part beside this one. */
  lastColumn?: number;
}

/** The cells of one part of the sheet, each at its place from the first cell. */
const Cells = memo(
  ({ sheet, range, endColumn, endRow, firstColumn = 0, lastColumn = -1 }: LayerProps) => {
    const { data, rows, rowAxis, columnAxis } = sheet;
    const { top, bottom, left, right } = range;
    if (bottom < top || right < left) return null;
    const x = (column: number) => columnAxis[Math.min(column, countOn(columnAxis))];
    const y = (row: number) => rowAxis[Math.min(row - 1, countOn(rowAxis))];

    const merges: Merge[] = [];
    for (const merge of data.merges) {
      if (merge.top > bottom || merge.bottom < top || merge.left > right || merge.right < left)
        continue;
      merges.push(merge);
      if (merges.length >= MAX_DRAWN_MERGES) break;
    }

    const draw = (
      key: string,
      column: number,
      row: number,
      text: string,
      look: ViewLook,
      merge?: Merge,
      /** The columns that text may run from and up to. */
      runFrom = column,
      runTo = column + 1
    ) => {
      const start = x(column);
      const above = y(row);
      const width = x(merge ? Math.min(endColumn, merge.right + 1) : column + 1) - start;
      const height = y(merge ? Math.min(endRow, merge.bottom + 1) : row + 1) - above;
      if (width <= 0 || height <= 0) return null;
      const edge = merge && {
        right: findCell(sheet, merge.top, merge.right)?.look.right,
        bottom: findCell(sheet, merge.bottom, merge.left)?.look.bottom,
      };
      const indent = PADDING + look.indent * 9;
      const fitted = look.isNumber
        ? fitNumber(text, look, width - indent - PADDING)
        : {
            text: look.wrap ? text.slice(0, MAX_WRAPPED_CHARS) : toLine(text),
          };
      const isRunning = runFrom < column || runTo > column + 1;
      let runStart = start;
      let runEnd = x(runTo);
      if (isRunning && look.align !== 'left') {
        const textWidth = Math.ceil(measure(fitted.text, look)) + indent + PADDING;
        const isRight = look.align === 'right';
        if (isRight) runEnd = start + width;
        runStart = Math.max(
          x(runFrom),
          isRight ? runEnd - textWidth : start + (width - textWidth) / 2
        );
      }
      const shiftX = look.left ? 1 : 0;
      const shiftY = look.top ? 1 : 0;
      const box: CSSProperties = {
        // A border at the start lies on the line that the cell before ends with.
        left: start - shiftX,
        top: above - shiftY,
        width: width + shiftX,
        height: height + shiftY,
        background: look.fill ?? (merge ? '#ffffff' : undefined),
        borderTop: look.top,
        borderLeft: look.left,
        borderRight: edge?.right ?? look.right,
        borderBottom: edge?.bottom ?? look.bottom,
        zIndex: isRunning ? 1 : undefined,
        alignItems:
          look.valign === 'top' ? 'flex-start' : look.valign === 'middle' ? 'center' : 'flex-end',
      };
      return (
        <div
          key={key}
          role="gridcell"
          aria-colindex={column + 1}
          aria-colspan={merge && merge.right - merge.left + 1}
          aria-rowspan={merge && merge.bottom - merge.top + 1}
          className="absolute flex"
          style={box}>
          {fitted.text && (
            <span
              className="max-h-full shrink-0 overflow-hidden leading-[1.2] [unicode-bidi:plaintext]"
              style={{
                ...(isRunning
                  ? { maxWidth: runEnd - runStart, marginLeft: runStart - start }
                  : { width: '100%' }),
                // Hides the lines between the cells it runs over.
                background: isRunning && data.hasGrid && !look.fill ? '#ffffff' : undefined,
                paddingLeft: look.align === 'right' ? PADDING : indent,
                paddingRight: look.align === 'right' ? indent : PADDING,
                fontSize: fitted.size ?? look.size,
                fontWeight: look.bold ? 700 : 400,
                fontStyle: look.italic ? 'italic' : undefined,
                textDecoration:
                  [look.underline && 'underline', look.strike && 'line-through']
                    .filter(Boolean)
                    .join(' ') || undefined,
                color: look.color ?? '#000000',
                textAlign: look.align,
                whiteSpace: look.wrap && !look.isNumber ? 'pre-wrap' : 'pre',
                overflowWrap: look.wrap ? 'anywhere' : undefined,
              }}>
              {fitted.text}
            </span>
          )}
        </div>
      );
    };

    const drawn = [];
    let cellsLeft = MAX_DRAWN_CELLS;
    for (let row = top; row <= bottom && cellsLeft > 0; row += 1) {
      const cells = [];
      const found = y(row + 1) > y(row) ? rows.get(row) : undefined;
      if (found) {
        const { columns, texts, looks } = found;
        let at = columns.findIndex((column) => column >= left);
        if (at < 0) at = columns.length;
        // Text of the last one before may run into view.
        let before = at - 1;
        while (before > 0 && !texts[before]) before -= 1;
        const places =
          before >= 0 && columns[before] >= firstColumn && left - columns[before] <= MAX_RUN
            ? [before]
            : [];
        for (; at < columns.length && columns[at] <= right; at += 1) places.push(at);
        // And that of the first one after, back into it.
        while (at < columns.length - 1 && !texts[at]) at += 1;
        if (columns[at] <= lastColumn && columns[at] - right <= MAX_RUN) places.push(at);
        for (const place of places) {
          const column = columns[place];
          const text = data.texts[texts[place]];
          const look = data.looks[looks[place]];
          if (merges.some((merge) => isIn(merge, row, column))) continue;
          if (x(column + 1) === x(column)) continue;
          let runFrom = column;
          let runTo = column + 1;
          const canRun =
            text &&
            !look.wrap &&
            !look.isNumber &&
            (look.align === 'left' ||
              measure(toLine(text), look) + (look.indent * 9 + 2 * PADDING) >
                x(column + 1) - x(column));
          if (canRun && look.align !== 'right') {
            let next = place + 1;
            while (next < columns.length && !texts[next]) next += 1;
            const limit = Math.min(endColumn, column + MAX_RUN, columns[next] ?? Infinity);
            while (runTo < limit && !merges.some((merge) => isIn(merge, row, runTo))) runTo += 1;
          }
          if (canRun && look.align !== 'left') {
            let last = place - 1;
            while (last >= 0 && !texts[last]) last -= 1;
            const limit = Math.max(firstColumn, column - MAX_RUN, (columns[last] ?? -1) + 1);
            while (runFrom > limit && !merges.some((merge) => isIn(merge, row, runFrom - 1)))
              runFrom -= 1;
          }
          if ((column < left && runTo <= left) || (column > right && runFrom > right)) continue;
          cells.push(draw(String(column), column, row, text, look, undefined, runFrom, runTo));
        }
      }
      for (const merge of merges) {
        // At its first cell, or in the first row of this part when that is further up.
        if (row !== Math.max(top, merge.top)) continue;
        const cell = findCell(sheet, merge.top, merge.left);
        if (cell)
          cells.push(
            draw(`m${merge.left}-${merge.top}`, merge.left, merge.top, cell.text, cell.look, merge)
          );
      }
      cellsLeft -= cells.length;
      if (cells.length)
        drawn.push(
          <div key={row} role="row" aria-rowindex={row}>
            {cells}
          </div>
        );
    }

    const lines = [];
    if (data.hasGrid) {
      const start = x(left);
      const above = y(top);
      const width = x(right + 1) - start;
      const height = y(bottom + 1) - above;
      for (let column = left; column <= right; column += 1) {
        if (x(column + 1) === x(column)) continue;
        lines.push(
          <div
            key={`c${column}`}
            className="absolute w-px"
            style={{ left: x(column + 1) - 1, top: above, height, background: GRID_COLOR }}
          />
        );
      }
      // A filter can hide thousands of rows between two that are near the screen.
      for (let row = top; row <= bottom; row += 1) {
        if (y(row + 1) === y(row)) continue;
        lines.push(
          <div
            key={`r${row}`}
            className="absolute h-px"
            style={{ top: y(row + 1) - 1, left: start, width, background: GRID_COLOR }}
          />
        );
      }
    }
    return (
      <>
        <div aria-hidden="true">{lines}</div>
        {drawn}
      </>
    );
  }
);
Cells.displayName = 'Cells';

const Heading = ({
  isSelected,
  children,
  style,
}: {
  isSelected: boolean;
  children: string | number;
  style: CSSProperties;
}) => (
  <div
    className="absolute flex items-center justify-center overflow-hidden border-r border-b border-[#d4d4d4] text-xs select-none"
    style={{
      ...style,
      background: isSelected ? '#d8d4f7' : '#f5f5f5',
      color: isSelected ? '#3b2fa0' : '#525252',
    }}>
    {children}
  </div>
);

interface SheetGridProps {
  data: SheetData;
  name: string;
  /** Where to start. It is kept up to date. */
  place: SheetPlace;
  onSelect: (cell: { name: string; value: string }) => void;
}

/** One sheet. Only what is near the screen is drawn. */
const SheetGrid = ({ data: unzoomed, name, place, onSelect }: SheetGridProps) => {
  const [zoom, setZoom] = useState(place.zoom);
  const data = useMemo(() => zoomSheet(unzoomed, zoom), [unzoomed, zoom]);
  const maxZoom = useMemo(
    () => getMaxZoom(getRowAxis(unzoomed), getColumnAxis(unzoomed)),
    [unzoomed]
  );
  const region = useRef<HTMLDivElement>(null);
  const cellId = useId();
  const sheet = useMemo<Sheet>(
    () => ({
      data,
      rows: new Map(data.rows.map((row) => [row.number, row])),
      rowAxis: getRowAxis(data),
      columnAxis: getColumnAxis(data),
    }),
    [data]
  );
  const { rowAxis, columnAxis } = sheet;
  const rowCount = countOn(rowAxis);
  const columnCount = countOn(columnAxis);
  const headerWidth = 18 + String(rowCount).length * 8;

  const [box, setBox] = useState({ width: 0, height: 0 });
  const [active, setActive] = useState(() => ({
    row: findShown(rowAxis, place.row - 1, 1) + 1,
    column: findShown(columnAxis, place.column, 1),
  }));
  const [range, setRange] = useState<Range & { isAtStart: boolean; isAtTop: boolean }>();

  const frozenColumns = getFrozen(columnAxis, data.frozenColumns, box.width - headerWidth);
  const frozenRows = getFrozen(rowAxis, data.frozenRows, box.height - HEADER_HEIGHT);
  const frozenWidth = columnAxis[frozenColumns];
  const frozenHeight = rowAxis[frozenRows];

  const follow = useCallback(() => {
    const element = region.current;
    if (!element || !box.width) return;
    const { scrollLeft, scrollTop } = element;
    place.x = scrollLeft;
    place.y = scrollTop;
    const next = {
      top: Math.max(frozenRows, findAt(rowAxis, scrollTop + frozenHeight - SPARE)) + 1,
      bottom: findAt(rowAxis, scrollTop + box.height + SPARE) + 1,
      left: Math.max(frozenColumns, findAt(columnAxis, scrollLeft + frozenWidth - SPARE)),
      right: findAt(columnAxis, scrollLeft + box.width + SPARE),
      isAtStart: scrollLeft <= 0,
      isAtTop: scrollTop <= 0,
    };
    setRange((range) =>
      range && (Object.keys(next) as (keyof typeof next)[]).every((key) => range[key] === next[key])
        ? range
        : next
    );
  }, [box, columnAxis, rowAxis, frozenColumns, frozenHeight, frozenRows, frozenWidth, place]);

  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    const measureBox = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measureBox();
    const observer = new ResizeObserver(measureBox);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // What a pinch holds: a spot of the sheet, and where in the view it has to be.
  const held = useRef<{
    column: ReturnType<typeof toSpot>;
    row: ReturnType<typeof toSpot>;
    x: number;
    y: number;
  }>(undefined);
  const pinchedFrom = useRef(zoom);
  const putHeld = useCallback(() => {
    const element = region.current;
    if (!element || !held.current) return;
    const { column, row, x, y } = held.current;
    element.scrollTo(
      fromSpot(columnAxis, column) - x + headerWidth,
      fromSpot(rowAxis, row) - y + HEADER_HEIGHT
    );
  }, [columnAxis, rowAxis, headerWidth]);
  usePinch(region, {
    onStart: ({ x, y }) => {
      const element = region.current;
      if (!element) return;
      pinchedFrom.current = zoom;
      held.current = {
        column: toSpot(columnAxis, element.scrollLeft + x - headerWidth),
        row: toSpot(rowAxis, element.scrollTop + y - HEADER_HEIGHT),
        x,
        y,
      };
    },
    onPinch: (ratio, { x, y }) => {
      if (!held.current) return;
      held.current = { ...held.current, x, y };
      const wanted = Math.round((pinchedFrom.current * ratio) / ZOOM_STEP) * ZOOM_STEP;
      const next = Math.min(maxZoom, Math.max(MIN_ZOOM, wanted));
      if (next === zoom) putHeld();
      else setZoom(next);
    },
  });
  const lastZoom = useRef(zoom);
  useLayoutEffect(() => {
    if (lastZoom.current === zoom) return;
    lastZoom.current = zoom;
    place.zoom = zoom;
    putHeld();
  }, [zoom, place, putHeld]);

  const isPlaced = useRef(false);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element || !box.width) return;
    if (!isPlaced.current) {
      isPlaced.current = true;
      element.scrollTo(place.x, place.y);
    }
    follow();
  }, [box, follow, place]);

  const merge = data.merges.find((each) => isIn(each, active.row, active.column));
  const selected = merge ?? {
    top: active.row,
    bottom: active.row,
    left: active.column,
    right: active.column,
  };
  const cell = findCell(sheet, selected.top, selected.left);
  const cellName = nameCell(selected.top, selected.left);
  const value = cell?.value ?? '';
  useLayoutEffect(() => onSelect({ name: cellName, value }), [cellName, onSelect, value]);

  // On the document, where Safari and Firefox say it when no text is selected.
  const shownText = cell?.text;
  useEffect(() => {
    const copy = (event: ClipboardEvent) => {
      if (document.activeElement !== region.current || !shownText) return;
      if (window.getSelection()?.toString()) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', shownText);
    };
    document.addEventListener('copy', copy);
    return () => document.removeEventListener('copy', copy);
  }, [shownText]);

  const select = (row: number, column: number) => {
    place.row = row;
    place.column = column;
    setActive({ row, column });
  };

  const show = (row: number, column: number) => {
    const element = region.current;
    if (!element) return;
    const roomX = box.width - headerWidth;
    const roomY = box.height - HEADER_HEIGHT;
    if (column >= frozenColumns) {
      const start = columnAxis[column];
      const end = Math.min(columnAxis[column + 1], start + roomX - frozenWidth);
      if (start < element.scrollLeft + frozenWidth) element.scrollLeft = start - frozenWidth;
      else if (end > element.scrollLeft + roomX) element.scrollLeft = end - roomX;
    }
    if (row > frozenRows) {
      const start = rowAxis[row - 1];
      const end = Math.min(rowAxis[row], start + roomY - frozenHeight);
      if (start < element.scrollTop + frozenHeight) element.scrollTop = start - frozenHeight;
      else if (end > element.scrollTop + roomY) element.scrollTop = end - roomY;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey) return;
    const isFar = event.ctrlKey || event.metaKey;
    const page = Math.max(1, Math.floor((box.height - HEADER_HEIGHT - frozenHeight) / 20) - 1);
    const firstRow = findShown(rowAxis, 0, 1) + 1;
    const firstColumn = findShown(columnAxis, 0, 1);
    const lastRow = findShown(rowAxis, Math.min(rowCount, Math.max(1, data.lastRow)) - 1, -1) + 1;
    const lastColumn = findShown(columnAxis, Math.min(columnCount - 1, data.lastColumn), -1);
    const down = (from: number, by: number) => step(rowAxis, from - 1, by) + 1;
    let { row, column } = active;
    // Out of a merged cell, not through it.
    if (event.key === 'ArrowDown') row = isFar ? lastRow : down(selected.bottom, 1);
    else if (event.key === 'ArrowUp') row = isFar ? firstRow : down(selected.top, -1);
    else if (event.key === 'ArrowRight')
      column = isFar ? lastColumn : step(columnAxis, selected.right, 1);
    else if (event.key === 'ArrowLeft')
      column = isFar ? firstColumn : step(columnAxis, selected.left, -1);
    else if (event.key === 'PageDown') row = down(active.row, page);
    else if (event.key === 'PageUp') row = down(active.row, -page);
    else if (event.key === 'Home') [row, column] = [isFar ? firstRow : row, firstColumn];
    else if (event.key === 'End') [row, column] = [isFar ? lastRow : row, lastColumn];
    else return;
    event.preventDefault();
    select(row, column);
    show(row, column);
  };

  // Where the press began, as a drag must not select the cell it ends on.
  const pressed = useRef<{ x: number; y: number }>(undefined);
  const onClick = (event: MouseEvent) => {
    const element = region.current;
    if (!element) return;
    const { left, top } = element.getBoundingClientRect();
    const from = pressed.current ?? { x: event.clientX, y: event.clientY };
    pressed.current = undefined;
    const x = from.x - left - headerWidth;
    const y = from.y - top - HEADER_HEIGHT;
    if (x < 0 || y < 0 || x > box.width - headerWidth || y > box.height - HEADER_HEIGHT) return;
    const column = findAt(columnAxis, x < frozenWidth ? x : x + element.scrollLeft);
    const row = findAt(rowAxis, y < frozenHeight ? y : y + element.scrollTop) + 1;
    select(row, column);
  };

  const height = rowAxis[rowCount];
  const width = columnAxis[columnCount];
  const isEmpty = !rowCount || !columnCount;

  const columnHeadings = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index).map(
      (column) =>
        columnAxis[column + 1] > columnAxis[column] && (
          <Heading
            key={column}
            isSelected={column >= selected.left && column <= selected.right}
            style={{
              left: columnAxis[column],
              top: 0,
              width: columnAxis[column + 1] - columnAxis[column],
              height: HEADER_HEIGHT,
            }}>
            {nameColumn(column)}
          </Heading>
        )
    );
  const rowHeadings = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index).map(
      (row) =>
        rowAxis[row] > rowAxis[row - 1] && (
          <Heading
            key={row}
            isSelected={row >= selected.top && row <= selected.bottom}
            style={{
              left: 0,
              top: rowAxis[row - 1],
              width: headerWidth,
              height: rowAxis[row] - rowAxis[row - 1],
            }}>
            {row}
          </Heading>
        )
    );

  const isActiveFrozenRow = selected.top <= frozenRows;
  const isActiveFrozenColumn = selected.left < frozenColumns;
  const cursor = (inRows: boolean, inColumns: boolean) => {
    const right = Math.min(selected.right + 1, inColumns ? frozenEnd : columnCount);
    const bottom = Math.min(selected.bottom, inRows ? frozenEndRow - 1 : rowCount);
    return (
      inRows === isActiveFrozenRow &&
      inColumns === isActiveFrozenColumn &&
      selected.top <= rowCount &&
      selected.left < columnCount && (
        <div role="row" aria-rowindex={selected.top}>
          <div
            id={cellId}
            role="gridcell"
            aria-selected="true"
            aria-colindex={selected.left + 1}
            aria-label={`${cellName}, ${value.slice(0, 500) || 'empty'}`}
            className="pointer-events-none absolute z-[2] border-2 border-[#5b4bdb]"
            style={{
              left: columnAxis[selected.left] - 1,
              top: rowAxis[selected.top - 1] - 1,
              width: columnAxis[right] - columnAxis[selected.left] + 1,
              height: rowAxis[bottom] - rowAxis[selected.top - 1] + 1,
            }}
          />
        </div>
      )
    );
  };

  const top = { top: 1, bottom: frozenRows };
  const start = { left: 0, right: frozenColumns - 1 };
  const frozenTop = useMemo(
    () => range && { top: 1, bottom: frozenRows, left: range.left, right: range.right },
    [frozenRows, range]
  );
  const frozenLeft = useMemo(
    () => range && { left: 0, right: frozenColumns - 1, top: range.top, bottom: range.bottom },
    [frozenColumns, range]
  );
  const corner = useMemo(
    () => ({ top: 1, bottom: frozenRows, left: 0, right: frozenColumns - 1 }),
    [frozenRows, frozenColumns]
  );
  // What stays in place reaches past its part only while nothing has moved under it.
  const frozenEnd = range?.isAtStart ? columnCount : frozenColumns;
  const frozenEndRow = range?.isAtTop ? rowCount + 1 : frozenRows + 1;
  const cellsAt = { transform: `translate(${headerWidth}px, ${HEADER_HEIGHT}px)` };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={region}
        tabIndex={0}
        role="grid"
        aria-label={name}
        aria-readonly="true"
        aria-rowcount={rowCount}
        aria-colcount={columnCount}
        aria-activedescendant={isEmpty ? undefined : cellId}
        // A drag moves the sheet, and must not pull the drawer down.
        data-vaul-no-drag
        onScroll={follow}
        onKeyDown={onKeyDown}
        onMouseDown={({ clientX, clientY }) => (pressed.current = { x: clientX, y: clientY })}
        onClick={onClick}
        className="peer min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain bg-white text-black outline-none select-none [color-scheme:light] [overflow-anchor:none]"
        style={{ fontFamily: FONT }}>
        <div
          className="relative"
          style={{ width: width + headerWidth, height: height + HEADER_HEIGHT }}>
          {range && (
            <>
              <div className="sticky top-0 left-0 z-30 size-0">
                <div
                  className="absolute border-r border-b border-[#d4d4d4] bg-[#f5f5f5]"
                  style={{ width: headerWidth, height: HEADER_HEIGHT }}
                />
                <div aria-hidden="true" className="absolute" style={{ left: headerWidth }}>
                  {columnHeadings(start.left, start.right)}
                </div>
                <div aria-hidden="true" className="absolute" style={{ top: HEADER_HEIGHT }}>
                  {rowHeadings(top.top, top.bottom)}
                </div>
                {frozenRows > 0 && frozenColumns > 0 && (
                  <div className="absolute" style={cellsAt}>
                    <div
                      className="absolute border-r border-b border-[#9ca3af] bg-white"
                      style={{ width: frozenWidth, height: frozenHeight }}
                    />
                    <Cells
                      sheet={sheet}
                      range={corner}
                      endColumn={frozenEnd}
                      endRow={frozenEndRow}
                    />
                    {cursor(true, true)}
                  </div>
                )}
              </div>
              <div className="sticky top-0 z-20 h-0">
                <div aria-hidden="true" className="absolute" style={{ left: headerWidth }}>
                  {columnHeadings(range.left, range.right)}
                </div>
                {frozenRows > 0 && frozenTop && (
                  <div className="absolute" style={cellsAt}>
                    <div
                      className="absolute border-b border-[#9ca3af] bg-white"
                      style={{ width, height: frozenHeight }}
                    />
                    <Cells
                      sheet={sheet}
                      range={frozenTop}
                      firstColumn={frozenColumns}
                      lastColumn={columnCount - 1}
                      endColumn={columnCount}
                      endRow={frozenEndRow}
                    />
                    {cursor(true, false)}
                  </div>
                )}
              </div>
              <div className="sticky left-0 z-10 size-0">
                <div aria-hidden="true" className="absolute" style={{ top: HEADER_HEIGHT }}>
                  {rowHeadings(range.top, range.bottom)}
                </div>
                {frozenColumns > 0 && frozenLeft && (
                  <div className="absolute" style={cellsAt}>
                    <div
                      className="absolute border-r border-[#9ca3af] bg-white"
                      style={{ width: frozenWidth, height }}
                    />
                    <Cells
                      sheet={sheet}
                      range={frozenLeft}
                      endColumn={frozenEnd}
                      endRow={rowCount + 1}
                    />
                    {cursor(false, true)}
                  </div>
                )}
              </div>
              <div className="absolute" style={cellsAt}>
                <Cells
                  sheet={sheet}
                  range={range}
                  firstColumn={frozenColumns}
                  lastColumn={columnCount - 1}
                  endColumn={columnCount}
                  endRow={rowCount + 1}
                />
                {cursor(false, false)}
              </div>
            </>
          )}
        </div>
      </div>
      {/* Over the cells, which would cover a ring of the sheet's own. */}
      <div className="pointer-events-none absolute inset-0 z-40 ring-ring ring-inset peer-focus-visible:ring-2" />
    </div>
  );
};

export default SheetGrid;
