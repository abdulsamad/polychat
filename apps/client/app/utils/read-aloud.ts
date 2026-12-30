export const canReadAloud = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

const selectVoice = (voices: SpeechSynthesisVoice[], language: string) => {
  const normalizedLanguage = language.toLowerCase();
  const languagePrefix = normalizedLanguage.split('-')[0];
  const languageVoices = voices.filter((voice) => {
    const voiceLanguage = voice.lang.toLowerCase();
    return voiceLanguage === normalizedLanguage || voiceLanguage.startsWith(`${languagePrefix}-`);
  });

  const candidates = languageVoices.length ? languageVoices : voices;
  return [...candidates].sort((a, b) => {
    const score = (voice: SpeechSynthesisVoice) => {
      const name = voice.name.toLowerCase();
      return (
        (name.includes('natural') ? 4 : 0) +
        (name.includes('enhanced') || name.includes('premium') ? 3 : 0) +
        (name.includes('google') || name.includes('microsoft') ? 2 : 0) +
        (voice.localService ? 1 : 0) -
        (name.includes('compact') ? 2 : 0)
      );
    };

    return score(b) - score(a);
  })[0];
};

const SLOW_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Well over what saying it takes: browsers don't always tell that they are done. */
const getSpeechLimit = (text: string) => 5000 + text.length * (SLOW_SCRIPT.test(text) ? 400 : 150);

export interface Reading {
  /** Says these after what it is still saying. */
  say: (utterances: string[]) => void;
  /** Nothing more comes, so it ends once all is said. */
  finish: () => void;
}

let stopActive: (() => void) | undefined;

/** Ends what is being read, whoever started it. */
export const stopReading = () => stopActive?.();

/** Safari lets a page speak later only if it spoke in a press first. */
export const allowReadingLater = () => {
  if (canReadAloud()) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
};

/**
 * Reads aloud, one reader at a time in the page, and calls `onEnd` once: when all is said or when
 * it is stopped. `language` is a BCP 47 tag.
 */
export const startReading = (language: string, onEnd: () => void): Reading => {
  stopReading();
  const waiting: string[] = [];
  let isSpeaking = false;
  let isFinished = false;
  let isOver = false;
  let limitTimer: ReturnType<typeof setTimeout> | undefined;

  const end = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(limitTimer);
    stopActive = undefined;
    onEnd();
  };
  if (!canReadAloud()) {
    stopActive = end;
    return { say: () => {}, finish: end };
  }

  const synthesis = window.speechSynthesis;
  synthesis.cancel();
  synthesis.resume();
  stopActive = () => {
    end();
    synthesis.cancel();
  };

  const speakNext = () => {
    if (isOver || isSpeaking) return;
    const text = waiting.shift();
    if (text === undefined) {
      if (isFinished) end();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language;
    utterance.rate = 0.96;
    utterance.pitch = 1;
    utterance.volume = 1;
    // Asked for each time, as some browsers have no voices until the first speech.
    const voice = selectVoice(synthesis.getVoices(), language);
    if (voice) utterance.voice = voice;
    let isSaid = false;
    const goOn = () => {
      if (isSaid) return;
      isSaid = true;
      clearTimeout(limitTimer);
      isSpeaking = false;
      speakNext();
    };
    utterance.onend = goOn;
    utterance.onerror = ({ error }) => {
      if (isSaid) return;
      if (error === 'canceled' || error === 'interrupted' || error === 'not-allowed') end();
      else goOn();
    };
    isSpeaking = true;
    limitTimer = setTimeout(() => {
      isSaid = true;
      isSpeaking = false;
      synthesis.cancel();
      speakNext();
    }, getSpeechLimit(text));
    try {
      synthesis.speak(utterance);
    } catch (error) {
      console.warn('Speech synthesis is unavailable:', error);
      end();
    }
  };

  return {
    say: (utterances) => {
      waiting.push(...utterances);
      speakNext();
    },
    finish: () => {
      isFinished = true;
      speakNext();
    },
  };
};
