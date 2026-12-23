import type { ImageAttachment, PythonProgress } from 'utils';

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

/** How long one piece of code may run, once Python and its packages are ready. */
export const RUN_LIMIT_MS = 60_000;
/** Starting Python and importing pandas. Firefox needs most of a minute on a busy machine. */
const START_LIMIT_MS = 4 * 60_000;
/** Python waits this long for the chat's next reply, then gives its memory back. */
const IDLE_LIMIT_MS = 10 * 60_000;
/** A download that receives nothing for this long has stalled. */
const DOWNLOAD_STALL_MS = 30_000;

export interface PythonRequest {
  threadId: string;
  /** Code with the same reply id shares its variables; a new reply gets a Python of its own. */
  replyId: string;
  /** Files the code can open by name. */
  files: Pick<ImageAttachment, 'name' | 'dataUrl'>[];
  code: string;
  signal?: AbortSignal;
  onProgress: (progress: PythonProgress) => void;
}

/** Python could not start, which is not the code's fault. The message is for the person. */
export class PythonUnavailableError extends Error {}

const totalBytes = manifest.files.reduce((total, { size }) => total + size, 0);

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Downloads Python's files, or reads them from the browser's cache, and checks each against its
 * hash: the host answers a missing file with the app's own page, which must not be run or kept.
 */
const downloadPython = async (
  signal: AbortSignal | undefined,
  onProgress: PythonRequest['onProgress']
): Promise<Record<string, ArrayBuffer>> => {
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
    { name, size, sha256 }: (typeof manifest.files)[number],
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
      manifest.files.map(async (file) => [file.name, await download(file)] as const)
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

/** A file as bytes, or nothing if an imported chat holds one that can't be read. */
const readInput = ({ name, dataUrl }: PythonRequest['files'][number]) => {
  try {
    return [{ name, bytes: fromDataUrl(dataUrl) }];
  } catch {
    return [];
  }
};

interface Session {
  threadId: string;
  /** Unset while it waits, unused, for the chat's next reply. */
  replyId?: string;
  /** What the reply's files have used of their limit. */
  createdBytes: number;
  /** The package its code used, to have ready for the next reply. */
  usedPackage?: string;
  sandbox: PythonSandbox;
  /** Takes the sandbox's messages while code runs. */
  onMessage?: (data: unknown) => void;
  onClose?: () => void;
}

let session: Session | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();
/** The chat on screen, the only one worth keeping Python ready for. */
let openThread: string | undefined;

const closeSession = () => {
  clearTimeout(idleTimer);
  const closing = session;
  session = undefined;
  closing?.sandbox.remove();
  closing?.onClose?.();
};

const restartIdleTimer = () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(closeSession, IDLE_LIMIT_MS);
};

const openSession = (threadId: string, pythonFiles: Record<string, ArrayBuffer>) => {
  const opened: Session = {
    threadId,
    createdBytes: 0,
    sandbox: openPythonSandbox(pythonFiles, (data) => {
      if (opened.onMessage) opened.onMessage(data);
      // Between runs it has nothing to say, so it either broke or runs code it shouldn't.
      else if (session === opened) closeSession();
    }),
  };
  session = opened;
  return opened;
};

/** Starts Python ahead of the chat's next reply, which would otherwise wait for it. */
const prepare = (threadId: string, usedPackage?: string) => {
  const isWanted = () => !session && openThread === threadId;
  queue = queue
    .then(async () => {
      if (!isWanted()) return;
      const pythonFiles = await downloadPython(undefined, () => undefined);
      if (!isWanted()) return;
      const { sandbox } = openSession(threadId, pythonFiles);
      if (usedPackage) sandbox.post({ type: 'warm', name: usedPackage });
      restartIdleTimer();
    })
    .catch(() => undefined);
};

/**
 * Call when a reply ends or another chat opens. A reply's Python closes with it: its code may have
 * come from a hostile file, and could otherwise keep running or change what later replies compute.
 * A clean one is started for the open chat's next reply.
 */
export const settlePython = (activeReplyId?: string, openThreadId?: string) => {
  openThread = openThreadId;
  if (!session) return;
  const { threadId, replyId, usedPackage } = session;
  if (replyId ? replyId === activeReplyId : threadId === openThreadId) return;
  closeSession();
  if (replyId && threadId === openThreadId) prepare(threadId, usedPackage);
};

const run = async ({
  threadId,
  replyId,
  files,
  code,
  signal,
  onProgress,
}: PythonRequest): Promise<PythonResult> => {
  signal?.throwIfAborted();
  if (session?.replyId && session.replyId !== replyId) closeSession();

  let current = session;
  if (!current) {
    const pythonFiles = await downloadPython(signal, onProgress);
    signal?.throwIfAborted();
    current = openSession(threadId, pythonFiles);
  }
  onProgress({ phase: 'starting' });

  if (!current.replyId) {
    const inputs = files.flatMap(readInput);
    current.sandbox.post(
      { type: 'reply', files: inputs },
      inputs.map(({ bytes }) => bytes)
    );
    current.replyId = replyId;
  }
  current.usedPackage = /\bpandas\b/.test(code)
    ? 'pandas'
    : (current.usedPackage ?? (/\bnumpy\b/.test(code) ? 'numpy' : undefined));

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
      closeSession();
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
    /** Whatever sent this is not to be trusted with another run. */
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
        const { output, error, charts } = text.data;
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
      maxFiles: MAX_CREATED_FILES,
      maxFileBytes: Math.max(0, MAX_CREATED_BYTES - current.createdBytes),
    });
  });
};

/** Runs one piece of code. Models can ask for several at once, so each waits for the last. */
export const runPython = (request: PythonRequest): Promise<PythonResult> => {
  const result = queue.then(async () => {
    clearTimeout(idleTimer);
    try {
      return await run(request);
    } finally {
      restartIdleTimer();
    }
  });
  queue = result.catch(() => undefined);
  return result;
};
