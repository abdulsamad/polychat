import type { ImageAttachment } from 'utils';

import { isTouchDevice } from '@/utils';
import type { DataFileKind } from '@/utils/data-check/types';
import { decodeDataUrl } from '@/utils/data-url';
import { isParquet, isSpreadsheet } from '@/utils/python/chat-files';
import { findStrings } from './strings';
import type { FileFacts, ReadRequest, TableFacts } from './tables';
import { MAX_KEPT_WORDS, MAX_SHEET_NAMES } from './limits';
import type { ExpectedFile, ExpectedTable } from './schema';
import type { Watched } from './watch';

const TIME_LIMIT_MS = 30_000;

const getKind = (file: ImageAttachment): DataFileKind =>
  isSpreadsheet(file)
    ? 'xlsx'
    : isParquet(file)
      ? 'parquet'
      : file.mediaType === 'text/csv'
        ? 'csv'
        : 'json';

/** One at a time, as each holds a whole file in memory. */
let last: Promise<unknown> = Promise.resolve();

const readInWorker = (request: ReadRequest, signal?: AbortSignal) =>
  new Promise<FileFacts>((resolve, reject) => {
    signal?.throwIfAborted();
    const base = { type: request.kind, sheets: [], tables: [] };
    const worker =
      request.kind === 'parquet'
        ? new Worker(new URL('./parquet-worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const finish = (facts: FileFacts) => {
      end();
      resolve(facts);
    };
    const onAbort = () => {
      end();
      reject(signal?.reason);
    };
    const timer = setTimeout(() => finish({ ...base, failure: 'too-slow' }), TIME_LIMIT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<FileFacts>) => finish(data);
    // The app may have been updated since this tab opened, or the browser is out of memory.
    worker.onerror = () => finish({ ...base, failure: 'unavailable' });
    worker.postMessage(request, [request.bytes.buffer]);
  });

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const getStrings = (codes: readonly string[], { hasLabels = true } = {}) => [
  ...new Set(
    codes.flatMap((code) =>
      findStrings(code).flatMap(({ text, isLabel }) => (isLabel && !hasLabels ? [] : [text]))
    )
  ),
];

interface ReadOptions {
  /** The first file, when this is a new one. */
  expected?: ExpectedFile;
  /** The sheets Python opened, once the code has run. */
  opened?: readonly string[];
  signal?: AbortSignal;
}

/** What is in a file, as far as the code that opens it cares. */
export const readFileFacts = async (
  attachment: ImageAttachment,
  codes: readonly string[],
  { opened, expected, signal }: ReadOptions = {}
): Promise<FileFacts> => {
  const bytes = decodeDataUrl(attachment.dataUrl);
  const hash = await crypto.subtle.digest('SHA-256', bytes).then(toHex, () => undefined);
  const strings = getStrings(codes);
  const { sheets = [], tables = [] } = expected ?? {};
  const request: ReadRequest = {
    kind: getKind(attachment),
    bytes,
    strings,
    isTouch: isTouchDevice(),
    ...(opened && { opened }),
    ...(expected && {
      wanted: tables,
      wantsAll:
        tables.length > 1 &&
        tables.length === sheets.length &&
        !tables.every(({ name }) => strings.includes(name)),
    }),
  };
  const reading = last.then(() => readInWorker(request, signal));
  last = reading.catch(() => undefined);
  return { ...(await reading), hash };
};

/** How many rows with something in them the code never read, as far as both are known. */
export const countSkipped = (
  { name, isPart, filledRows, lastRow }: TableFacts,
  sources: Watched['sources']
) => {
  const source = sources.find(({ sheet }) => !sheet || sheet === name);
  if (!source || isPart) return 0;
  const { rows, last: lastRead } = source;
  return Math.max(0, rows !== undefined ? filledRows - rows : lastRead ? lastRow - lastRead : 0);
};

const keepTable = (
  table: TableFacts,
  isUsed: (name: string) => boolean,
  sources: Watched['sources'],
  isLookedUp: (name: string) => boolean
): ExpectedTable => {
  const { name, at, rows, isPart, totals, repeats, columns } = table;
  const skipped = countSkipped(table, sources);
  return {
    name,
    at,
    rows,
    ...(isPart && { isPart }),
    ...(totals && { totals }),
    ...(repeats && { repeats }),
    ...(skipped && { skipped }),
    columns: columns.map(
      ({ name: column, type, blank, numbers, dates, odd, kinds, words, isUnique }) => ({
        name: column,
        type,
        blank,
        ...(isUsed(column) && { isUsed: true }),
        ...(isUnique && isLookedUp(column) && { isKey: true }),
        ...(numbers && { numbers }),
        ...(dates && { dates }),
        ...(odd && { odd }),
        ...(kinds !== undefined && { kinds }),
        ...(words && { words: words.slice(0, MAX_KEPT_WORDS) }),
      })
    ),
  };
};

/** What to keep of the first file. Named one by one, so nothing that is only shown comes along. */
export const toExpectedFile = (
  name: string,
  { type, hash, isOldText, sheets, tables }: FileFacts,
  isUsed: (name: string) => boolean,
  sources: Watched['sources'] = [],
  isLookedUp: (name: string) => boolean = () => false
): ExpectedFile => ({
  name,
  type,
  ...(hash && { hash }),
  ...(isOldText && { isOldText }),
  ...(type === 'xlsx' && sheets.length > 1 && { sheets: sheets.slice(0, MAX_SHEET_NAMES) }),
  tables: tables.map((table) => keepTable(table, isUsed, sources, isLookedUp)),
});
