export type SpeechProblem =
  | 'blocked'
  /** The model a person chose is no longer in this browser. */
  | 'download-gone'
  | 'failed'
  | 'language'
  | 'no-microphone'
  | 'nothing-heard'
  | 'turned-off'
  | 'unreachable';

export interface SpeechResult {
  /** What was heard, also when a problem cut it short. */
  text: string;
  problem?: SpeechProblem;
}

export interface SpeechSession {
  /**
   * Settles once: after `stop`, or when the engine ends by itself. Failures are a `problem`, never
   * a rejection, and it must not stay open once `stop` was called.
   */
  result: Promise<SpeechResult>;
  /** Frees the microphone and turns what was said into text. */
  stop: () => void;
}

export interface ListenOptions {
  /** Ends by itself once the person pauses after speaking, or says nothing for a while. */
  untilPause?: boolean;
  /**
   * Listens for which language is spoken, among those it has on this device. The one passed is only
   * where it starts. An engine that can't tell stays with that one.
   */
  findLanguage?: boolean;
  /** BCP 47 tags of languages `findLanguage` must leave out, also when there is a model for them. */
  exceptLanguages?: readonly string[];
  /** Gets everything heard so far, each time there is more. Its last words may still change. */
  onText?: (text: string) => void;
  /**
   * Gets how loud the voice is, 0 to 1, many times a second, and 0 at the end. An engine that
   * can't measure it says when words come in instead.
   */
  onLevel?: (level: number) => void;
  /**
   * Told once sound really comes in, and once the microphone is let go for good. `index.ts` gives it to
   * every engine, for the tones.
   */
  onMicrophone?: (isOn: boolean) => void;
}

/** One way of turning speech into text. It owns the microphone from `listen` to the result. */
export interface SpeechEngine {
  /** `language` is a BCP 47 tag. */
  isSupported: (language: string) => boolean;
  /** Call it from a press, or browsers may refuse the microphone. */
  listen: (language: string, options?: ListenOptions) => SpeechSession;
}
