import { measureMicrophone } from './mic-level';
import type { SpeechEngine, SpeechProblem, SpeechResult } from './types';

const problems: Partial<Record<SpeechRecognitionErrorCode, SpeechProblem>> = {
  'audio-capture': 'no-microphone',
  'language-not-supported': 'language',
  network: 'unreachable',
  'not-allowed': 'blocked',
  'service-not-allowed': 'turned-off',
};

/** Chrome gives the last phrase within a second or two. Safari may never answer. */
const STOP_LIMIT_MS = 8000;
/** The same when the words are here already and someone waits for an answer. */
const HEARD_STOP_LIMIT_MS = 2000;
/** Long enough to think of the next word, short enough to feel like an answer. */
const PAUSE_MS = 1500;
/** How long `untilPause` waits for the first word. */
const FIRST_WORD_LIMIT_MS = 30_000;
/** The level for words that came in, and for how long, where the voice can't be measured. */
const WORDS_LEVEL = 0.6;
const WORDS_LEVEL_MS = 450;

const getRecognition = () =>
  typeof window === 'undefined'
    ? undefined
    : (window.SpeechRecognition ?? window.webkitSpeechRecognition);

const joinText = (parts: string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');

/** The browser's own recognition. Some browsers send the audio to the company that makes them. */
export const browserSpeechEngine: SpeechEngine = {
  isSupported: () => Boolean(getRecognition()),
  listen: (language, { untilPause = false, onText, onLevel, onMicrophone } = {}) => {
    const Recognition = getRecognition();
    if (!Recognition) {
      return { result: Promise.resolve({ text: '', problem: 'failed' }), stop: () => {} };
    }

    const recognition = new Recognition();
    recognition.lang = language;
    recognition.interimResults = untilPause || Boolean(onText ?? onLevel);
    // Chrome on Android repeats earlier phrases in this mode, so there each phrase is a round.
    recognition.continuous = !/android/i.test(navigator.userAgent);
    // Rounds without speech before a forgotten microphone is let go. Android's are short.
    // `untilPause` has a time limit instead, so there it only stops rounds that end at once.
    const maxQuietRounds = untilPause ? 20 : recognition.continuous ? 1 : 3;

    let text = '';
    let roundText = '';
    let quietRounds = 0;
    let isEnding = false;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    let pauseTimer: ReturnType<typeof setTimeout> | undefined;
    let settle!: (result: SpeechResult) => void;
    const result = new Promise<SpeechResult>((resolve) => {
      settle = resolve;
    });

    let isMeasured = false;
    let levelTimer: ReturnType<typeof setTimeout> | undefined;
    let stopMeasuring: (() => void) | undefined;
    const endLevel = () => {
      if (!onLevel) return;
      stopMeasuring?.();
      clearTimeout(levelTimer);
      onLevel(0);
      onLevel = undefined;
    };
    let isMicrophoneOn = false;
    /** Browsers let it go between rounds, which is nothing to tell. */
    const tellMicrophone = (isOn: boolean) => {
      if (isOn === isMicrophoneOn) return;
      isMicrophoneOn = isOn;
      onMicrophone?.(isOn);
    };
    const showWords = () => {
      if (!onLevel || isMeasured) return;
      clearTimeout(levelTimer);
      onLevel(WORDS_LEVEL);
      levelTimer = setTimeout(() => onLevel?.(0), WORDS_LEVEL_MS);
    };

    const finish = (problem?: SpeechProblem) => {
      isEnding = true;
      clearTimeout(stopTimer);
      clearTimeout(pauseTimer);
      endLevel();
      tellMicrophone(false);
      text = joinText([text, roundText]);
      roundText = '';
      settle({ text, problem: problem ?? (text ? undefined : 'nothing-heard') });
    };

    const stop = () => {
      if (isEnding) return;
      isEnding = true;
      clearTimeout(pauseTimer);
      endLevel();
      tellMicrophone(false);
      stopTimer = setTimeout(
        () => {
          finish();
          recognition.abort();
        },
        untilPause && (text || roundText) ? HEARD_STOP_LIMIT_MS : STOP_LIMIT_MS
      );
      recognition.stop();
    };
    const stopAfter = (ms: number) => {
      if (!untilPause || isEnding) return;
      clearTimeout(pauseTimer);
      pauseTimer = setTimeout(stop, ms);
    };

    const startRound = () => {
      try {
        recognition.start();
      } catch (error) {
        console.error('Voice input could not start:', error);
        finish(text ? undefined : 'failed');
      }
    };

    recognition.onaudiostart = () => {
      if (!isEnding) tellMicrophone(true);
      if (!onLevel || stopMeasuring) return;
      stopMeasuring = measureMicrophone((level) => {
        // Only zeros may be another microphone, or one that is muted: words still show then.
        if (!level && !isMeasured) return;
        isMeasured = true;
        clearTimeout(levelTimer);
        onLevel?.(level);
      });
    };
    recognition.onresult = ({ results }) => {
      roundText = joinText(Array.from(results, (heard) => heard[0]?.transcript ?? ''));
      if (!roundText) return;
      onText?.(joinText([text, roundText]));
      showWords();
      stopAfter(PAUSE_MS);
    };
    // Safari sends no `end` after an error that came before it was listening.
    recognition.onerror = ({ error, message }) => {
      if (error === 'no-speech') return;
      if (error === 'aborted') return finish();
      console.error('Voice input failed:', error, message);
      finish(problems[error] ?? 'failed');
    };
    // Browsers end a round at a pause or a time limit of their own.
    recognition.onend = () => {
      quietRounds = roundText ? 0 : quietRounds + 1;
      text = joinText([text, roundText]);
      roundText = '';
      if (isEnding || quietRounds >= maxQuietRounds) finish();
      else startRound();
    };

    startRound();
    stopAfter(FIRST_WORD_LIMIT_MS);

    return { result, stop };
  },
};
