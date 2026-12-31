import type { LanguageGuess } from './language-finder';
import { readPack, type VoicePack } from './packs';
import type { SpeechReply, SpeechRequest } from './worker';

export interface Recording {
  hear: (samples: Float32Array<ArrayBuffer>) => void;
  /** No more sound comes. `onFinished` follows. */
  finish: () => void;
  /** Nothing more is wanted of it. */
  drop: () => void;
}

interface RecordingOptions {
  /** `seconds` is how much of the recording this text covers. */
  onHeard: (text: string, seconds: number) => void;
  onFinished: (text: string) => void;
  onFailed: () => void;
}

/** A loaded model takes about 120 MB of memory, so it goes when it wasn't used for this long. */
const IDLE_LIMIT_MS = 2 * 60_000;

/** Reading a pack and starting it. A slow phone needs a few seconds. */
const TRY_LIMIT_MS = 60_000;

const createRecognizer = (pack: VoicePack, onClose: () => void) => {
  const recordings = new Map<number, RecordingOptions>();
  const guesses = new Map<number, (guess?: LanguageGuess) => void>();
  let lastId = 0;
  let isClosed = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let worker: Worker | undefined;
  let endLoading = (_error: Error) => {};

  const close = (reason = 'Closed') => {
    if (isClosed) return;
    isClosed = true;
    clearTimeout(idleTimer);
    worker?.terminate();
    onClose();
    endLoading(new Error(reason));
    const cutOff = [...recordings.values()];
    recordings.clear();
    guesses.forEach((resolve) => resolve());
    guesses.clear();
    cutOff.forEach(({ onFailed }) => onFailed());
  };
  const fail = (reason: string) => {
    if (!isClosed) console.error('The voice model failed:', reason);
    close(reason);
  };
  const waitForUse = () => {
    clearTimeout(idleTimer);
    if (!recordings.size && !isClosed) idleTimer = setTimeout(close, IDLE_LIMIT_MS);
  };

  const load = async () => {
    const files = await readPack(pack);
    if (isClosed) throw new Error('Closed');
    const running = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker = running;
    await new Promise<void>((resolve, reject) => {
      endLoading = reject;
      running.onerror = ({ message }) => fail(message || 'It could not start');
      running.onmessage = ({ data }: MessageEvent<SpeechReply>) => {
        if (data.type === 'loaded') return resolve();
        if (data.type === 'failed') return fail(data.reason);
        if (data.type === 'guessed') {
          guesses.get(data.id)?.(data.guess);
          return void guesses.delete(data.id);
        }
        const recording = recordings.get(data.id);
        if (data.type === 'heard') return recording?.onHeard(data.text, data.seconds);
        recordings.delete(data.id);
        waitForUse();
        recording?.onFinished(data.text);
      };
      const request: SpeechRequest = { type: 'load', ...files };
      running.postMessage(request, Object.values(files));
    });
    waitForUse();
  };
  const loaded = load();
  loaded.catch((error) => fail(String(error)));

  /** What comes while the model still loads waits in line. */
  const ask = (request: SpeechRequest, transfer: Transferable[] = []) =>
    void loaded.then(() => worker?.postMessage(request, transfer)).catch(() => undefined);

  const record = (language: string, options: RecordingOptions): Recording => {
    const id = (lastId += 1);
    recordings.set(id, options);
    clearTimeout(idleTimer);
    ask({ type: 'start', id, language });
    return {
      hear: (samples) => ask({ type: 'hear', id, samples }, [samples.buffer]),
      finish: () => ask({ type: 'finish', id }),
      drop: () => {
        recordings.delete(id);
        waitForUse();
      },
    };
  };

  /** Which of `codes` is spoken. Undefined when it was closed. */
  const guessLanguage = (
    samples: Float32Array<ArrayBuffer>,
    codes: readonly string[],
    atLeast: number,
    atMost: number
  ) =>
    new Promise<LanguageGuess | undefined>((resolve) => {
      if (isClosed) return resolve(undefined);
      const id = (lastId += 1);
      guesses.set(id, resolve);
      ask({ type: 'guess', id, samples, codes, atLeast, atMost }, [samples.buffer]);
    });

  return { pack, loaded, record, guessLanguage, close };
};

let current: ReturnType<typeof createRecognizer> | undefined;

/** The model of this pack, loaded once. Only one is in memory at a time. */
export const getRecognizer = (pack: VoicePack) => {
  if (current?.pack === pack) return current;
  current?.close();
  const recognizer = createRecognizer(pack, () => {
    if (current === recognizer) current = undefined;
  });
  current = recognizer;
  return recognizer;
};

/**
 * Whether a pack runs here. In a worker of its own, as someone may be dictating with another pack.
 * Fails when it doesn't, takes too long or is stopped.
 */
export const tryPack = async (pack: VoicePack, signal: AbortSignal) => {
  const recognizer = createRecognizer(pack, () => {});
  const stop = () => recognizer.close();
  const timer = setTimeout(() => recognizer.close('It took too long'), TRY_LIMIT_MS);
  signal.addEventListener('abort', stop);
  try {
    await recognizer.loaded;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    recognizer.close();
  }
};

export const closeRecognizer = () => current?.close();
