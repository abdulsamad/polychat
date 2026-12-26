/*
 * Opens a Parquet file and reads the start of its columns. Relative imports only: it runs in a
 * worker. The file is outside input, so nothing it says about itself is taken as given.
 */
import { parquetMetadata, parquetSchema, type SchemaElement, type SchemaTree } from 'hyparquet';
import { assembleColumn } from 'hyparquet/src/assemble.js';
import { DEFAULT_PARSERS } from 'hyparquet/src/convert.js';
import { isListLike, isMapLike } from 'hyparquet/src/schema.js';

import { decodeDataUrl } from '../data-url';
import {
  DamagedParquetError,
  EmptyParquetError,
  EncryptedParquetError,
  LargeParquetError,
  NotParquetError,
} from './errors';
import { readArrowSchema, type ArrowField } from './arrow-schema';
import {
  check,
  readLeaf,
  spend,
  type Budget,
  type ColumnDecoder,
  type LeafValues,
  type Room,
} from './pages';
import {
  formatBytes,
  formatClock,
  formatDay,
  formatDecimal,
  formatDuration,
  formatTime,
  formatUuid,
  readHalf,
  shortenFloat,
  type Unit,
} from './values';

/** Two thousand columns in fifty parts take about 10 MB. */
const MAX_FOOTER_BYTES = 16 * 1024 * 1024;
const MAX_LIST_ITEMS = 20;
const MAX_NESTED_CHARS = 1_000;
/** What an item takes once it is part of a list or a record, by measurements. */
const ITEM_BYTES = 100;

interface Source {
  size: number;
  read: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>>;
}

/** A large file is mostly left as it is: only the parts asked for become bytes. */
const openSource = (file: Blob | string): Source => {
  if (typeof file !== 'string') {
    return {
      size: file.size,
      read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
    };
  }
  const first = file.indexOf(',') + 1;
  const padding = /=*$/.exec(file.slice(Math.max(first, file.length - 2)))![0].length;
  let size = Math.floor(((file.length - first - padding) * 3) / 4);
  let whole: Uint8Array<ArrayBuffer> | undefined;
  // Line breaks, which an imported chat may have, would shift every place in it.
  if (/\s/.test(file.slice(first, first + 200)) || (file.length - first) % 4) {
    whole = decodeDataUrl(file);
    size = whole.length;
  }
  return {
    size,
    read: async (start, end) => {
      if (whole) return whole.slice(start, end);
      const from = Math.floor(start / 3);
      const text = file.slice(first + from * 4, first + Math.ceil(end / 3) * 4);
      return decodeDataUrl(`,${text}`).slice(start - from * 3, end - from * 3);
    },
  };
};

export type ValueKind =
  'text' | 'number' | 'long-number' | 'yes-no' | 'date' | 'time' | 'missing' | 'bytes' | 'nested';

export interface ParquetValue {
  kind: ValueKind;
  text: string;
}

export interface ParquetColumn {
  name: string;
  /** As pandas and Arrow call it. */
  type: string;
  /** Where pandas keeps its row labels, which it doesn't count as a column. */
  isIndex: boolean;
  isNested: boolean;
  node: SchemaTree;
  /** Its places among the stored columns. */
  leaves: number[];
  format: (value: unknown) => ParquetValue;
}

const units: Record<string, Unit> = { MILLIS: 'ms', MICROS: 'us', NANOS: 'ns' };

const missing: ParquetValue = { kind: 'missing', text: '' };

type Format = (value: NonNullable<unknown>) => ParquetValue;

const formatNumber = (value: number): ParquetValue =>
  Number.isNaN(value)
    ? { kind: 'missing', text: 'NaN' }
    : { kind: 'number', text: String(value).replace('Infinity', 'inf') };

const formatWhole = (value: number | bigint): ParquetValue => ({
  kind: Number.isSafeInteger(Number(value)) ? 'number' : 'long-number',
  text: String(value),
});

const asText: Format = (value) =>
  typeof value === 'string'
    ? { kind: 'text', text: value }
    : { kind: 'bytes', text: formatBytes(value as Uint8Array) };
const asBytes: Format = (value) => ({ kind: 'bytes', text: formatBytes(value as Uint8Array) });

/** What a stored value is called and how it reads. */
const describeLeaf = (
  element: SchemaElement,
  arrow?: ArrowField
): { type: string; format: Format; isText?: boolean; keepsType?: boolean } => {
  const { type, converted_type: old, logical_type: logical } = element;
  const isBytes = type === 'BYTE_ARRAY' || type === 'FIXED_LEN_BYTE_ARRAY';
  if (logical?.type === 'NULL') return { type: 'null', format: () => missing };
  if (
    type === 'BYTE_ARRAY' &&
    (['UTF8', 'JSON', 'ENUM'].includes(old ?? '') ||
      ['STRING', 'JSON', 'ENUM'].includes(logical?.type ?? ''))
  ) {
    return { type: arrow?.isCategory ? 'category' : 'string', format: asText, isText: true };
  }
  if (old === 'DECIMAL' || logical?.type === 'DECIMAL') {
    const scale = element.scale ?? (logical?.type === 'DECIMAL' ? logical.scale : 0) ?? 0;
    const precision =
      element.precision ?? (logical?.type === 'DECIMAL' ? logical.precision : undefined);
    check(Number.isInteger(scale) && scale >= 0 && scale <= 1_000);
    return {
      type: `decimal(${precision ?? '?'}, ${scale})`,
      format: (value) => {
        const text = formatDecimal(value, scale);
        // Sixteen digits and more are not all kept in a number.
        const isLong = text.replace(/^-?0*\.?0*|\./g, '').length > 15;
        return { kind: isLong ? 'long-number' : 'number', text };
      },
    };
  }
  if (type === 'INT32' && (old === 'DATE' || logical?.type === 'DATE')) {
    return {
      type: 'date',
      format: (value) => ({ kind: 'date', text: formatDay(Number(value)) ?? String(value) }),
    };
  }
  const isTimestamp = logical?.type === 'TIMESTAMP' || old?.startsWith('TIMESTAMP_');
  if (type === 'INT96' || (type === 'INT64' && isTimestamp)) {
    const unit =
      type === 'INT96'
        ? 'ns'
        : logical?.type === 'TIMESTAMP'
          ? units[logical.unit]
          : old === 'TIMESTAMP_MICROS'
            ? 'us'
            : 'ms';
    const isInstant =
      type === 'INT64' && (logical?.type === 'TIMESTAMP' ? logical.isAdjustedToUTC : true);
    const zone = isInstant ? (arrow?.zone ?? 'UTC') : undefined;
    return {
      type: `timestamp[${unit}${zone ? `, ${zone.slice(0, 40)}` : ''}]`,
      format: (value) => {
        const time = formatTime(BigInt(value as bigint), unit, zone);
        if (!time) return { kind: 'date', text: String(value) };
        return { kind: 'date', text: `${time.day} ${time.clock}${time.shift}` };
      },
    };
  }
  if (logical?.type === 'TIME' || old === 'TIME_MILLIS' || old === 'TIME_MICROS') {
    const unit =
      logical?.type === 'TIME' ? units[logical.unit] : old === 'TIME_MILLIS' ? 'ms' : 'us';
    return {
      type: `time[${unit}]`,
      format: (value) => ({ kind: 'time', text: formatClock(BigInt(value as bigint), unit) }),
    };
  }
  if (type === 'INT64' && arrow?.type === 'duration') {
    const unit = arrow.unit ?? 'ns';
    return {
      type: `duration[${unit}]`,
      format: (value) => ({ kind: 'time', text: formatDuration(BigInt(value as bigint), unit) }),
    };
  }
  if (type === 'BOOLEAN') {
    return {
      type: 'bool',
      format: (value) => ({ kind: 'yes-no', text: value ? 'True' : 'False' }),
    };
  }
  if (type === 'INT32' || type === 'INT64') {
    const bits =
      logical?.type === 'INTEGER' ? logical.bitWidth : Number(/^U?INT_(\d+)$/.exec(old ?? '')?.[1]);
    const isUnsigned = logical?.type === 'INTEGER' ? !logical.isSigned : old?.startsWith('UINT_');
    return {
      type: `${isUnsigned ? 'u' : ''}int${bits || (type === 'INT32' ? 32 : 64)}`,
      keepsType: true,
      format: (value) => formatWhole(value as number | bigint),
    };
  }
  if (type === 'FLOAT') {
    return { type: 'float', format: (value) => formatNumber(shortenFloat(value as number)) };
  }
  if (type === 'DOUBLE') {
    return { type: 'double', format: (value) => formatNumber(value as number) };
  }
  if (isBytes && element.type_length === 2 && logical?.type === 'FLOAT16') {
    return { type: 'halffloat', format: (value) => formatNumber(readHalf(value as Uint8Array)) };
  }
  if (isBytes && element.type_length === 16 && logical?.type === 'UUID') {
    return {
      type: 'uuid',
      format: (value) => ({ kind: 'text', text: formatUuid(value as Uint8Array) }),
    };
  }
  check(isBytes);
  return { type: old === 'INTERVAL' ? 'interval' : 'binary', format: asBytes };
};

/** The element without the types that hyparquet would turn into something less exact. */
const toRawElement = (element: SchemaElement): SchemaElement => {
  const { isText, keepsType } = describeLeaf(element);
  if (keepsType) return element;
  return {
    ...element,
    converted_type: isText ? 'UTF8' : undefined,
    logical_type: undefined,
  };
};

const isVariant = (node: SchemaTree): boolean =>
  node.element.logical_type?.type === 'VARIANT' || node.children.some(isVariant);

const describeNested = (node: SchemaTree): string => {
  if (isVariant(node)) return 'variant';
  if (node.element.repetition_type === 'REPEATED' || isListLike(node)) return 'list';
  return isMapLike(node) ? 'map' : 'struct';
};

/** A list or a record as JSON, cut short where it is long. */
const writeNested = (node: SchemaTree, value: unknown, isItem = false): string => {
  if (value === null || value === undefined) return 'null';
  const writeList = (list: unknown[], write: (item: unknown) => string) => {
    const more = list.length - MAX_LIST_ITEMS;
    const items = list.slice(0, MAX_LIST_ITEMS).map(write);
    return `[${[...items, ...(more > 0 ? [`... ${more} more`] : [])].join(', ')}]`;
  };
  if (node.element.repetition_type === 'REPEATED' && !isItem) {
    return writeList(value as unknown[], (item) => writeNested(node, item, true));
  }
  if (!node.children.length) {
    const { kind, text } = describeLeaf(node.element).format(value);
    return kind === 'number' || kind === 'long-number'
      ? text
      : kind === 'yes-no'
        ? text.toLowerCase()
        : JSON.stringify(text.slice(0, MAX_NESTED_CHARS));
  }
  if (isListLike(node)) {
    const [inner] = node.children;
    const item = inner.children.length === 1 ? inner.children[0] : inner;
    return writeList(value as unknown[], (entry) => writeNested(item, entry, item === inner));
  }
  const record = value as Record<string, unknown>;
  const entries = isMapLike(node)
    ? Object.entries(record).map(([key, entry]) => ({
        key,
        entry,
        child: node.children[0].children[1],
      }))
    : node.children.map((child) => ({
        key: child.element.name,
        entry: record[child.element.name],
        child,
      }));
  const more = entries.length - MAX_LIST_ITEMS;
  const parts = entries
    .slice(0, MAX_LIST_ITEMS)
    .map(({ key, entry, child }) => `${JSON.stringify(key)}: ${writeNested(child, entry)}`);
  return `{${[...parts, ...(more > 0 ? [`... ${more} more`] : [])].join(', ')}}`;
};

/** The columns that pandas made from its row labels, by name. */
const readIndexNames = (text?: string) => {
  try {
    const { index_columns: names } = JSON.parse(text ?? '{}') as { index_columns?: unknown };
    return new Set(
      Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
    );
  } catch {
    return new Set<string>();
  }
};

const readFooter = async ({ size, read }: Source) => {
  if (!size) throw new EmptyParquetError();
  const toText = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  const start = toText(await read(0, Math.min(4, size)));
  const end = await read(Math.max(0, size - 8), size);
  const mark = toText(end.slice(-4));
  if (size >= 12 && mark === 'PARE') throw new EncryptedParquetError();
  if (start !== 'PAR1') throw new NotParquetError();
  if (size < 12 || mark !== 'PAR1') throw new DamagedParquetError();
  const length = new DataView(end.buffer).getUint32(0, true);
  check(length && length <= size - 12);
  if (length > MAX_FOOTER_BYTES) throw new LargeParquetError();
  return parquetMetadata(await read(size - 8 - length, size), { geoparquet: false });
};

const joinPages = (pages: Uint8Array[]) => {
  if (pages.length === 1) return pages[0];
  const all = new Uint8Array(pages.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const page of pages) {
    all.set(page, at);
    at += page.length;
  }
  return all;
};

/** How many values the first `rows` rows of a nested column have. */
const countItems = ({ repetitionLevels }: LeafValues, rows: number) => {
  let started = 0;
  let items = 0;
  for (const page of repetitionLevels) {
    for (const level of page) {
      if (!level && started++ === rows) return items;
      items += 1;
    }
  }
  return Math.max(items, rows);
};

const parsers = {
  ...DEFAULT_PARSERS,
  // Kept as it is stored: a date would lose what is smaller than a millisecond.
  timestampFromNanoseconds: (value: bigint) => value as unknown as Date,
};

/** Throws one of the errors above when the file can't be read. */
export const openParquet = async (file: Blob | string) => {
  const source = openSource(file);
  try {
    const metadata = await readFooter(source);
    const schema = parquetSchema(metadata);
    const groups = metadata.row_groups.map(({ num_rows, columns }) => ({
      rows: Number(num_rows),
      columns,
    }));
    // Not the number for the whole file, which some writers leave at 0.
    const rows = groups.reduce((sum, group) => sum + group.rows, 0);
    check(Number.isSafeInteger(rows) && groups.every((group) => group.rows >= 0));
    const getNote = (key: string) =>
      metadata.key_value_metadata?.find((note) => note.key === key)?.value;
    const arrow = readArrowSchema(getNote('ARROW:schema'));
    const indexNames = readIndexNames(getNote('pandas'));

    /** From the top to each stored column. Not looked up by name, which two can share. */
    const paths: SchemaTree[][] = [];
    const addLeaves = (node: SchemaTree, above: SchemaTree[]): number[] => {
      const path = [...above, node];
      if (node.children.length) return node.children.flatMap((child) => addLeaves(child, path));
      return [paths.push(path) - 1];
    };
    const columns = schema.children.map((node): ParquetColumn => {
      const { name, repetition_type: repetition } = node.element;
      const leaves = addLeaves(node, [schema]);
      const isNested = node.children.length > 0 || repetition === 'REPEATED';
      const base = { name, isIndex: indexNames.has(name), isNested, node, leaves };
      if (isNested) {
        const type = describeNested(node);
        return {
          ...base,
          type,
          format: (value) =>
            value === null || value === undefined
              ? missing
              : {
                  kind: 'nested',
                  text: type === 'variant' ? '[not shown]' : writeNested(node, value),
                },
        };
      }
      const { type, format } = describeLeaf(node.element, arrow.get(name));
      return {
        ...base,
        type,
        format: (value) => (value === null || value === undefined ? missing : format(value)),
      };
    });
    check(groups.every((group) => group.columns.length === paths.length));

    const readStored = async (
      at: number,
      group: number,
      count: number,
      budget: Budget,
      room: Room = { left: budget.column },
      isForLevels = false
    ) => {
      const { meta_data: stored, crypto_metadata: locked, file_path } = groups[group].columns[at];
      if (locked) throw new EncryptedParquetError();
      check(stored && !file_path);
      const data = Number(stored.data_page_offset);
      const dictionary = Number(stored.dictionary_page_offset ?? 0);
      const start = dictionary > 0 && dictionary < data ? dictionary : data;
      const length = Number(stored.total_compressed_size);
      check(start >= 4 && length >= 0 && start + length <= source.size);
      const schemaPath = paths[at];
      const leaf = schemaPath[schemaPath.length - 1];
      const element = toRawElement(leaf.element);
      const decoder: Omit<ColumnDecoder, 'compressors'> = {
        pathInSchema: leaf.path,
        type: stored.type,
        element,
        schemaPath,
        codec: stored.codec,
        parsers,
        utf8: false,
      };
      check(stored.type === element.type);
      const isFlat = schemaPath.length === 2 && element.repetition_type !== 'REPEATED';
      const chunk = await source.read(start, start + length);
      return readLeaf(chunk, decoder, isFlat, count, budget, room, isForLevels);
    };

    /** A column's first values in one part of the file, each as `format` takes it. */
    const readColumn = async (
      { node, leaves, isNested, type }: ParquetColumn,
      group: number,
      count: number,
      budget: Budget
    ): Promise<ArrayLike<unknown>[]> => {
      if (!count) return [];
      if (!isNested) return (await readStored(leaves[0], group, count, budget)).data;
      if (type === 'variant') return [new Array(count).fill(true)];
      const parts = new Map<string, { data: LeafValues['data'] }>();
      const room = { left: budget.column };
      for (const at of leaves) {
        const leaf = await readStored(at, group, count, budget, room);
        spend(room, countItems(leaf, count) * ITEM_BYTES);
        parts.set(paths[at][paths[at].length - 1].path.join('.'), {
          ...leaf,
          skipped: 0,
          numRows: leaf.rows,
          definitionLevels: joinPages(leaf.definitionLevels),
          repetitionLevels: joinPages(leaf.repetitionLevels),
        } as { data: LeafValues['data'] });
      }
      return [
        assembleColumn(node, parts as Parameters<typeof assembleColumn>[1], parsers, 0, count),
      ];
    };

    /** Whether each row of a nested column has a value. Any one of its parts can tell. */
    const readPresence = async (
      { node, leaves }: ParquetColumn,
      group: number,
      count: number,
      budget: Budget
    ) => {
      const isThere: boolean[] = [];
      if (!count) return isThere;
      const { columns: stored } = groups[group];
      const getSize = (at: number) => Number(stored[at].meta_data?.total_uncompressed_size ?? 0);
      const smallest = leaves.reduce((best, at) => (getSize(at) < getSize(best) ? at : best));
      const isOptional = node.element.repetition_type === 'OPTIONAL';
      const leaf = await readStored(smallest, group, count, budget, undefined, true);
      const levels = joinPages(leaf.definitionLevels);
      const starts = joinPages(leaf.repetitionLevels);
      for (let at = 0; isThere.length < count; at += 1) {
        if (starts[at]) continue;
        isThere.push(!isOptional || levels[at] > 0);
      }
      return isThere;
    };

    /** Whether the parts agree with their columns on it. The number alone could be anything. */
    const isRowCountSure = groups.every((group) =>
      columns.every(
        ({ isNested, leaves: [at] }) =>
          isNested || Number(group.columns[at].meta_data?.num_values) === group.rows
      )
    );
    return { rows, isRowCountSure, groups, columns, readColumn, readPresence };
  } catch (error) {
    throw toParquetError(error);
  }
};

export type ParquetFile = Awaited<ReturnType<typeof openParquet>>;

const known = [
  DamagedParquetError,
  LargeParquetError,
  EmptyParquetError,
  EncryptedParquetError,
  NotParquetError,
];

/** Any other error comes from reading past an end or the like, which only a damaged file causes. */
export const toParquetError = (error: unknown) =>
  known.some((kind) => error instanceof kind) ? error : new DamagedParquetError(String(error));
