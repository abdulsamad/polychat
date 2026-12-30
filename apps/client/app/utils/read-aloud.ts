import type { IConfig } from '@/store';
import { getLanguageTag } from '@/utils';
import {
  AUTOMATIC,
  voiceEngine,
  type SayResult,
  type VoiceOptions,
  type VoiceProblem,
} from '@/utils/text-to-speech';

/** Speed and pitch that every voice of the browsers can do. */
export const READ_ALOUD_MIN = 0.5;
export const READ_ALOUD_MAX = 2;

export const READ_ALOUD_PROBLEM_TEXT: Record<VoiceProblem, string> = {
  blocked: "Your browser didn't allow this page to read aloud.",
  failed: "Reading aloud didn't work. You can pick another voice in Settings.",
  unreachable: "The voice can't be reached. Check your connection, or pick one on this device.",
};

/** How to read a text in the person's response language, unless they picked another to hear. */
export const getVoiceOptions = ({
  language,
  readAloudLanguage,
  readAloudVoice,
  readAloudSpeed,
  readAloudPitch,
}: IConfig): VoiceOptions => ({
  language: readAloudLanguage === AUTOMATIC ? getLanguageTag(language) : readAloudLanguage,
  voice: readAloudVoice,
  speed: readAloudSpeed,
  pitch: readAloudPitch,
});

export interface Reading {
  /** Says these after what it is still saying. */
  say: (utterances: string[]) => void;
  /** Nothing more comes, so it ends once all is said. */
  finish: () => void;
  /** Ends it. Does nothing once it is over, so another reading goes on. */
  stop: () => void;
}

let stopActive: (() => void) | undefined;

/** Ends what is being read, whoever started it. */
export const stopReading = () => stopActive?.();

/**
 * Reads aloud, one reader at a time in the page, and calls `onEnd` once: when all is said or when
 * it is stopped. It has a problem only if nothing could be said.
 */
export const startReading = (
  options: VoiceOptions,
  onEnd: (problem?: VoiceProblem) => void
): Reading => {
  stopReading();
  const output = voiceEngine.start(options);
  const waiting: string[] = [];
  let next: (() => Promise<SayResult>) | undefined;
  let isSpeaking = false;
  let hasSpoken = false;
  let isFinished = false;
  let isOver = false;
  let problem: VoiceProblem | undefined;

  const end = () => {
    if (isOver) return;
    isOver = true;
    stopActive = undefined;
    output.stop();
    onEnd(hasSpoken ? undefined : problem);
  };
  const stop = () => {
    if (isOver) return;
    problem = undefined;
    end();
  };
  stopActive = stop;

  const prepareNext = () => {
    const text = next ? undefined : waiting.shift();
    if (text !== undefined) next = output.prepare(text);
  };
  const goOn = () => {
    if (isOver) return;
    prepareNext();
    if (isSpeaking) return;
    if (!next) {
      if (isFinished) end();
      return;
    }
    const say = next;
    next = undefined;
    isSpeaking = true;
    void say().then((result) => {
      isSpeaking = false;
      if (result === 'said') hasSpoken = true;
      else if (result !== 'cut-off') problem = result;
      if (result === 'cut-off' || result === 'blocked') end();
      else goOn();
    });
    prepareNext();
  };

  return {
    say: (utterances) => {
      waiting.push(...utterances);
      goOn();
    },
    finish: () => {
      isFinished = true;
      goOn();
    },
    stop,
  };
};
