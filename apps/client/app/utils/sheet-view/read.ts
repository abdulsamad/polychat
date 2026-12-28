/* Reads one sheet of a workbook with its layout, to be drawn. Runs in worker.ts. */
import {
  MAX_CHECKED_XML_CHARS,
  MAX_SHEETS_XML_CHARS,
  openWorkbook,
  type Cell,
  type SheetCellType,
} from '../python/spreadsheet';
import { PIXELS_PER_POINT, readSheetStyles, type SheetStyle } from './styles';
import { createTexts, MAX_CELL_CHARS } from './texts';
import type { BookData, Merge, SheetData, ViewLook, ViewRow } from './types';

const MAX_MERGES = 10_000;
const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;
const LINE_HEIGHT = 1.36;
const CELL_PADDING = 6;

/** Widths count digits of the usual font, 7 pixels each. */
const toPixels = (width: number) =>
  Math.trunc(((256 * Math.min(255, Math.max(0, width)) + 18) / 256) * 7);
const toRowPixels = (points: number) =>
  Math.round(Math.min(409, Math.max(0, points)) * PIXELS_PER_POINT);

const readReference = (reference: string | undefined): Merge | undefined => {
  const found = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(
    reference ?? ''
  );
  if (!found) return undefined;
  const toColumn = (letters: string) =>
    [...letters.toUpperCase()].reduce(
      (total, letter) => total * 26 + letter.charCodeAt(0) - 64,
      0
    ) - 1;
  const [, left, top, right = left, bottom = top] = found;
  const range = {
    top: Number(top),
    bottom: Number(bottom),
    left: toColumn(left),
    right: toColumn(right),
  };
  const isRight =
    range.top >= 1 &&
    range.top <= range.bottom &&
    range.bottom <= MAX_ROW &&
    range.left <= range.right &&
    range.right < MAX_COLUMN;
  return isRight ? range : undefined;
};

/** Each look is kept once, with what the kind of value and its format add to it. */
const createLooks = () => {
  const looks: ViewLook[] = [];
  const places = new Map<string, number>();
  const getPlace = (
    at: number,
    { look, format }: SheetStyle,
    type: SheetCellType | 'empty',
    color?: string
  ) => {
    const isNumber = type === 'number' || type === 'date' || type === 'elapsed';
    const isMiddle = type === 'boolean' || type === 'error';
    const key = `${at} ${isNumber ? 1 : isMiddle ? 2 : 0} ${color ?? ''}`;
    let place = places.get(key);
    if (place === undefined) {
      place = looks.length;
      places.set(key, place);
      looks.push({
        ...look,
        align: look.align ?? (isNumber ? 'right' : isMiddle ? 'center' : 'left'),
        ...(color && { color }),
        ...(isNumber && { isNumber, isGeneral: type === 'number' && format.isGeneral }),
      });
    }
    return place;
  };
  return { looks, getPlace };
};

interface RawRow {
  number: number;
  columns: number[];
  cells: Cell[];
  styles: number[];
  types: SheetCellType[];
  raws: string[];
}

const createReader = async (bytes: Uint8Array<ArrayBuffer>) => {
  const {
    sheets,
    read,
    getSheetPath,
    isChart,
    active,
    is1904,
    stylesXml,
    isMissingStyles,
    readTheme,
    ...workbook
  } = await openWorkbook(bytes);
  const styles = readSheetStyles(stylesXml, await readTheme());
  const visible = sheets.flatMap(({ name, id, isHidden }, at) =>
    isHidden ? [] : [{ name, at, isChart: isChart(id) }]
  );
  const book: BookData = {
    sheets: visible,
    hiddenCount: sheets.length - visible.length,
    active: (visible.find(({ at }) => at === active) ?? visible[0])?.at ?? 0,
  };

  const readSheet = async (at: number, isTouch: boolean): Promise<SheetData> => {
    const path = sheets[at] && getSheetPath(sheets[at].id);
    const limit = isTouch ? MAX_SHEETS_XML_CHARS : MAX_CHECKED_XML_CHARS;
    const xml = path && !isChart(sheets[at].id) ? await read(path, limit) : undefined;

    if (!xml && !(sheets[at] && isChart(sheets[at].id))) throw new Error('No such sheet');

    const raw: RawRow[] = [];
    const merges: Merge[] = [];
    const rowHeights = new Map<number, number>();
    const columnWidths: { from: number; to: number; width: number }[] = [];
    let rowHeight = 20;
    let columnWidth = toPixels(9.140625);
    let hidesRows = false;
    let hasGrid = true;
    let hasDrawings = false;
    let hasRuleColors = false;
    let frozenRows = 0;
    let frozenColumns = 0;
    let viewStart: Merge | undefined;
    let row = 0;
    let isPastRows = false;

    const isTrue = (text: string | undefined) => /^(?:1|true)$/.test(text ?? '');
    if (xml)
      workbook.readRows(xml, Number.POSITIVE_INFINITY, {
        open: (tag, get) => {
          if (tag === 'sheetData') isPastRows = true;
          else if (tag === 'row') {
            const given = Number(get('r'));
            row = given > row && given <= MAX_ROW ? given : row + 1;
            const height = Number(get('ht'));
            const isHidden = get('hidden');
            if (isTrue(isHidden) || (hidesRows && isHidden === undefined && !get('ht')))
              rowHeights.set(row, 0);
            else if (get('ht') && height >= 0) rowHeights.set(row, toRowPixels(height));
          } else if (tag === 'col') {
            const from = Number(get('min')) - 1;
            const to = Math.min(MAX_COLUMN, Number(get('max'))) - 1;
            const width = Number(get('width'));
            if (from >= 0 && from <= to && columnWidths.length < MAX_COLUMN) {
              const shown = get('width') && width >= 0 ? toPixels(width) : columnWidth;
              columnWidths.push({ from, to, width: isTrue(get('hidden')) ? 0 : shown });
            }
          } else if (tag === 'sheetFormatPr') {
            const height = Number(get('defaultRowHeight'));
            if (height > 0) rowHeight = Math.max(1, toRowPixels(height));
            hidesRows = isTrue(get('zeroHeight'));
            const width = Number(get('defaultColWidth'));
            if (width > 0) columnWidth = Math.max(1, toPixels(width));
          } else if (tag === 'sheetView' && !isPastRows) {
            hasGrid = !/^(?:0|false)$/.test(get('showGridLines') ?? '1');
            viewStart = readReference(get('topLeftCell'));
            // Saved views, which come later, have panes of their own.
          } else if (tag === 'pane' && !isPastRows) {
            if (/^frozen/.test(get('state') ?? '')) {
              // Counted from where the sheet was scrolled to. What was above or before that stays in
              // place too, since Excel hides it and here nothing should be out of reach.
              const count = (split: string | undefined, before: number) => {
                const size = Math.trunc(Number(split ?? 0)) || 0;
                return size > 0 ? size + before : 0;
              };
              frozenRows = count(get('ySplit'), (viewStart?.top ?? 1) - 1);
              frozenColumns = count(get('xSplit'), viewStart?.left ?? 0);
            }
          } else if (tag === 'mergeCell') {
            const range = merges.length < MAX_MERGES ? readReference(get('ref')) : undefined;
            if (range && (range.top < range.bottom || range.left < range.right)) merges.push(range);
          } else if (tag === 'drawing' || tag === 'picture') hasDrawings = true;
          else if (tag === 'conditionalFormatting' || tag === 'tablePart') hasRuleColors = true;
        },
        cell: ({ row: number, column, style, cell, type, raw: value }) => {
          const place = styles[style] ? style : 0;
          const { look } = styles[place];
          const isBare = !look.fill && !look.top && !look.right && !look.bottom && !look.left;
          if (cell === '' && isBare) return;
          let current = raw[raw.length - 1];
          if (current?.number !== number) {
            current = { number, columns: [], cells: [], styles: [], types: [], raws: [] };
            raw.push(current);
          }
          // Out of order only in a file made to be.
          if (column <= (current.columns[current.columns.length - 1] ?? -1)) return;
          current.columns.push(column);
          current.cells.push(cell);
          current.styles.push(place);
          current.types.push(type);
          current.raws.push(value);
        },
      });
    let isWhole = xml?.isWhole ?? true;
    // The one it was cut off in would have holes that the sheet doesn't.
    if (!isWhole && raw.length > 1) raw.pop();

    const strings = await workbook.readShared([{ rows: raw }]);
    const { looks, getPlace } = createLooks();
    const { texts: allTexts, keep, isFull } = createTexts();
    let lastRow = 0;
    let lastColumn = 0;
    const rows: ViewRow[] = [];
    for (const { number, columns, cells, styles: places, types, raws } of raw) {
      if (isFull()) {
        isWhole = false;
        break;
      }
      const next: ViewRow = { number, columns: [], texts: [], looks: [] };
      for (const [index, cell] of cells.entries()) {
        // At each cell, since one row can hold thousands that a format makes long.
        if (isFull()) {
          isWhole = false;
          break;
        }
        next.columns.push(columns[index]);
        const place = places[index];
        const style = styles[place];
        const type = types[index];
        const value = (
          typeof cell === 'string' ? cell : (strings.get(cell.shared) ?? '[text not shown]')
        ).slice(0, MAX_CELL_CHARS);
        const stored = Number(raws[index]);
        const isNumber = type === 'number' || type === 'date' || type === 'elapsed';
        const shown =
          value === '' || type === 'formula'
            ? undefined
            : type === 'text'
              ? style.format.text(value, MAX_CELL_CHARS)
              : isNumber && raws[index].trim() && Number.isFinite(stored)
                ? style.format.number(stored, is1904)
                : undefined;
        const text = (shown?.text ?? value).slice(0, MAX_CELL_CHARS);
        next.texts.push(keep(text));
        next.looks.push(getPlace(place, style, value === '' ? 'empty' : type, shown?.color));
        if (text !== value) (next.values ??= {})[columns[index]] = keep(value);
        if (value !== '') {
          lastRow = number;
          lastColumn = Math.max(lastColumn, columns[index]);
        }
      }
      rows.push(next);
    }
    for (const { bottom, right, top, left } of merges) {
      if (top > lastRow + 1 && left > lastColumn + 1) continue;
      lastRow = Math.max(lastRow, Math.min(bottom, lastRow + 1_000));
      lastColumn = Math.max(lastColumn, Math.min(right, lastColumn + 100));
    }
    // Colored but empty cells may go on to the end of the sheet.
    const lastStyled = rows[rows.length - 1]?.number ?? 0;
    lastRow = Math.max(lastRow, Math.min(lastStyled, lastRow + 100));

    // Excel fits a row to its text when it opens a file that doesn't say how high it is.
    const merged = new Set(merges.flatMap(({ top, left }) => `${top} ${left}`));
    const widths = new Map<number, number>();
    const getWidth = (column: number) => {
      let width = widths.get(column);
      if (width === undefined) {
        width =
          columnWidths.find(({ from, to }) => column >= from && column <= to)?.width ?? columnWidth;
        widths.set(column, width);
      }
      return width;
    };
    for (const { number, columns, texts, looks: places } of rows) {
      if (rowHeights.has(number)) continue;
      let height = rowHeight;
      for (const [index, textAt] of texts.entries()) {
        const text = allTexts[textAt];
        const { size, wrap, isNumber } = looks[places[index]];
        if (!text || (size <= 15 && !wrap) || merged.has(`${number} ${columns[index]}`)) continue;
        const width = getWidth(columns[index]);
        if (!width) continue;
        const room = Math.max(size, width - CELL_PADDING);
        const count =
          wrap && !isNumber
            ? text
                .split('\n', 50)
                .reduce(
                  (all, line) => all + Math.max(1, Math.ceil((line.length * size * 0.5) / room)),
                  0
                )
            : 1;
        height = Math.max(height, Math.ceil(count * size * LINE_HEIGHT));
      }
      if (height > rowHeight) rowHeights.set(number, Math.min(toRowPixels(409), height));
    }

    return {
      rows,
      texts: allTexts,
      looks,
      rowHeight: hidesRows ? 0 : rowHeight,
      columnWidth,
      rowHeights,
      columnWidths,
      merges,
      frozenRows: Math.max(0, frozenRows),
      frozenColumns: Math.max(0, frozenColumns),
      hasGrid,
      lastRow,
      lastColumn,
      isWhole,
      hasDrawings,
      hasRuleColors,
      isMissingStyles,
    };
  };
  return { book, readSheet };
};

export default createReader;
