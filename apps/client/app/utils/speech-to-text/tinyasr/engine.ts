import { createLevelReader } from '../mic-level';
import type { SpeechEngine, SpeechProblem, SpeechResult } from '../types';
import { createLanguageFinder } from './language-finder';
import { openMicrophone } from './microphone';
import {
  canRunVoicePacks,
  findVoicePack,
  getKeptVoices,
  isPackChosen,
  isPackKept,
  type Voice,
} from './packs';
import { getRecognizer, type Recording } from './recognizer';

/** As the browser's own recognition does it (`browser-engine.ts`). */
const PAUSE_SECONDS = 1.5;
const FIRST_WORD_LIMIT_SECONDS = 30;
/** A microphone someone forgot is let go after this long without a word. */
const QUIET_LIMIT_SECONDS = 60;
/**
 * How long nothing at all may come from the model, by the clock. It may still have to load, or the
 * question about the microphone may be open. Someone is waiting after `stop`, so then it is shorter.
 */
const SILENT_LIMIT_MS = 30_000;
const SILENT_STOP_LIMIT_MS = 20_000;
/** How much of what was said another model hears at a time, to catch up. */
const REPLAY_SAMPLES = 5_120;

const ENGLISH = 'en';
/** How many words must be in English letters. A stray one may not be, such as a currency. */
const ENGLISH_SHARE = 0.9;
/** Whether the model for Hindi or Marathi wrote English. Not for writing without spaces between words. */
const isEnglishInstead = (code: string, text: string) => {
  if (new Intl.Locale(code.split('-')[0]).maximize().script !== 'Deva') return false;
  const words = text.split(/\s+/).filter((word) => /\p{L}/u.test(word));
  const english = words.filter((word) => /^\P{L}*\p{Script=Latin}/u.test(word));
  return words.length > 0 && english.length / words.length >= ENGLISH_SHARE;
};

const isKept = (voice?: Voice): voice is Voice => Boolean(voice && isPackKept(voice.pack));
/** The language that was spoken last, where the next recording starts. */
let lastFound: Voice | undefined;
/** Only one is in use at a time, as a recording may change or close the model they share. */
let endPrevious = () => {};

/**
 * TinyASR, with a model that was downloaded in Settings. The voice never leaves this device. Pauses
 * are measured in the sound itself, not by the clock, so a slow phone doesn't cut anyone off.
 */
export const deviceSpeechEngine: SpeechEngine = {
  isSupported: (language) => {
    const found = findVoicePack(language);
    return Boolean(found && isPackChosen(found.pack));
  },
  listen: (
    language,
    {
      untilPause = false,
      findLanguage = false,
      exceptLanguages = [],
      onText,
      onLevel,
      onMicrophone,
    } = {}
  ) => {
    const left = new Set(exceptLanguages.map((tag) => findVoicePack(tag)?.code));
    const canBeFound = (voice?: Voice): voice is Voice => isKept(voice) && !left.has(voice.code);
    const own = findVoicePack(language);
    // While the pack for `language` is gone, another one must not take its speech.
    const first = findLanguage && isKept(own) && canBeFound(lastFound) ? lastFound : own;
    if (!first) {
      return { result: Promise.resolve({ text: '', problem: 'language' }), stop: () => {} };
    }
    if (!canRunVoicePacks()) {
      return { result: Promise.resolve({ text: '', problem: 'download-gone' }), stop: () => {} };
    }
    endPrevious();

    let text = '';
    let changedAt = 0;
    let isEnding = false;
    let isSettled = false;
    let hasSound = false;
    let isMicrophoneOn = false;
    /** Another model took over, and has no words yet. Those of the one before still show. */
    let isCatchingUp = false;
    let silentTimer: ReturnType<typeof setTimeout> | undefined;
    let settle!: (result: SpeechResult) => void;
    const result = new Promise<SpeechResult>((resolve) => {
      settle = resolve;
    });

    const release = () => {
      closeMicrophone();
      onLevel?.(0);
      onLevel = undefined;
      if (isMicrophoneOn) onMicrophone?.(false);
    };
    const finish = (problem?: SpeechProblem) => {
      if (!isEnding) release();
      isEnding = true;
      isSettled = true;
      clearTimeout(silentTimer);
      settle({ text, problem: problem ?? (text ? undefined : 'nothing-heard') });
    };
    const waitForSign = () => {
      clearTimeout(silentTimer);
      silentTimer = setTimeout(
        () => {
          finish(text ? undefined : hasSound ? 'failed' : 'nothing-heard');
          recognizer.close();
        },
        isEnding ? SILENT_STOP_LIMIT_MS : SILENT_LIMIT_MS
      );
    };
    const stop = () => {
      if (isEnding) return;
      isEnding = true;
      release();
      waitForSign();
      if (finder) void finder.finish().then(() => recording?.finish());
      else recording?.finish();
    };

    let voice = first;
    let recognizer = getRecognizer(voice.pack);
    let recording: Recording | undefined;
    const record = () => {
      const isCurrent = () => own === recording && !isSettled;
      const own = recognizer.record(voice.code, {
        onHeard: (heard, seconds) => {
          if (isCurrent()) hear(heard, seconds);
        },
        onFinished: (heard) => {
          if (!isCurrent()) return;
          const hasNoWords = isCatchingUp && !heard;
          if (!hasNoWords) text = heard;
          if (hasNoWords || !changeToEnglish()) return finish();
          recording?.finish();
        },
        onFailed: () => {
          if (isCurrent()) finish(isPackKept(voice.pack) ? 'failed' : 'download-gone');
        },
      });
      recording = own;
    };
    const hear = (heard: string, seconds: number) => {
      waitForSign();
      if (heard) isCatchingUp = false;
      if (heard !== text && !isCatchingUp) {
        text = heard;
        changedAt = seconds;
        onText?.(text);
      }
      const limit = !untilPause
        ? QUIET_LIMIT_SECONDS
        : text && !isCatchingUp
          ? PAUSE_SECONDS
          : FIRST_WORD_LIMIT_SECONDS;
      if (seconds - changedAt >= limit) stop();
    };
    record();

    /** The model for this language hears everything again, from the start. */
    const changeVoice = (code: string) => {
      const found = voices.find((other) => other.code === code);
      if (!found || isSettled || found.code === voice.code) return;
      voice = found;
      isCatchingUp = true;
      changedAt = 0;
      // First, as closing its model would fail it.
      recording?.drop();
      recording = undefined;
      recognizer = getRecognizer(voice.pack);
      record();
      waitForSign();
      const sound = finder!.getSound();
      for (let at = 0; at < sound.length; at += REPLAY_SAMPLES) {
        recording!.hear(sound.slice(at, at + REPLAY_SAMPLES));
      }
    };
    /**
     * By their sound, some people's English is taken for Hindi. That model then writes English words
     * in English letters, though it writes the English words within Hindi that way too.
     */
    const changeToEnglish = () => {
      const isOther = voice.code !== ENGLISH && codes.includes(ENGLISH);
      if (!isOther || !finder?.getSound().length || !isEnglishInstead(voice.code, text))
        return false;
      changeVoice(ENGLISH);
      return true;
    };
    // Of two ways to write one language, the one the replies are in comes first.
    const voices = findLanguage
      ? [voice, findVoicePack(language), ...getKeptVoices()].filter(canBeFound)
      : [];
    const codes = [...new Set(voices.map(({ code }) => code))];
    const finder =
      codes.length > 1
        ? createLanguageFinder({
            guess: (sound, atLeast, atMost) =>
              recognizer.guessLanguage(sound, codes, atLeast, atMost),
            onFound: (code) => {
              if (isSettled) return;
              lastFound = voices.find((other) => other.code === code);
              changeVoice(code);
            },
            onSettled: () => {
              if (!isCatchingUp) changeToEnglish();
            },
          })
        : undefined;

    const readLevel = createLevelReader();
    const closeMicrophone = openMicrophone({
      onSamples: (samples) => {
        hasSound = true;
        onLevel?.(readLevel(samples, samples.length / 16_000));
        finder?.hear(samples);
        recording?.hear(samples);
      },
      onLive: () => {
        isMicrophoneOn = true;
        onMicrophone?.(true);
      },
      onProblem: (problem) => {
        finish(problem);
        recording?.finish();
      },
      onEnd: stop,
    });

    endPrevious = () => {
      if (isSettled) return;
      finish();
      recording?.drop();
      recording = undefined;
    };
    waitForSign();

    return { result, stop };
  },
};
