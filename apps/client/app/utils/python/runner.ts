import type { PythonProgress } from 'utils';

import {
  DOCX_MEDIA_TYPE,
  isTouchDevice,
  PARQUET_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { withFile } from '@/utils/stored-files';
import manifest from './files.json';
import { getTextBeside, safeName, type PythonFile } from './chat-files';
import {
  describeLibraries,
  findPythonLibraries,
  pythonFonts,
  type PythonLibrary,
} from './libraries';
import {
  CLEARED_NOTE,
  MAX_CREATED_BYTES,
  MAX_CREATED_FILES,
  PythonLibraryError,
  pythonOutputSchema,
  sandboxMessageSchema,
  type PythonResult,
} from './results';
import { openPythonSandbox, type PythonSandbox } from './sandbox';

export const RUN_LIMIT_MS = 60_000;
/** Starting Python and importing pandas. Firefox needs most of a minute on a busy machine. */
const START_LIMIT_MS = 4 * 60_000;
const IDLE_LIMIT_MS = 10 * 60_000;
const DOWNLOAD_STALL_MS = 30_000;
/** Files the browser already has load sooner than this, and aren't called a download. */
const CACHED_LOAD_MS = 400;
/** The same for files this page already got, unless the browser has dropped them since. */
const REFETCH_MS = 3_000;
/** Smaller ones load at once, so they aren't worth naming. */
const LARGE_LIBRARY_BYTES = 1e6;
const CANNOT_START = "Python couldn't start in this browser.";

export interface PythonRequest {
  /** The reply's chat. Compare's columns have none. */
  threadId?: string;
  replyId: string;
  files: PythonFile[];
  code: string;
  /** Blocks before it in the same reply. They run first if it builds on them. */
  earlier?: string[];
  signal?: AbortSignal;
  onProgress: (progress: PythonProgress) => void;
}

export class PythonUnavailableError extends Error {}

type HostedFile = Pick<(typeof manifest.files)[number], 'name' | 'size' | 'sha256'>;

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Downloads Python's files, or reads them from the browser's cache, and checks each against its
 * hash: the host answers a missing file with the app's own page, which must not be run or kept.
 */
const downloadPython = async (
  list: readonly HostedFile[],
  signals: readonly (AbortSignal | undefined)[],
  onProgress: PythonRequest['onProgress']
): Promise<Record<string, ArrayBuffer>> => {
  const totalBytes = list.reduce((total, { size }) => total + size, 0);
  // Ends every download on Stop, a stall or a failure (AbortSignal.any is too new to rely on).
  const downloads = new AbortController();
  const stop = () => downloads.abort();
  signals.forEach((signal) => signal?.addEventListener('abort', stop, { once: true }));
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  let loaded = 0;
  let reportedAt = 0;
  const report = (bytes: number) => {
    loaded += bytes;
    clearTimeout(stallTimer);
    stallTimer = setTimeout(stop, DOWNLOAD_STALL_MS);
    const now = performance.now();
    if (now - reportedAt < 100) return;
    reportedAt = now;
    onProgress({ phase: 'downloading', loaded: Math.min(loaded, totalBytes), total: totalBytes });
  };

  const download = async (
    { name, size, sha256 }: HostedFile,
    cache: RequestCache = 'default'
  ): Promise<ArrayBuffer> => {
    const response = await fetch(`/python/${manifest.version}/${name}`, {
      cache,
      signal: downloads.signal,
    });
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
    if (received === size && toHex(await crypto.subtle.digest('SHA-256', bytes)) === sha256) {
      return bytes.buffer;
    }
    if (cache === 'reload') throw new Error(`${name} does not match its hash`);
    // A wrong copy may sit in the cache for as long as a right one would, so ask past it once.
    loaded -= received;
    return download({ name, size, sha256 }, 'reload');
  };

  try {
    report(0);
    const files = await Promise.all(
      list.map(async (file) => [file.name, await download(file)] as const)
    );
    return Object.fromEntries(files);
  } catch (error) {
    stop();
    if (signals.some((signal) => signal?.aborted)) throw error;
    throw new PythonUnavailableError(
      "Python couldn't be downloaded. Check your connection, or reload the page, and try again."
    );
  } finally {
    clearTimeout(stallTimer);
    signals.forEach((signal) => signal?.removeEventListener('abort', stop));
  }
};

const mediaTypes: Record<string, string> = {
  csv: 'text/csv',
  docx: DOCX_MEDIA_TYPE,
  gif: 'image/gif',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  md: 'text/markdown',
  parquet: PARQUET_MEDIA_TYPE,
  pdf: 'application/pdf',
  png: 'image/png',
  pptx: PPTX_MEDIA_TYPE,
  svg: 'image/svg+xml',
  txt: 'text/plain',
  webp: 'image/webp',
  xlsx: XLSX_MEDIA_TYPE,
};

const getMediaType = (name: string) =>
  mediaTypes[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

const toBase64 = (bytes: ArrayBuffer) => {
  const view = new Uint8Array(bytes);
  let binary = '';
  // In pieces: spreading a whole file into one call would overflow the stack.
  for (let at = 0; at < view.length; at += 0x8000) {
    binary += String.fromCharCode(...view.subarray(at, at + 0x8000));
  }
  return btoa(binary);
};

const parseJson = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

const readInput = async ({ name, ...given }: PythonRequest['files'][number]) => {
  try {
    const { dataUrl } = await withFile({ id: name, name, mediaType: 'text/plain', ...given });
    const file = { name, bytes: decodeDataUrl(dataUrl).buffer };
    const beside = await getTextBeside({ name, dataUrl });
    if (!beside) return [file];
    const text = new TextEncoder().encode(beside.text).buffer;
    return [file, { name: beside.name, bytes: text }];
  } catch {
    return [];
  }
};

interface Session {
  createdBytes: number;
  /** Library files it has, by name. */
  libraryFiles: Set<string>;
  /** The last ones it was given, as they are named to people. */
  library?: string;
  isClosed?: boolean;
  /** Ends its library downloads with it. */
  closing: AbortController;
  /** Why it closed, if it broke before or between runs. */
  failure?: Error;
  sandbox: PythonSandbox;
  onMessage?: (data: unknown) => void;
  onClose?: () => void;
}

/** A reply's hold on Python, from its first run until it ends. Its variables live that long. */
interface Place {
  threadId?: string;
  isIn: boolean;
  isEnded?: boolean;
  enter: () => void;
  /** Runs go one at a time, and the first waits for the place itself. */
  queue: Promise<unknown>;
  session?: Session;
  usedPackage?: string;
}

/** Each Python takes a few hundred MB, so Compare's columns take turns, and phones hold one. */
const getMaxPlaces = () => (isTouchDevice() ? 1 : 2);
/** Sent again while a reply waits, or the wait would look like a reply that stopped arriving. */
const WAITING_REPEAT_MS = 60_000;

/** By reply, in the order they asked. */
const places = new Map<string, Place>();
/**
 * A clean Python, started ahead for the open chat's next reply. It gets no libraries: unpacking
 * those would hold up a reply that doesn't use them.
 */
let spare: Session | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let openThread: string | undefined;
const closeSession = (session: Session) => {
  if (session.isClosed) return;
  session.isClosed = true;
  if (spare === session) spare = undefined;
  session.closing.abort();
  session.sandbox.remove();
  session.onClose?.();
};

const toFailure = ({ library }: Session, { step, message }: { step: string; message: string }) => {
  console.error('Python:', message);
  return step === 'install' && library
    ? new PythonLibraryError(`${library} couldn't be loaded on this device.`)
    : new PythonUnavailableError(CANNOT_START);
};

const openSession = (pythonFiles: Record<string, ArrayBuffer>) => {
  const opened: Session = {
    createdBytes: 0,
    libraryFiles: new Set(),
    closing: new AbortController(),
    sandbox: openPythonSandbox(pythonFiles, (data) => {
      if (opened.onMessage) opened.onMessage(data);
      // Between runs it has nothing to say, so it either broke or runs code it shouldn't.
      else {
        const message = sandboxMessageSchema.safeParse(data).data;
        if (message?.type === 'failed') opened.failure = toFailure(opened, message);
        closeSession(opened);
      }
    }),
  };
  return opened;
};

const sayWaiting = (onProgress: PythonRequest['onProgress']) => {
  const say = () => onProgress({ phase: 'waiting' });
  say();
  const timer = setInterval(say, WAITING_REPEAT_MS);
  return () => clearInterval(timer);
};

/** One at a time, so two replies never download the same files together. */
const createLine = () => {
  let last: Promise<unknown> = Promise.resolve();
  let replies = 0;
  const join = <T>(task: () => Promise<T>) => {
    const done = last.then(task);
    last = done.catch(() => undefined);
    return done;
  };
  /** Says it waits only behind other replies, not behind the open chat's own Python. */
  const joinAsReply = <T>(onProgress: PythonRequest['onProgress'], task: () => Promise<T>) => {
    const stopWaiting = replies ? sayWaiting(onProgress) : undefined;
    replies += 1;
    return join(() => {
      stopWaiting?.();
      return task();
    }).finally(() => {
      replies -= 1;
    });
  };
  return { join, joinAsReply };
};

const openings = createLine();
/** Apart from the openings: these are large, and most code needs none. */
const libraryDownloads = createLine();
/** Got by this page already, so getting them again only reads the browser's cache. */
const cachedFiles = new Set<string>();

const getMissingFiles = ({ libraryFiles }: Session, names: readonly PythonLibrary[]) => {
  const wanted = new Set(names.flatMap((name) => manifest.libraries[name]));
  return manifest.libraryFiles.filter(({ name }) => wanted.has(name) && !libraryFiles.has(name));
};

/** Until this has passed, files the browser already has are not called a download. */
const getQuietMs = (list: readonly HostedFile[]) =>
  list.every(({ name }) => cachedFiles.has(name)) ? REFETCH_MS : CACHED_LOAD_MS;

const addLibraries = async (
  session: Session,
  names: readonly PythonLibrary[],
  signal: AbortSignal | undefined,
  onProgress: PythonRequest['onProgress']
) => {
  const missing = getMissingFiles(session, names);
  if (!missing.length || session.isClosed) return undefined;
  const library = describeLibraries(
    names.filter((name) => getMissingFiles(session, [name]).length)
  );
  const isLarge = missing.reduce((total, { size }) => total + size, 0) > LARGE_LIBRARY_BYTES;
  const shownLibrary = isLarge ? library : undefined;
  const quietMs = getQuietMs(missing);
  const startedAt = performance.now();
  const signals = [signal, session.closing.signal];
  const packages = await downloadPython(missing, signals, (progress) => {
    const isShown =
      isLarge && progress.phase === 'downloading' && performance.now() - startedAt > quietMs;
    onProgress(isShown ? { ...progress, library } : { phase: 'starting', library: shownLibrary });
  }).catch((error) => {
    if (session.isClosed) return undefined;
    if (signal?.aborted) throw error;
    throw new PythonLibraryError(
      `${library} couldn't be downloaded, so the code didn't run. Check your connection, or reload the page, and try again.`
    );
  });
  if (!packages || session.isClosed) return undefined;
  session.library = library;
  session.sandbox.post({ type: 'install', packages }, Object.values(packages));
  for (const { name } of missing) {
    session.libraryFiles.add(name);
    cachedFiles.add(name);
  }
  return shownLibrary;
};

/** Hands a run the font it waits for, or word that it can't have it: a PDF comes out without one. */
const addFont = async (
  session: Session,
  name: string,
  signal: AbortSignal | undefined,
  onProgress: PythonRequest['onProgress']
) => {
  if (session.isClosed || signal?.aborted) return;
  const list = manifest.libraryFiles.filter((file) => file.name === name);
  const quietMs = getQuietMs(list);
  const startedAt = performance.now();
  const files = await downloadPython(list, [signal, session.closing.signal], (progress) => {
    if (progress.phase === 'downloading' && performance.now() - startedAt > quietMs) {
      onProgress({ ...progress, library: `${pythonFonts[name]} for the PDF` });
    }
  }).catch(() => undefined);
  if (session.isClosed || signal?.aborted) return;
  if (files) cachedFiles.add(name);
  const bytes = files?.[name];
  session.sandbox.post({ type: 'font', name, bytes }, bytes && [bytes]);
};

const admit = () => {
  const all = [...places.values()];
  const room = getMaxPlaces() - all.filter(({ isIn }) => isIn).length;
  all
    .filter(({ isIn }) => !isIn)
    .slice(0, Math.max(0, room))
    .forEach((place) => {
      place.isIn = true;
      place.enter();
    });
};

const getPlace = ({ replyId, threadId, onProgress }: PythonRequest) => {
  const held = places.get(replyId);
  if (held) return held;
  let enter = () => {};
  const queue = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const place: Place = { threadId, isIn: false, enter, queue };
  places.set(replyId, place);
  admit();
  if (!place.isIn) {
    const stopWaiting = sayWaiting(onProgress);
    place.enter = () => {
      stopWaiting();
      enter();
    };
  }
  return place;
};

const prepare = (threadId: string, usedPackage?: string) => {
  void openings
    .join(async () => {
      if (spare || places.size || openThread !== threadId) return;
      const pythonFiles = await downloadPython(manifest.files, [], () => undefined);
      if (openThread !== threadId) return;
      spare = openSession(pythonFiles);
      if (usedPackage) spare.sandbox.post({ type: 'warm', name: usedPackage });
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => spare && closeSession(spare), IDLE_LIMIT_MS);
    })
    .catch(() => undefined);
};

/** Which chat is open, if any: only its follow-ups get a Python started ahead. */
export const setPythonChat = (threadId?: string) => {
  if (threadId === openThread) return;
  openThread = threadId;
  if (spare) closeSession(spare);
};

/**
 * Closes a reply's Python with the reply: its code may have come from a hostile file, and could
 * otherwise keep running or change what later replies compute.
 */
export const endPythonReply = (replyId: string) => {
  const place = places.get(replyId);
  if (!place) return;
  places.delete(replyId);
  place.isEnded = true;
  place.enter();
  const { session, threadId, usedPackage } = place;
  const wasOpen = session && !session.isClosed;
  if (session) closeSession(session);
  admit();
  if (wasOpen && threadId && threadId === openThread) prepare(threadId, usedPackage);
};

const checkHeld = (place: Place, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  if (place.isEnded) throw new PythonUnavailableError('Python was closed.');
};

const getSession = async (place: Place, { files, signal, onProgress }: PythonRequest) => {
  if (place.session && !place.session.isClosed) return place.session;
  return openings.joinAsReply(onProgress, async () => {
    const inputs = (await Promise.all(files.map(readInput))).flat();
    checkHeld(place, signal);
    let session = spare;
    if (!session) {
      const pythonFiles = await downloadPython(manifest.files, [signal], onProgress);
      checkHeld(place, signal);
      session = openSession(pythonFiles);
    }
    spare = undefined;
    clearTimeout(idleTimer);
    place.session = session;
    session.sandbox.post(
      { type: 'reply', files: inputs },
      inputs.map(({ bytes }) => bytes)
    );
    return session;
  });
};

const run = async (place: Place, request: PythonRequest): Promise<PythonResult> => {
  const { code, earlier = [], signal, onProgress } = request;
  const allCode = [...earlier, code].join('\n');
  checkHeld(place, signal);
  const current = await getSession(place, request);
  checkHeld(place, signal);
  /** What this run loads, which can take most of its start on a slow device. */
  let library: string | undefined;
  const provide = async (names: PythonLibrary[]) => {
    if (getMissingFiles(current, names).length) {
      await libraryDownloads.joinAsReply(onProgress, async () => {
        checkHeld(place, signal);
        library = await addLibraries(current, names, signal, onProgress);
      });
    }
    checkHeld(place, signal);
    if (current.isClosed) {
      throw current.failure ?? new PythonUnavailableError('Python was closed.');
    }
  };
  await provide(findPythonLibraries(code));
  // One by one: a string left open in one block would hide the next one's imports.
  const earlierLibraries = [...new Set(earlier.flatMap(findPythonLibraries))];
  let lacksEarlierLibraries = getMissingFiles(current, earlierLibraries).length > 0;
  onProgress({ phase: 'starting', library });
  place.usedPackage = /\bpandas\b/.test(allCode)
    ? 'pandas'
    : (place.usedPackage ?? (/\bnumpy\b/.test(allCode) ? 'numpy' : undefined));

  return new Promise<PythonResult>((resolve, reject) => {
    const id = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    let endsAt = 0;
    const setLimit = (ms: number, onEnd: () => void) => {
      clearTimeout(timer);
      endsAt = performance.now() + ms;
      timer = setTimeout(onEnd, ms);
    };
    let isSettled = false;
    const settle = () => {
      isSettled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      current.onMessage = undefined;
      current.onClose = undefined;
    };
    /** Code can't be interrupted from outside, so stopping it takes Python down with it. */
    const giveUp = () => {
      settle();
      closeSession(current);
    };
    const onAbort = () => {
      giveUp();
      reject(signal?.reason);
    };
    const failToStart = (error: Error) => {
      giveUp();
      reject(error);
    };
    const start = () => {
      setLimit(START_LIMIT_MS, () =>
        failToStart(
          new PythonUnavailableError(
            library ? `${library} took too long to load on this device. Try again.` : CANNOT_START
          )
        )
      );
      current.sandbox.post({
        type: 'run',
        id,
        code,
        earlier,
        lacksEarlierLibraries,
        maxFiles: MAX_CREATED_FILES,
        maxTotalBytes: MAX_CREATED_BYTES,
        maxFileBytes: Math.max(0, MAX_CREATED_BYTES - current.createdBytes),
      });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    current.onClose = () => {
      settle();
      reject(new PythonUnavailableError('Python was closed.'));
    };
    const refuse = (error: string) => {
      giveUp();
      resolve({ error: `${error} ${CLEARED_NOTE}` });
    };

    const endAtLimit = () =>
      refuse(`Stopped after ${RUN_LIMIT_MS / 1000} seconds, the limit for one run.`);
    /** Once each, or the code could keep putting its own time limit off by asking. */
    const askedFonts = new Set<string>();
    let isRunning = false;
    current.onMessage = (data) => {
      const parsed = sandboxMessageSchema.safeParse(data);
      if (!parsed.success) {
        // The app's own side always sends what fits, so this came from the code.
        refuse('The result was too large or malformed to show.');
        return;
      }
      const message = parsed.data;
      if (message.type === 'failed') {
        failToStart(toFailure(current, message));
      } else if (message.type === 'misbehaved') {
        refuse('Stopped: the code sent more than a run may.');
      } else if (message.id !== id) {
        return;
      } else if (message.type === 'needs-earlier') {
        // Asked first: most blocks stand alone, and these downloads are large.
        if (!lacksEarlierLibraries || isRunning) return;
        lacksEarlierLibraries = false;
        clearTimeout(timer);
        provide(earlierLibraries).then(
          () => {
            onProgress({ phase: 'starting', library });
            start();
          },
          (error) => {
            settle();
            reject(error);
          }
        );
      } else if (message.type === 'running') {
        // Once only, or the code could keep putting its own time limit off.
        if (isRunning) return;
        isRunning = true;
        onProgress({ phase: 'running' });
        setLimit(RUN_LIMIT_MS, endAtLimit);
      } else if (message.type === 'needs-font') {
        const { font } = message;
        if (!isRunning || !Object.hasOwn(pythonFonts, font) || askedFonts.has(font)) return;
        askedFonts.add(font);
        const left = endsAt - performance.now();
        clearTimeout(timer);
        /** Code can end its run without waiting for the font. */
        const report = (progress: PythonProgress) => {
          if (!isSettled) onProgress(progress);
        };
        void libraryDownloads
          .joinAsReply(report, () => addFont(current, font, signal, report))
          .then(() => {
            if (isSettled) return;
            onProgress({ phase: 'running' });
            setLimit(left, endAtLimit);
          });
      } else {
        const text = pythonOutputSchema.safeParse(parseJson(message.json));
        if (!text.success) {
          refuse('The result was too large or malformed to show.');
          return;
        }
        settle();
        const { output, note, error, charts, earlier: ran, earlierFailures } = text.data;
        // The worker keeps to this limit too, but the code could have sent the result itself.
        const created = message.files.filter(({ bytes }) => {
          if (current.createdBytes + bytes.byteLength > MAX_CREATED_BYTES) return false;
          current.createdBytes += bytes.byteLength;
          return true;
        });
        resolve({
          ...(output && { output }),
          ...(note && { note }),
          ...(error && { error }),
          ...(charts.length && { charts }),
          ...(ran && { earlier: ran }),
          ...(earlierFailures.length && { earlierFailures }),
          ...(created.length && {
            files: created.map(({ name, bytes }) => ({
              name: safeName(name),
              mediaType: getMediaType(name),
              base64: toBase64(bytes),
            })),
          }),
        });
      }
    };
    start();
  });
};

export const runPython = (request: PythonRequest): Promise<PythonResult> => {
  const place = getPlace(request);
  const result = place.queue.then(() => run(place, request));
  place.queue = result.catch(() => undefined);
  return result;
};
