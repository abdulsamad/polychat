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
  /**
   * No file is kept once the app uses this share of the browser's space. As far as the browser says:
   * Chromium names a larger space than it gives, so `dropKeptFiles` is what chats rely on.
   */
  maxSpaceShare?: number;
  /**
   * How long after it was kept an unlisted file goes. A tab of an older version, still open, may
   * delete a newer one's files after that, which are then downloaded again.
   */
  unusedKeptMs?: number;
  /** A download ends when nothing arrives for this long, and a kept file that doesn't is given up. */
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

/** Goes up when kept files are to go, so that a download still running doesn't put any back. */
let generation = 0;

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
  let hasGivenUp = false;

  const hasRoomFor = async (size: number) => {
    const { usage = 0, quota } = (await navigator.storage?.estimate?.()) ?? {};
    // Some browsers can't tell.
    return !quota || usage + size < quota * maxSpaceShare;
  };

  /** Undefined when it isn't here, or is damaged. */
  const read = async (file: HostedFile) => {
    if (hasGivenUp) return undefined;
    try {
      await writing.get(file.sha256);
      const response = await (await caches.open(cacheName)).match(toKey(file));
      const bytes = await response?.arrayBuffer();
      // It answers after all, such as once a device wakes up.
      hasGivenUp = false;
      return bytes && (await isWhole(bytes, file)) ? bytes : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * Copies the bytes at once, so they can be handed on right after the call. `since` is the generation
   * its download began in.
   */
  const keep = (file: HostedFile, bytes: Uint8Array<ArrayBuffer>, since: number) => {
    if (hasGivenUp || since !== generation) return;
    const write = async () => {
      try {
        const response = new Response(bytes, { headers: { [KEPT_AT]: String(Date.now()) } });
        if (!(await hasRoomFor(file.size)) || since !== generation) return;
        const cache = await caches.open(cacheName);
        await cache.put(toKey(file), response);
        if (since !== generation) await cache.delete(toKey(file));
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

  /** For storage that doesn't answer: this page only downloads until it does. */
  const giveUp = () => {
    hasGivenUp = true;
  };

  return { read, keep, cleanUp, giveUp };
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
    const since = generation;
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
        keeper.keep(file, bytes, since);
        return bytes.buffer;
      }
      if (cache === 'reload') throw new Error(`${name} does not match its hash`);
      // A wrong copy may sit in the browser's own cache for as long as a right one would, so ask past
      // it once.
      loaded -= received;
      return download(file, 'reload');
    };

    /** Ends with the downloads, and doesn't wait for storage that never answers. */
    const readKept = (file: HostedFile) =>
      new Promise<ArrayBuffer | undefined>((resolve, reject) => {
        if (downloads.signal.aborted) return reject(downloads.signal.reason);
        const timer = setTimeout(() => {
          keeper.giveUp();
          resolve(undefined);
        }, stallMs);
        const end = () => {
          clearTimeout(timer);
          reject(downloads.signal.reason);
        };
        downloads.signal.addEventListener('abort', end, { once: true });
        void keeper
          .read(file)
          .then(resolve)
          .finally(() => {
            clearTimeout(timer);
            downloads.signal.removeEventListener('abort', end);
          });
      });

    try {
      const kept = new Map(
        await Promise.all(list.map(async (file) => [file, await readKept(file)] as const))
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

/** Saves wait for this in line, so it must end even if the storage never answers. */
const DROP_LIMIT_MS = 5_000;
let dropping: Promise<boolean> | undefined;

const drop = async () => {
  generation += 1;
  let hadFiles = false;
  try {
    for (const name of Object.keys(storedCaches) as CacheName[]) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      // One by one: Chromium keeps the space of a deleted cache while any page still has it open.
      const deleted = await Promise.all(keys.map((key) => cache.delete(key)));
      await caches.delete(name);
      hadFiles ||= deleted.includes(true);
    }
  } catch {
    // Nothing to give back, or not all of it.
  }
  return hadFiles;
};

/** Gives back the space of all kept files, of every kind. False when there were none. */
export const dropKeptFiles = () => {
  if (dropping) return dropping;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), DROP_LIMIT_MS);
  });
  dropping = Promise.race([drop(), limit]).finally(() => {
    clearTimeout(timer);
    dropping = undefined;
  });
  return dropping;
};
