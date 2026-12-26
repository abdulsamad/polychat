import type { FindingKind } from './findings';

export type { FindingKind };

/** Which part of a file to check: a sheet of a workbook, or a list inside a JSON file. */
export interface TableName {
  name: string;
  isHidden?: boolean;
}

export type ColumnType =
  | 'number'
  | 'date'
  | 'time'
  | 'yes-no'
  | 'category'
  | 'text'
  | 'code'
  | 'list'
  | 'binary'
  | 'empty';

export interface Bin {
  from: number;
  to: number;
  count: number;
}

export interface NumberSummary {
  min: number;
  max: number;
  /** The middle value. */
  median: number;
  mean: number;
  /** Half of the values are between these. */
  q1: number;
  q3: number;
  bins: Bin[];
  /** Far-off values left out of the bins, which would squash the rest into one. */
  leftOut: number;
}

export interface ColumnSummary {
  name: string;
  /** The file gives no heading, so `name` is ours. */
  isUnnamed?: boolean;
  type: ColumnType;
  missing: number;
  distinct: number;
  /** Of a number or date column. Dates are milliseconds since 1970, in UTC. */
  numbers?: NumberSummary;
  /** Dates that have a time of day too. */
  hasTimes?: boolean;
  isYear?: boolean;
  /** What every number is written with, such as $ or %. */
  unit?: string;
  /** How the numbers are written, when Python has to be told: "$", "a comma for decimals". */
  writtenWith?: string[];
  /** The digits to show after the decimal mark: what the column has, or fewer if it has many. */
  decimals?: number;
  /** Why a number column has no `numbers`: adding it up would mean nothing. */
  noNumbers?: 'currencies' | 'percent' | 'unclear';
  /** The most common values, or a few examples when none repeats. */
  values?: { text: string; count: number }[];
}

export interface Example {
  text: string;
  /** As a spreadsheet numbers its rows; in JSON, the item's place in its list. */
  row?: number;
  count?: number;
}

export interface FindingItem {
  /** Left out when it is about the whole table. */
  column?: string;
  /** Cells, unless the finding says otherwise. */
  count: number;
  /** Out of how many, where a share says more. */
  total?: number;
  examples?: Example[];
  /** The type its other values have. */
  type?: ColumnType;
  /** Where the middle half of the values lies, for far-off ones. */
  middle?: { q1: string; q3: string };
  /** Words among blank cells that Python reads as blank, such as NA. */
  words?: Example[];
  /** Words for "no value" that Python keeps as text, beside cells that are blank. */
  standIns?: Example[];
  /** What its other values are, where the type doesn't say it. */
  expected?: 'email';
  /** Dates kept as text that sort right even so, as 2024-03-01 does. */
  areSortable?: boolean;
}

export interface Finding {
  kind: FindingKind;
  items: FindingItem[];
  /** Good to know, and often as it should be. */
  isNote?: boolean;
}

export interface DataCheck {
  tables: TableName[];
  /** The one this is about. */
  table: number;
  source?: 'csv' | 'json' | 'sheet' | 'parquet';
  rows: number;
  /** Rows that aren't in `columns`: a total at the end, or a note under it. */
  leftOutRows?: number;
  columnCount: number;
  columns: ColumnSummary[];
  /** Whole-row repeats, not counting the first of each. Unknown if columns were left out. */
  sameRows?: number;
  findings: Finding[];
  /** How much was read, when not all of it. 0 when that isn't known. */
  share?: number;
  /** Of the whole file, where it says so itself. */
  allRows?: number;
  separator?: string;
  /** Columns that pandas keeps as row labels, which aren't in `columns`. */
  rowLabels?: string[];
}

export type DataFileKind = 'csv' | 'json' | 'xlsx' | 'parquet';

export type DataCheckFailure =
  /** Nothing in it. */
  | 'empty'
  /** No longer in this browser. */
  | 'missing'
  /** An example's file, which couldn't be fetched just now. */
  | 'not-loaded'
  | 'damaged'
  /** Named .csv, but something else inside. */
  | 'not-csv'
  | 'not-json'
  | 'not-parquet'
  | 'encrypted'
  /** JSON that holds no list of things. */
  | 'no-table'
  | 'too-big'
  | 'too-slow'
  | 'unavailable';

export type DataCheckResult = { check: DataCheck } | { failure: DataCheckFailure };

export interface DataCheckRequest {
  kind: DataFileKind;
  /** The file, or its data URL when a message holds it. */
  file: Blob | string;
  /** Of the whole file, when `file` is only its start. */
  size: number;
  table?: number;
  /** A worker can't tell. */
  isTouch?: boolean;
}
