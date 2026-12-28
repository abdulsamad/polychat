import type { ImageAttachment } from 'utils';

import type { FileTextProblem } from '../file-text/read';
import type { CellLook } from './styles';

/** Rows count from 1, as they are named, and columns from 0. */
export interface ViewRow {
  number: number;
  /** The columns that have a cell, in order. The other lists follow them. */
  columns: number[];
  /** Places in the sheet's `texts`, where 0 is an empty one. */
  texts: number[];
  looks: number[];
  /** What a cell holds, where that is more than it shows. By column, a place in `texts` too. */
  values?: Record<number, number>;
}

export interface ViewLook extends CellLook {
  /** A number is never shown cut off. */
  isNumber?: boolean;
  /** Its decimals are shortened to fit. */
  isGeneral?: boolean;
}

export interface Merge {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface SheetData {
  rows: ViewRow[];
  /** Each once, as copying a sheet to the page would copy a repeated one every time. */
  texts: string[];
  looks: ViewLook[];
  /** In pixels, and 0 for hidden ones. */
  rowHeight: number;
  columnWidth: number;
  rowHeights: ReadonlyMap<number, number>;
  columnWidths: readonly { from: number; to: number; width: number }[];
  merges: Merge[];
  frozenRows: number;
  frozenColumns: number;
  hasGrid: boolean;
  lastRow: number;
  lastColumn: number;
  isWhole: boolean;
  hasDrawings: boolean;
  /** Colors that Excel works out by itself, from rules or for a table. */
  hasRuleColors: boolean;
  /** The file has more styles than are read, so dates may show as plain numbers. */
  isMissingStyles?: boolean;
  /** What may be wrong with how a CSV file was read. The check says more. */
  doubts?: {
    hasCutCells: boolean;
    isUnsureEncoding: boolean;
    /** The row of a quote that never closes. */
    openQuote?: number;
    /** Rows with more cells than there are headings. */
    longRows: number;
  };
}

export interface BookData {
  /** The visible ones. `at` is a sheet's place among all of them. */
  sheets: { name: string; at: number; isChart: boolean }[];
  hiddenCount: number;
  /** The one that was open when the file was saved. */
  active: number;
}

export interface SheetRequest {
  id: number;
  /** Only with the first request. */
  file?: Blob | string;
  isCsv?: boolean;
  /** Of the whole file, as a CSV file may be sent only in part. */
  size?: number;
  at?: number;
  isTouch: boolean;
}

export type SheetProblem = Exclude<FileTextProblem, 'locked'> | 'not-csv';

export type SheetAnswer =
  { book: BookData; at: number; sheet: SheetData } | { problem: SheetProblem };

export type SheetFile = Pick<ImageAttachment, 'dataUrl' | 'fileId' | 'mediaType'>;
