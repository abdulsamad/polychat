import type { SayResult, Voice, VoiceEngine } from './types';
import { findVoice } from './voices';

const getSynthesis = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : undefined;

const results: Partial<Record<SpeechSynthesisErrorCode, SayResult>> = {
  canceled: 'cut-off',
  interrupted: 'cut-off',
  network: 'unreachable',
  'not-allowed': 'blocked',
};

/** Apple's joke voices and its robotic ones, which come before the good ones in many languages. */
const POOR_VOICES =
  /^(albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/;

const isPoor = ({ name }: SpeechSynthesisVoice) => POOR_VOICES.test(name.toLowerCase());

const getScore = (voice: SpeechSynthesisVoice) => {
  const { name, voiceURI, localService } = voice;
  // Safari and Firefox tell the quality only in the address.
  const about = `${name} ${voiceURI}`.toLowerCase();
  return (
    (about.includes('natural') ? 4 : 0) +
    (about.includes('enhanced') || about.includes('premium') ? 3 : 0) +
    (about.includes('google') || about.includes('microsoft') ? 2 : 0) +
    (localService ? 1 : 0) -
    (about.includes('compact') ? 2 : 0) -
    (isPoor(voice) ? 5 : 0)
  );
};

/** "Eddy (English (United States))" and "Microsoft Ravi - English (India)" name the language too. */
const LANGUAGE_IN_NAME = / \([^()]+ \([^()]+\)\)$| - [^()]+ \([^()]+\)$/;

/** Some Android phones write en_US, and older names of a language, as iw for Hebrew. */
const getTag = (lang: string) => {
  const tag = lang.replaceAll('_', '-').replace(/^no\b/i, 'nb');
  try {
    return new Intl.Locale(tag).toString();
  } catch {
    return tag;
  }
};

const readVoices = (voices: SpeechSynthesisVoice[]) => {
  const read = new Map<string, Voice>();
  for (const voice of [...voices].sort((a, b) => getScore(b) - getScore(a))) {
    const name = voice.name.replace(LANGUAGE_IN_NAME, '');
    const language = getTag(voice.lang);
    // Safari lists some voices once for each quality.
    const key = `${name} ${language}`;
    const better = read.get(key);
    if (better) better.otherIds = [...(better.otherIds ?? []), voice.voiceURI];
    else {
      read.set(key, {
        id: voice.voiceURI,
        name,
        language,
        isOnline: !voice.localService,
        ...(isPoor(voice) && { isNovelty: true }),
      });
    }
  }
  return [...read.values()];
};

const SLOW_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Well over what saying it takes: browsers don't always tell that they are done. */
const getTimeLimit = (text: string, speed: number) =>
  5000 + (text.length * (SLOW_SCRIPT.test(text) ? 400 : 150)) / speed;

/** The browser's own voices. The online ones send the text to the company that makes them. */
export const browserVoiceEngine: VoiceEngine = {
  isSupported: () => Boolean(getSynthesis()),
  canAdjust: { speed: true, pitch: true },
  getVoices: () => readVoices(getSynthesis()?.getVoices() ?? []),
  onVoicesChange: (listener) => {
    const synthesis = getSynthesis();
    // Older Safari has no such event, and all its voices from the start.
    synthesis?.addEventListener?.('voiceschanged', listener);
    return () => synthesis?.removeEventListener?.('voiceschanged', listener);
  },
  allowLater: () => getSynthesis()?.speak(new SpeechSynthesisUtterance('')),
  start: ({ language, voice: voiceId, speed, pitch }) => {
    const synthesis = getSynthesis();
    if (!synthesis) return { prepare: () => async () => 'failed', stop: () => {} };

    let isStopped = false;
    let isSaying = false;
    let cutOff = () => {};
    synthesis.cancel();
    synthesis.resume();

    const say = (text: string) =>
      new Promise<SayResult>((resolve) => {
        if (isStopped) return resolve('cut-off');
        const settle = (result: SayResult) => {
          clearTimeout(limitTimer);
          isSaying = false;
          resolve(result);
        };
        const limitTimer = setTimeout(
          () => {
            settle('said');
            synthesis.cancel();
          },
          getTimeLimit(text, speed)
        );
        cutOff = () => settle('cut-off');

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = language;
        utterance.rate = speed;
        utterance.pitch = pitch;
        // Looked up for each part, as some browsers have no voices until the first speech.
        const voices = synthesis.getVoices();
        const picked = findVoice(readVoices(voices), language, voiceId);
        const voice = voices.find(
          ({ voiceURI, lang }) => voiceURI === picked?.id && getTag(lang) === picked.language
        );
        if (voice) utterance.voice = voice;
        utterance.onend = () => settle('said');
        utterance.onerror = ({ error }) => settle(results[error] ?? 'failed');
        isSaying = true;
        try {
          synthesis.speak(utterance);
        } catch (error) {
          console.warn('Speech synthesis is unavailable:', error);
          settle('failed');
        }
      });

    return {
      prepare: (text) => () => say(text),
      stop: () => {
        isStopped = true;
        // After the last word it could still cut off its sound.
        if (isSaying) synthesis.cancel();
        cutOff();
      },
    };
  },
};
