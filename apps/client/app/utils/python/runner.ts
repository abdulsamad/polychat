import type { ImageAttachment, PythonProgress } from 'utils';

import { XLSX_MEDIA_TYPE } from '@/utils';
import manifest from './files.json';
import { safeName } from './chat-files';
import {
  MAX_CREATED_BYTES,
  MAX_CREATED_FILES,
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

export interface PythonRequest {
  /** The reply's chat. Compare's columns have none. */
  threadId?: string;
  replyId: string;
  files: Pick<ImageAttachment, 'name' | 'dataUrl'>[];
  code: string;
  /** Blocks before it in the same reply. They run first if it builds on them. */
  earlier?: string[];
  signal?: AbortSignal;
  onProgress: (progress: PythonProgress) => void;
}

export class PythonUnavailableError extends Error {}

type HostedFile = Pick<(typeof manifest.files)[number], 'name' | 'size' | 'sha256'>;

const usesExcel = (code: string) => /openpyxl|excel/i.test(code);

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Downloads Python's files, or reads them from the browser's cache, and checks each against its
 * hash: the host answers a missing file with the app's own page, which must not be run or kept.
 */
const downloadPython = async (
  list: readonly HostedFile[],
  signal: AbortSignal | undefined,
  onProgress: PythonRequest['onProgress']
): Promise<Record<string, ArrayBuffer>> => {
  const totalBytes = list.reduce((total, { size }) => total + size, 0);
  // Ends every download on Stop, a stall or a failure (AbortSignal.any is too new to rely on).
  const downloads = new AbortController();
  const stop = () => downloads.abort();
  signal?.addEventListener('abort', stop, { once: true });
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
    if (signal?.aborted) throw error;
    throw new PythonUnavailableError(
      "Python couldn't be downloaded. Check your connection, or reload the page, and try again."
    );
  } finally {
    clearTimeout(stallTimer);
    signal?.removeEventListener('abort', stop);
  }
};

const mediaTypes: Record<string, string> = {
  csv: 'text/csv',
  gif: 'image/gif',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  md: 'text/markdown',
  png: 'image/png',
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

const fromDataUrl = (dataUrl: string) =>
  Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0))
    .buffer;

const parseJson = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

const readInput = ({ name, dataUrl }: PythonRequest['files'][number]) => {
  try {
    return [{ name, bytes: fromDataUrl(dataUrl) }];
  } catch {
    return [];
  }
};

interface Session {
  createdBytes: number;
  hasExcel?: boolean;
  isClosed?: boolean;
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
const getMaxPlaces = () => (window.matchMedia('(pointer: coarse)').matches ? 1 : 2);
/** Sent again while a reply waits, or the wait would look like a reply that stopped arriving. */
const WAITING_REPEAT_MS = 60_000;

/** By reply, in the order they asked. */
const places = new Map<string, Place>();
/** A clean Python, started ahead for the open chat's next reply. */
let spare: Session | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let openThread: string | undefined;
/** One at a time, so two replies never download the same files together. */
let opening: Promise<unknown> = Promise.resolve();
/** Replies in that line. One finding it busy with the open chat's own Python isn't waiting a turn. */
let repliesOpening = 0;

const closeSession = (session: Session) => {
  if (session.isClosed) return;
  session.isClosed = true;
  if (spare === session) spare = undefined;
  session.sandbox.remove();
  session.onClose?.();
};

const openSession = (pythonFiles: Record<string, ArrayBuffer>) => {
  const opened: Session = {
    createdBytes: 0,
    sandbox: openPythonSandbox(pythonFiles, (data) => {
      if (opened.onMessage) opened.onMessage(data);
      // Between runs it has nothing to say, so it either broke or runs code it shouldn't.
      else closeSession(opened);
    }),
  };
  return opened;
};

const inOpeningOrder = <T>(open: () => Promise<T>) => {
  const opened = opening.then(open);
  opening = opened.catch(() => undefined);
  return opened;
};

const sayWaiting = (onProgress: PythonRequest['onProgress']) => {
  const say = () => onProgress({ phase: 'waiting' });
  say();
  const timer = setInterval(say, WAITING_REPEAT_MS);
  return () => clearInterval(timer);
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
  void inOpeningOrder(async () => {
    if (spare || places.size || openThread !== threadId) return;
    const pythonFiles = await downloadPython(manifest.files, undefined, () => undefined);
    if (openThread !== threadId) return;
    spare = openSession(pythonFiles);
    if (usedPackage) spare.sandbox.post({ type: 'warm', name: usedPackage });
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => spare && closeSession(spare), IDLE_LIMIT_MS);
  }).catch(() => undefined);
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
  const stopWaiting = repliesOpening ? sayWaiting(onProgress) : undefined;
  repliesOpening += 1;
  return inOpeningOrder(async () => {
    stopWaiting?.();
    checkHeld(place, signal);
    let session = spare;
    if (!session) {
      const pythonFiles = await downloadPython(manifest.files, signal, onProgress);
      checkHeld(place, signal);
      session = openSession(pythonFiles);
    }
    spare = undefined;
    clearTimeout(idleTimer);
    place.session = session;
    const inputs = files.flatMap(readInput);
    session.sandbox.post(
      { type: 'reply', files: inputs },
      inputs.map(({ bytes }) => bytes)
    );
    return session;
  }).finally(() => {
    repliesOpening -= 1;
  });
};

const run = async (place: Place, request: PythonRequest): Promise<PythonResult> => {
  const { code, earlier = [], signal, onProgress } = request;
  const allCode = [...earlier, code].join('\n');
  checkHeld(place, signal);
  const current = await getSession(place, request);
  checkHeld(place, signal);
  if (!current.hasExcel && usesExcel(allCode)) {
    const packages = await downloadPython(manifest.excelFiles, signal, () =>
      onProgress({ phase: 'starting' })
    ).catch((error) => {
      // Earlier blocks may not need to run at all.
      if (signal?.aborted || usesExcel(code)) throw error;
      return undefined;
    });
    checkHeld(place, signal);
    if (packages) {
      current.sandbox.post({ type: 'install', packages }, Object.values(packages));
      current.hasExcel = true;
    }
    if (current.isClosed) throw new PythonUnavailableError('Python was closed.');
  }
  onProgress({ phase: 'starting' });
  place.usedPackage = /\bpandas\b/.test(allCode)
    ? 'pandas'
    : (place.usedPackage ?? (/\bnumpy\b/.test(allCode) ? 'numpy' : undefined));

  return new Promise<PythonResult>((resolve, reject) => {
    const id = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    const settle = () => {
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
    const failToStart = () => {
      giveUp();
      reject(new PythonUnavailableError("Python couldn't start in this browser."));
    };
    timer = setTimeout(failToStart, START_LIMIT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    current.onClose = () => {
      settle();
      reject(new PythonUnavailableError('Python was closed.'));
    };
    const refuse = (error: string) => {
      giveUp();
      resolve({ error: `${error} Variables were cleared.` });
    };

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
        console.error('Python:', message.message);
        failToStart();
      } else if (message.type === 'misbehaved') {
        refuse('Stopped: the code sent more than a run may.');
      } else if (message.id !== id) {
        return;
      } else if (message.type === 'running') {
        // Once only, or the code could keep putting its own time limit off.
        if (isRunning) return;
        isRunning = true;
        onProgress({ phase: 'running' });
        clearTimeout(timer);
        timer = setTimeout(() => {
          refuse(`Stopped after ${RUN_LIMIT_MS / 1000} seconds, the limit for one run.`);
        }, RUN_LIMIT_MS);
      } else {
        const text = pythonOutputSchema.safeParse(parseJson(message.json));
        if (!text.success) {
          refuse('The result was too large or malformed to show.');
          return;
        }
        settle();
        const { output, error, charts, earlier: ran, earlierFailures } = text.data;
        // The worker keeps to this limit too, but the code could have sent the result itself.
        const created = message.files.filter(({ bytes }) => {
          if (current.createdBytes + bytes.byteLength > MAX_CREATED_BYTES) return false;
          current.createdBytes += bytes.byteLength;
          return true;
        });
        resolve({
          ...(output && { output }),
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
    current.sandbox.post({
      type: 'run',
      id,
      code,
      earlier,
      maxFiles: MAX_CREATED_FILES,
      maxFileBytes: Math.max(0, MAX_CREATED_BYTES - current.createdBytes),
    });
  });
};

export const runPython = (request: PythonRequest): Promise<PythonResult> => {
  const place = getPlace(request);
  const result = place.queue.then(() => run(place, request));
  place.queue = result.catch(() => undefined);
  return result;
};
