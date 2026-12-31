const SAMPLE_RATE = 16_000;
/** After so many seconds of speech, how sure it must be. More speech can still correct it. */
const CHECKS = [
  { seconds: 1, share: 0.85 },
  { seconds: 2, share: 0.75 },
  { seconds: 5, share: 0.6 },
  { seconds: 10, share: 0.6 },
];
/** Once it was sure, so that it doesn't go back and forth. */
const CORRECTION_SHARE = 0.8;
/** At the end there is no more to wait for. */
const LAST_CHECK = { atLeast: 0.5, atMost: 10, share: 0.6 };

export interface LanguageGuess {
  /** How much of the sound is speech. */
  seconds: number;
  /** The likeliest language, by the model's name for it. */
  code?: string;
  /** How likely it is, 0 to 1, against the others it may be. */
  share: number;
}

interface LanguageFinderOptions {
  /** Uses the first `atMost` seconds of speech, and guesses nothing with less than `atLeast`. */
  guess: (
    sound: Float32Array<ArrayBuffer>,
    atLeast: number,
    atMost: number
  ) => Promise<LanguageGuess | undefined>;
  /** Called each time it is sure, also when that is the language it was before. */
  onFound: (code: string) => void;
  /** Called while someone still speaks, after the last check and before the sound is let go. */
  onSettled: () => void;
}

/** Tells which language is spoken, while it is spoken. */
export const createLanguageFinder = ({ guess, onFound, onSettled }: LanguageFinderOptions) => {
  let pieces: Float32Array<ArrayBuffer>[] = [];
  let heard = 0;
  let step = 0;
  let nextAt = CHECKS[0].seconds * SAMPLE_RATE;
  let isSure = false;
  let running: Promise<void> | undefined;

  /** All of it so far. Empty once it was settled while someone spoke. */
  const getSound = () => {
    const sound = new Float32Array(heard);
    let at = 0;
    pieces.forEach((piece) => {
      sound.set(piece, at);
      at += piece.length;
    });
    return sound;
  };
  const settle = () => {
    onSettled();
    step = CHECKS.length;
    pieces = [];
    heard = 0;
  };
  const accept = ({ code, share }: LanguageGuess, enough: number) => {
    if (!code || share < (isSure ? CORRECTION_SHARE : enough)) return;
    isSure = true;
    onFound(code);
  };

  const check = async () => {
    const { seconds, share } = CHECKS[step];
    const askedAt = heard;
    const found = await guess(getSound(), seconds, seconds);
    if (!found) return settle();
    if (found.seconds >= seconds) {
      step += 1;
      accept(found, share);
    }
    if (step === CHECKS.length) return settle();
    nextAt = askedAt + Math.max(0.2, CHECKS[step].seconds - found.seconds) * SAMPLE_RATE;
  };

  const hear = (samples: Float32Array<ArrayBuffer>) => {
    if (step === CHECKS.length) return;
    pieces.push(samples.slice());
    heard += samples.length;
    if (running || heard < nextAt) return;
    running = check().finally(() => (running = undefined));
  };

  /** Settles once nothing more will be found. */
  const finish = async () => {
    await running;
    if (step === CHECKS.length) return;
    const { atLeast, atMost, share } = LAST_CHECK;
    const found = await guess(getSound(), atLeast, atMost);
    step = CHECKS.length;
    if (found) accept(found, share);
  };

  return { hear, finish, getSound };
};
