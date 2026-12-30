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
  listen: (language) => {
    const Recognition = getRecognition();
    if (!Recognition) {
      return { result: Promise.resolve({ text: '', problem: 'failed' }), stop: () => {} };
    }

    const recognition = new Recognition();
    recognition.lang = language;
    recognition.interimResults = false;
    // Chrome on Android repeats earlier phrases in this mode, so there each phrase is a round.
    recognition.continuous = !/android/i.test(navigator.userAgent);
    // Rounds without speech before a forgotten microphone is let go. Android's are short.
    const maxQuietRounds = recognition.continuous ? 1 : 3;

    let text = '';
    let roundText = '';
    let quietRounds = 0;
    let isEnding = false;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    let settle!: (result: SpeechResult) => void;
    const result = new Promise<SpeechResult>((resolve) => {
      settle = resolve;
    });

    const finish = (problem?: SpeechProblem) => {
      isEnding = true;
      clearTimeout(stopTimer);
      text = joinText([text, roundText]);
      roundText = '';
      settle({ text, problem: problem ?? (text ? undefined : 'nothing-heard') });
    };

    const startRound = () => {
      try {
        recognition.start();
      } catch (error) {
        console.error('Voice input could not start:', error);
        finish(text ? undefined : 'failed');
      }
    };

    recognition.onresult = ({ results }) => {
      roundText = joinText(
        Array.from(results, (heard) => (heard.isFinal ? (heard[0]?.transcript ?? '') : ''))
      );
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

    return {
      result,
      stop: () => {
        if (isEnding) return;
        isEnding = true;
        stopTimer = setTimeout(() => {
          finish();
          recognition.abort();
        }, STOP_LIMIT_MS);
        recognition.stop();
      },
    };
  },
};
