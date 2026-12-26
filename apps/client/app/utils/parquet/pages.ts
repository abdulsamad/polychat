/*
 * Reads the values of one stored column. A file is outside input: a page can name any size and
 * unpack to gigabytes, so each is checked before hyparquet, which trusts what it is given, sees it.
 */
import type { DataReader, DecodedArray, PageHeader } from 'hyparquet';
import { compressors as unpackers, decompressZstd } from 'hyparquet-compressors';
import { parquetHeader } from 'hyparquet/src/column.js';
import { convert, convertWithDictionary } from 'hyparquet/src/convert.js';
import { decompressPage, readDataPage, readDataPageV2 } from 'hyparquet/src/datapage.js';
import { deltaBinaryUnpack } from 'hyparquet/src/delta.js';
import { readPlain } from 'hyparquet/src/plain.js';
import { getMaxDefinitionLevel, getMaxRepetitionLevel } from 'hyparquet/src/schema.js';
import { readVarInt } from 'hyparquet/src/thrift.js';

import { DamagedParquetError, LargeParquetError } from './errors';

export type ColumnDecoder = Parameters<typeof convert>[1];

const MB = 1024 * 1024;

/** In bytes. */
export interface Room {
  left: number;
}

/** What may still be unpacked. */
export interface Budget extends Room {
  /** For the values of one column, all held at a time. Five bytes can stand for ten million. */
  column: number;
}

export const createBudget = (left: number, isTouch?: boolean): Budget => ({
  left,
  column: (isTouch ? 192 : 512) * MB,
});

/** Writers aim for 1 MB, and few go past 20. */
const MAX_PAGE_BYTES = 64 * MB;
const MAX_PAGE_VALUES = 10_000_000;
/** It can hold two texts of its page, so some are large. */
const MAX_HEADER_BYTES = 8 * MB;
/** Where values were and how deep, and once more when pages are joined. */
const LEVEL_BYTES = 4;

const encodings = new Set<string | undefined>([
  'PLAIN',
  'PLAIN_DICTIONARY',
  'RLE_DICTIONARY',
  'RLE',
  'BYTE_STREAM_SPLIT',
  'DELTA_BINARY_PACKED',
  'DELTA_LENGTH_BYTE_ARRAY',
  'DELTA_BYTE_ARRAY',
]);

const compressors: ColumnDecoder['compressors'] = {
  ...unpackers,
  // Into room of the size the page names, or it would make as much as the data asks for.
  ZSTD: (bytes, length) => decompressZstd(bytes, new Uint8Array(length)),
};

export const check: (isRight: unknown) => asserts isRight = (isRight) => {
  if (!isRight) throw new DamagedParquetError();
};

export const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0;

export const spend = (room: Room, bytes: number) => {
  room.left -= bytes;
  if (room.left < 0) throw new LargeParquetError();
};

/** What a value takes in memory, by measurements. Bytes that point into a page take the most. */
const getValueBytes = (type: string | undefined, isFlat: boolean, encoding?: string) => {
  const isPlainNumber = !['BYTE_ARRAY', 'FIXED_LEN_BYTE_ARRAY', 'INT96'].includes(type ?? '');
  if (!isPlainNumber && !encoding?.endsWith('_DICTIONARY')) return 120;
  return isFlat ? 32 : 16;
};

/** A run can name two billion values in five bytes, and the reader would write them all. */
const checkRuns = (view: DataView, from: number, end: number, width: number, count: number) => {
  const reader = { view, offset: from };
  let left = count;
  while (left > 0) {
    check(reader.offset < end);
    const header = readVarInt(reader);
    if (header & 1) {
      const groups = header >>> 1;
      // Written in eights, and some writers fill the last page up.
      check(groups * 8 <= left + 512);
      reader.offset += groups * width;
      left -= groups * 8;
    } else {
      const repeats = header >>> 1;
      check(repeats <= left);
      reader.offset += Math.ceil(width / 8);
      left -= repeats;
    }
  }
};

const getWidth = (level: number) => 32 - Math.clz32(level);

interface PageShape {
  values: number;
  encoding?: string;
  /** Where the levels are, in v2. In v1 each says its own length. */
  levels?: { repetition: number; definition: number };
}

const checkPage = (
  page: Uint8Array,
  { values, encoding, levels }: PageShape,
  { schemaPath, type }: ColumnDecoder,
  budget: Room
) => {
  const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  let offset = 0;
  const skipLevels = (highest: number, stated?: number) => {
    if (!highest) {
      offset += stated ?? 0;
      return;
    }
    const length = stated ?? view.getUint32(offset, true);
    if (stated === undefined) offset += 4;
    check(offset + length <= page.length);
    checkRuns(view, offset, offset + length, getWidth(highest), values);
    offset += length;
  };
  if (values) {
    skipLevels(getMaxRepetitionLevel(schemaPath), levels?.repetition);
    skipLevels(getMaxDefinitionLevel(schemaPath), levels?.definition);
  }
  // Nothing but nulls.
  if (offset >= page.length) return;
  if (encoding?.endsWith('_DICTIONARY')) {
    const width = view.getUint8(offset);
    check(width <= 32);
    // How many aren't null is known only later, so runs are held to all of them.
    const reader = { view, offset: offset + 1 };
    let named = 0;
    while (reader.offset < page.length && named < values) {
      const header = readVarInt(reader);
      const count = header & 1 ? (header >>> 1) * 8 : header >>> 1;
      named += count;
      reader.offset += header & 1 ? (header >>> 1) * width : Math.ceil(width / 8);
      check(named <= values + 512);
    }
  } else if (encoding === 'RLE' && type === 'BOOLEAN') {
    const reader = { view, offset: offset + 4 };
    let named = 0;
    while (reader.offset < page.length && named < values) {
      const header = readVarInt(reader);
      named += header & 1 ? (header >>> 1) * 8 : header >>> 1;
      reader.offset += header & 1 ? header >>> 1 : 1;
      check(named <= values + 512);
    }
  } else if (encoding === 'DELTA_BYTE_ARRAY') {
    // Each text says how much of the last one it repeats, so a few bytes can stand for gigabytes.
    const reader = { view, offset };
    const start = { view, offset };
    readVarInt(start);
    readVarInt(start);
    const count = readVarInt(start);
    check(isCount(count) && count <= values);
    if (!count) return;
    const prefixes = new Int32Array(count);
    deltaBinaryUnpack(reader, count, prefixes);
    let bytes = 0;
    for (const prefix of prefixes) {
      check(prefix >= 0);
      bytes += prefix;
    }
    spend(budget, bytes);
  }
};

export interface LeafValues {
  /** For a flat column, one for each row, with null for none. Else only those there are. */
  data: DecodedArray[];
  definitionLevels: Uint8Array[];
  repetitionLevels: Uint8Array[];
  rows: number;
}

const readDictionary = (
  bytes: Uint8Array,
  header: PageHeader,
  decoder: ColumnDecoder,
  budget: Room,
  room: Room
) => {
  const count = header.dictionary_page_header?.num_values;
  const { type, codec, element } = decoder;
  check(isCount(count));
  spend(budget, header.uncompressed_page_size);
  // Each value takes this much at least.
  const width = type === 'BYTE_ARRAY' || type === 'INT32' || type === 'FLOAT' ? 4 : 1;
  check(count * width <= header.uncompressed_page_size);
  spend(room, count * getValueBytes(type, false));
  const page = decompressPage(bytes, header.uncompressed_page_size, codec, compressors);
  const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  return convert(readPlain({ view, offset: 0 }, type, count, element.type_length), decoder);
};

const readPageValues = (
  bytes: Uint8Array,
  header: PageHeader,
  decoder: ColumnDecoder,
  isFlat: boolean,
  budget: Room,
  room: Room
) => {
  const { uncompressed_page_size: size } = header;
  spend(budget, size);
  const checkCount = (values: number, encoding?: string) => {
    if (values > MAX_PAGE_VALUES) throw new LargeParquetError();
    spend(room, values * getValueBytes(decoder.type, isFlat, encoding));
  };
  const first = header.data_page_header;
  if (header.type === 'DATA_PAGE') {
    check(first && isCount(first.num_values) && encodings.has(first.encoding));
    checkCount(first.num_values, first.encoding);
    const page = decompressPage(bytes, size, decoder.codec, compressors);
    checkPage(page, { values: first.num_values, encoding: first.encoding }, decoder, budget);
    return { ...readDataPage(page, first, decoder), encoding: first.encoding };
  }
  const second = header.data_page_header_v2;
  check(second && isCount(second.num_values) && encodings.has(second.encoding));
  checkCount(second.num_values, second.encoding);
  const { repetition_levels_byte_length: repetition, definition_levels_byte_length: definition } =
    second;
  check(isCount(repetition) && isCount(definition) && isCount(second.num_nulls));
  check(repetition + definition <= Math.min(size, bytes.length));
  check(second.num_nulls <= second.num_values);
  let page = bytes;
  if (second.is_compressed !== false && size > repetition + definition) {
    const levels = repetition + definition;
    page = new Uint8Array(size);
    page.set(bytes.subarray(0, levels));
    page.set(
      decompressPage(bytes.subarray(levels), size - levels, decoder.codec, compressors),
      levels
    );
  }
  const shape = {
    values: second.num_values,
    encoding: second.encoding,
    levels: { repetition, definition },
  };
  checkPage(page, shape, decoder, budget);
  const plain = { ...header, data_page_header_v2: { ...second, is_compressed: false } };
  return { ...readDataPageV2(page, plain, decoder), encoding: second.encoding };
};

/**
 * The values of the first `rows` rows in one part of the file, page by page. Without `data` when
 * only the levels are wanted, which take far less.
 */
export const readLeaf = (
  chunk: Uint8Array<ArrayBuffer>,
  decoder: Omit<ColumnDecoder, 'compressors'>,
  isFlat: boolean,
  rows: number,
  budget: Room,
  room: Room,
  isForLevels = false
): LeafValues => {
  let offset = 0;
  const read: LeafValues = { data: [], definitionLevels: [], repetitionLevels: [], rows: 0 };
  let dictionary: DecodedArray | undefined;
  // A row of a list can go on in the next page, so it is read until another one starts.
  while ((isFlat ? read.rows < rows : read.rows <= rows) && offset < chunk.length - 1) {
    const length = Math.min(chunk.length - offset, MAX_HEADER_BYTES);
    const reader: DataReader = {
      view: new DataView(chunk.buffer, chunk.byteOffset + offset, length),
      offset: 0,
    };
    const header = parquetHeader(reader);
    offset += reader.offset;
    const { compressed_page_size: packed, uncompressed_page_size: size } = header;
    check(isCount(packed) && isCount(size) && offset + packed <= chunk.length);
    if (size > MAX_PAGE_BYTES) throw new LargeParquetError();
    const bytes = chunk.subarray(offset, offset + packed);
    offset += packed;
    if (header.type === 'DICTIONARY_PAGE') {
      dictionary = readDictionary(bytes, header, decoder, budget, room);
      continue;
    }
    if (header.type !== 'DATA_PAGE' && header.type !== 'DATA_PAGE_V2') continue;
    const before = room.left;
    const { dataPage, definitionLevels, repetitionLevels, encoding } = readPageValues(
      bytes,
      header,
      decoder,
      isFlat,
      budget,
      room
    );
    if (encoding.endsWith('_DICTIONARY')) {
      check(dictionary);
      for (const index of dataPage as ArrayLike<number> & Iterable<number>) {
        check(index < dictionary.length);
      }
    }
    if (isForLevels) room.left = before - definitionLevels.length * LEVEL_BYTES;
    const values = isForLevels
      ? dataPage
      : convertWithDictionary(dataPage, dictionary, encoding, decoder);
    if (!isFlat) {
      if (!isForLevels) read.data.push(values);
      read.definitionLevels.push(definitionLevels as Uint8Array);
      read.repetitionLevels.push(repetitionLevels as Uint8Array);
      if (repetitionLevels.length) {
        for (const level of repetitionLevels) if (!level) read.rows += 1;
      } else read.rows += definitionLevels.length || values.length;
      continue;
    }
    if (!definitionLevels.length || definitionLevels.length === values.length) {
      read.data.push(values);
      read.rows += values.length;
      continue;
    }
    const filled = new Array<unknown>(definitionLevels.length);
    let next = 0;
    for (let at = 0; at < filled.length; at += 1) {
      filled[at] = definitionLevels[at] ? values[next++] : null;
    }
    read.data.push(filled);
    read.rows += filled.length;
  }
  check(read.rows >= rows);
  return read;
};
