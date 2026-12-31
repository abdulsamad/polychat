import type { LanguageGuess } from './language-finder';
import { createTranscript, type SpeechEvent } from './transcript';

/*
 * Runs TinyASR, whose C interface is described in include/tinyasr.h of its repository. It holds one
 * model and hears one recording at a time. Requests are answered in order.
 */
export type SpeechRequest =
  | {
      type: 'load';
      engine: ArrayBuffer;
      model: ArrayBuffer;
      speechDetector: ArrayBuffer;
      languageDetector: ArrayBuffer;
    }
  /** Drops the recording before it. */
  | { type: 'start'; id: number; language: string }
  /** 16,000 samples a second, one channel. */
  | { type: 'hear'; id: number; samples: Float32Array<ArrayBuffer> }
  | { type: 'finish'; id: number }
  /** Which of `codes` is spoken. Stands apart from the recording. */
  | {
      type: 'guess';
      id: number;
      samples: Float32Array<ArrayBuffer>;
      codes: readonly string[];
      atLeast: number;
      atMost: number;
    };

export type SpeechReply =
  | { type: 'loaded' }
  /** `seconds` is how much of the recording this text covers. */
  | { type: 'heard'; id: number; text: string; seconds: number }
  | { type: 'finished'; id: number; text: string }
  | { type: 'guessed'; id: number; guess: LanguageGuess }
  | { type: 'failed'; reason: string };

interface Tinyasr {
  memory: WebAssembly.Memory;
  tinyasr_alloc: (size: number) => number;
  tinyasr_dealloc: (at: number, size: number) => void;
  tinyasr_clock: () => number;
  tinyasr_load: (
    model: number,
    modelSize: number,
    detector: number,
    detectorSize: number,
    error: number,
    errorSize: number
  ) => number;
  tinyasr_session_new: (
    model: number,
    language: number,
    clock: number,
    beam: number,
    lowCpu: number,
    error: number,
    errorSize: number
  ) => number;
  tinyasr_session_push: (session: number, samples: number, count: number) => number;
  tinyasr_session_finish: (session: number) => number;
  tinyasr_session_free: (session: number) => void;
  tinylid_load: (model: number, size: number) => number;
  tinylid_set_vad: (finder: number, detector: number, size: number) => number;
  tinylid_num_languages: (finder: number) => number;
  tinylid_language: (finder: number, index: number) => number;
  tinylid_speech: (finder: number, samples: number, count: number, speech: number) => bigint;
  tinylid_predict: (
    finder: number,
    samples: number,
    count: number,
    sampleRate: number,
    exact: number,
    likelihoods: number
  ) => number;
}

const SAMPLE_RATE = 16_000;
const ERROR_SIZE = 512;
/** The fastest search. The library's own choice takes a fifth longer for about the same text. */
const BEAM = 1;
/** Below this, together, it is most likely none of the languages asked about. */
const MIN_LIKELIHOOD = 0.05;

let tinyasr: Tinyasr;
let model = 0;
let finder = 0;
let finderLanguages: string[] = [];
let recording:
  | { id: number; session: number; samples: number; read: ReturnType<typeof createTranscript> }
  | undefined;

const reply = (message: SpeechReply) => self.postMessage(message);

/** Lends the bytes to the engine for one call. Its memory may move whenever it takes more. */
const lend = <T>(bytes: Uint8Array, use: (at: number) => T) => {
  const at = tinyasr.tinyasr_alloc(bytes.length);
  new Uint8Array(tinyasr.memory.buffer).set(bytes, at);
  try {
    return use(at);
  } finally {
    tinyasr.tinyasr_dealloc(at, bytes.length);
  }
};

const readText = (at: number) => {
  const memory = new Uint8Array(tinyasr.memory.buffer);
  return new TextDecoder().decode(memory.slice(at, memory.indexOf(0, at)));
};

/** Makes something in the engine, which answers 0 and says why when it can't. */
const create = (make: (error: number) => number) =>
  lend(new Uint8Array(ERROR_SIZE), (error) => {
    const made = make(error);
    if (!made) throw new Error(readText(error) || 'TinyASR could not start');
    return made;
  });

const readEvents = (at: number): SpeechEvent[] => (at ? JSON.parse(readText(at)) : []);

const unpack = async (file: ArrayBuffer) => {
  const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

const load = async (files: Extract<SpeechRequest, { type: 'load' }>) => {
  const [{ instance }, unpackedModel, detector, languageDetector] = await Promise.all([
    WebAssembly.instantiate(files.engine, { env: { now: () => performance.now() / 1000 } }),
    unpack(files.model),
    unpack(files.speechDetector),
    unpack(files.languageDetector),
  ]);
  tinyasr = instance.exports as unknown as Tinyasr;
  model = lend(unpackedModel, (modelAt) =>
    lend(detector, (detectorAt) =>
      create((error) =>
        tinyasr.tinyasr_load(
          modelAt,
          unpackedModel.length,
          detectorAt,
          detector.length,
          error,
          ERROR_SIZE
        )
      )
    )
  );
  finder = lend(languageDetector, (at) => tinyasr.tinylid_load(at, languageDetector.length));
  if (lend(detector, (at) => tinyasr.tinylid_set_vad(finder, at, detector.length)) !== 0) {
    throw new Error('The language detector could not start');
  }
  finderLanguages = Array.from({ length: tinyasr.tinylid_num_languages(finder) }, (_, index) =>
    readText(tinyasr.tinylid_language(finder, index))
  );
};

const toBytes = ({ buffer, byteOffset, byteLength }: Float32Array) =>
  new Uint8Array(buffer, byteOffset, byteLength);
/** Lends room for numbers that the engine fills in, and copies them out. */
const readNumbers = (count: number, fill: (at: number) => number) =>
  lend(new Uint8Array(count * 4), (at) => {
    const filled = fill(at);
    return new Float32Array(tinyasr.memory.buffer, at, Math.max(0, filled)).slice();
  });

const guessLanguage = ({
  samples,
  codes,
  atLeast,
  atMost,
}: Extract<SpeechRequest, { type: 'guess' }>): LanguageGuess => {
  const speech = lend(toBytes(samples), (at) =>
    readNumbers(samples.length, (speechAt) =>
      Number(tinyasr.tinylid_speech(finder, at, samples.length, speechAt))
    )
  );
  const seconds = speech.length / SAMPLE_RATE;
  if (seconds < atLeast) return { seconds, share: 0 };
  const start = speech.subarray(0, atMost * SAMPLE_RATE);
  const likelihoods = lend(toBytes(start), (at) =>
    readNumbers(finderLanguages.length, (into) => {
      const status = tinyasr.tinylid_predict(finder, at, start.length, SAMPLE_RATE, 0, into);
      return status === 0 ? finderLanguages.length : 0;
    })
  );
  // Ways to write one language sound the same, so the first one asked about counts.
  const byLanguage = new Map<number, string>();
  codes.forEach((code) => {
    const exact = finderLanguages.indexOf(code);
    const index = exact < 0 ? finderLanguages.indexOf(code.split('-')[0]) : exact;
    if (index >= 0 && !byLanguage.has(index)) byLanguage.set(index, code);
  });
  const found = [...byLanguage].map(([index, code]) => ({ code, likelihood: likelihoods[index] }));
  const total = found.reduce((sum, { likelihood }) => sum + likelihood, 0);
  if (!(total >= MIN_LIKELIHOOD)) return { seconds, share: 0 };
  const best = found.reduce((a, b) => (b.likelihood > a.likelihood ? b : a));
  return { seconds, code: best.code, share: best.likelihood / total };
};

const answer = async (request: SpeechRequest) => {
  if (request.type === 'load') {
    await load(request);
    return reply({ type: 'loaded' });
  }

  const { id } = request;
  if (request.type === 'guess') {
    return reply({ type: 'guessed', id, guess: guessLanguage(request) });
  }
  if (request.type === 'start') {
    if (recording) tinyasr.tinyasr_session_free(recording.session);
    recording = undefined;
    const session = lend(new TextEncoder().encode(`${request.language}\0`), (language) =>
      create((error) =>
        tinyasr.tinyasr_session_new(
          model,
          language,
          tinyasr.tinyasr_clock(),
          BEAM,
          0,
          error,
          ERROR_SIZE
        )
      )
    );
    recording = { id, session, samples: 0, read: createTranscript() };
    return;
  }

  if (recording?.id !== id) return;
  const { session, read } = recording;
  if (request.type === 'hear') {
    const { samples } = request;
    recording.samples += samples.length;
    const events = lend(new Uint8Array(samples.buffer), (at) =>
      readEvents(tinyasr.tinyasr_session_push(session, at, samples.length))
    );
    const seconds = recording.samples / SAMPLE_RATE;
    return reply({ type: 'heard', id, text: read(events), seconds });
  }

  const text = read(readEvents(tinyasr.tinyasr_session_finish(session)));
  tinyasr.tinyasr_session_free(session);
  recording = undefined;
  reply({ type: 'finished', id, text });
};

let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<SpeechRequest>) => {
  queue = queue
    .then(() => answer(data))
    .catch((error) => reply({ type: 'failed', reason: String(error) }));
};
