import { decodeDataUrl } from '../data-url';
import {
  EmptyFileError,
  NotCsvError,
  NoTableError,
  NotJsonError,
  readCsv,
  readJson,
  readWorkbook,
} from './parse';
import { checkTable } from './profile';
import type { DataCheckRequest, DataCheckResult } from './types';

/** Checks one table of a file. Runs in worker.ts, as it can take seconds. */
export const checkFile = async ({
  kind,
  file,
  size,
  table,
  isTouch,
}: DataCheckRequest): Promise<DataCheckResult> => {
  try {
    const bytes =
      typeof file === 'string' ? decodeDataUrl(file) : new Uint8Array(await file.arrayBuffer());
    if (!bytes.length) return { failure: 'empty' };
    const read =
      kind === 'xlsx'
        ? await readWorkbook(bytes, table, isTouch)
        : kind === 'json'
          ? readJson(bytes, table)
          : readCsv(bytes, bytes.length < size ? bytes.length / size : 1);
    return { check: checkTable(read) };
  } catch (error) {
    if (error instanceof EmptyFileError) return { failure: 'empty' };
    if (error instanceof NoTableError) return { failure: 'no-table' };
    if (error instanceof NotCsvError) return { failure: 'not-csv' };
    if (error instanceof NotJsonError) return { failure: 'not-json' };
    return { failure: 'damaged' };
  }
};
