import { storedCaches } from '@/utils/storage-keys';

/**
 * Large files this site hosts, such as Python's: downloaded once something needs them, checked, and
 * kept in this browser under their SHA-256. So an update downloads only what changed, and they work
 * offline. They share the browser's space with the chats, which come first: these can be downloaded
 * again.
 *
 * For a new kind, name its cache in `storedCaches` and call `createHostedFiles`.
 */
export interface HostedFile {
  name: string;
  size: number;
  sha256: string;
}
type CacheName = keyof typeof storedCaches;

interface Options {
  cacheName: CacheName;
  getUrl: (file: HostedFile) => string;
  /** Every file this version of the app may ask for. Kept ones that aren't among them go. */
  files: readonly HostedFile[];
  /** No file is kept once the app uses this share of the browser's space. */
  maxSpaceShare?: number;
  /** Long enough that a tab with another version, still open, deletes nothing that is in use. */
  unusedKeptMs?: number;
  /** A download ends when nothing arrives for this long. */
  stallMs?: number;
}

interface GetOptions {
  signals?: readonly (AbortSignal | undefined)[];
  /** Only of what is downloaded. Never called when all files are kept here. */
  onProgress?: (loaded: number, total: number) => void;
  /** Says nothing of a download until it has taken this long: the browser's own cache may have it. */
  quietMs?: number;
}

const KEPT_AT = 'X-Kept-At';
const DAY_MS = 24 * 60 * 60 * 1000;
const PROGRESS_EVERY_MS = 100;

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

const isWhole = async (bytes: BufferSource, { size, sha256 }: HostedFile) =>
  bytes.byteLength === size && toHex(await crypto.subtle.digest('SHA-256', bytes)) === sha256;

/** Where files are kept. Any step may fail, as in some private windows: then they only download. */
const createKeeper = ({
  cacheName,
  files,
  maxSpaceShare = 0.5,
  unusedKeptMs = DAY_MS,
}: Options) => {
  /** Never fetched. By content, since an address may stay the same when its file changes. */
  const toKey = ({ sha256 }: HostedFile) => `/kept/${cacheName}/${sha256}`;
  /** Being written, which something else may ask for already. */
  const writing = new Map<string, Promise<void>>();
  let hasCleanedUp = false;

  const hasRoomFor = async (size: number) => {
    const { usage = 0, quota } = (await navigator.storage?.estimate?.()) ?? {};
    // Some browsers can't tell.
    return !quota || usage + size < quota * maxSpaceShare;
  };

  /** Undefined when it isn't here, or is damaged. */
  const read = async (file: HostedFile) => {
    try {
      await writing.get(file.sha256);
      const response = await (await caches.open(cacheName)).match(toKey(file));
      const bytes = await response?.arrayBuffer();
      return bytes && (await isWhole(bytes, file)) ? bytes : undefined;
    } catch {
      return undefined;
    }
  };

  /** Copies the bytes at once, so they can be handed on right after the call. */
  const keep = (file: HostedFile, bytes: Uint8Array<ArrayBuffer>) => {
    const response = new Response(bytes, { headers: { [KEPT_AT]: String(Date.now()) } });
    const write = async () => {
      try {
        if (await hasRoomFor(file.size)) {
          await (await caches.open(cacheName)).put(toKey(file), response);
        }
      } catch {
        // It is downloaded again next time.
      }
    };
    const done = write().finally(() => writing.delete(file.sha256));
    writing.set(file.sha256, done);
  };

  /** Once a page, and only when some are used. */
  const cleanUp = async () => {
    if (hasCleanedUp) return;
    hasCleanedUp = true;
    try {
      const known = new Set(files.map(({ sha256 }) => sha256));
      const cache = await caches.open(cacheName);
      for (const request of await cache.keys()) {
        if (known.has(request.url.split('/').pop() ?? '')) continue;
        const keptAt = Number((await cache.match(request))?.headers.get(KEPT_AT));
        if (Date.now() - keptAt > unusedKeptMs) await cache.delete(request);
      }
    } catch {
      // The next page tries again.
    }
  };

  return { read, keep, cleanUp };
};

export const createHostedFiles = (options: Options) => {
  const { getUrl, stallMs = 30_000 } = options;
  const keeper = createKeeper(options);

  /**
   * The files by name, kept ones without a download. Each is checked against its hash: the host answers
   * a missing file with the app's own page, which must not be used or kept. Fails as a whole.
   */
  const get = async (
    list: readonly HostedFile[],
    { signals = [], onProgress, quietMs = 0 }: GetOptions = {}
  ): Promise<Record<string, ArrayBuffer>> => {
    // Ends every download on Stop, a stall or a failure (AbortSignal.any is too new to rely on).
    const downloads = new AbortController();
    const stop = () => downloads.abort();
    signals.forEach((signal) => signal?.addEventListener('abort', stop, { once: true }));
    if (signals.some((signal) => signal?.aborted)) stop();
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let isQuiet = quietMs > 0;
    let total = 0;
    let loaded = 0;
    let reportedAt = -Infinity;
    const report = (bytes: number) => {
      loaded += bytes;
      clearTimeout(stallTimer);
      stallTimer = setTimeout(stop, stallMs);
      const now = performance.now();
      if (isQuiet || now - reportedAt < PROGRESS_EVERY_MS) return;
      reportedAt = now;
      onProgress?.(Math.min(loaded, total), total);
    };

    const download = async (
      file: HostedFile,
      cache: RequestCache = 'default'
    ): Promise<ArrayBuffer> => {
      const { name, size } = file;
      const response = await fetch(getUrl(file), { cache, signal: downloads.signal });
      if (!response.ok || !response.body) throw new Error(`${name}: ${response.status}`);
      const bytes = new Uint8Array(size);
      let received = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (received + value.length <= size) bytes.set(value, received);
        received += value.length;
        report(value.length);
      }
      if (received === size && (await isWhole(bytes, file))) {
        keeper.keep(file, bytes);
        return bytes.buffer;
      }
      if (cache === 'reload') throw new Error(`${name} does not match its hash`);
      // A wrong copy may sit in the browser's own cache for as long as a right one would, so ask past
      // it once.
      loaded -= received;
      return download(file, 'reload');
    };

    try {
      const kept = new Map(
        await Promise.all(list.map(async (file) => [file, await keeper.read(file)] as const))
      );
      downloads.signal.throwIfAborted();
      total = list.reduce((sum, file) => sum + (kept.get(file) ? 0 : file.size), 0);
      if (total) {
        report(0);
        // Also when nothing has arrived by then.
        quietTimer = setTimeout(() => {
          isQuiet = false;
          report(0);
        }, quietMs);
      }
      const files = await Promise.all(
        list.map(async (file) => [file.name, kept.get(file) ?? (await download(file))] as const)
      );
      void keeper.cleanUp();
      return Object.fromEntries(files);
    } catch (error) {
      stop();
      throw error;
    } finally {
      clearTimeout(stallTimer);
      clearTimeout(quietTimer);
      signals.forEach((signal) => signal?.removeEventListener('abort', stop));
    }
  };

  return { get };
};

/** Gives back the space of all kept files, of every kind. False when there were none. */
export const dropKeptFiles = async () => {
  try {
    const names = Object.keys(storedCaches) as CacheName[];
    return (await Promise.all(names.map((name) => caches.delete(name)))).includes(true);
  } catch {
    return false;
  }
};
