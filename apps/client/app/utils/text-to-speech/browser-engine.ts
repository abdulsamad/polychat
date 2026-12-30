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

const getScore = ({ name, voiceURI, localService }: SpeechSynthesisVoice) => {
  // Safari and Firefox tell the quality only in the address.
  const about = `${name} ${voiceURI}`.toLowerCase();
  return (
    (about.includes('natural') ? 4 : 0) +
    (about.includes('enhanced') || about.includes('premium') ? 3 : 0) +
    (about.includes('google') || about.includes('microsoft') ? 2 : 0) +
    (localService ? 1 : 0) -
    (about.includes('compact') ? 2 : 0) -
    (POOR_VOICES.test(name.toLowerCase()) ? 5 : 0)
  );
};

/** "Eddy (English (United States))" and "Microsoft Ravi - English (India)" name the language too. */
const LANGUAGE_IN_NAME = / \([^()]+ \([^()]+\)\)$| - [^()]+ \([^()]+\)$/;

/** Some Android phones write en_US. */
const getTag = (lang: string) => lang.replaceAll('_', '-');

const readVoices = (voices: SpeechSynthesisVoice[]) => {
  const seen = new Set<string>();
  return [...voices]
    .sort((a, b) => getScore(b) - getScore(a))
    .flatMap((voice): Voice[] => {
      const name = voice.name.replace(LANGUAGE_IN_NAME, '');
      const language = getTag(voice.lang);
      // Safari lists some voices once for each quality.
      const key = `${name} ${language}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ id: voice.voiceURI, name, language, isOnline: !voice.localService }];
    });
};

const SLOW_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Well over what saying it takes: browsers don't always tell that they are done. */
const getTimeLimit = (text: string, speed: number) =>
  5000 + (text.length * (SLOW_SCRIPT.test(text) ? 400 : 150)) / speed;

/** The browser's own voices. The online ones send the text to the company that makes them. */
export const browserVoiceEngine: VoiceEngine = {
  isSupported: () => Boolean(getSynthesis()),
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
    let cutOff = () => {};
    synthesis.cancel();
    synthesis.resume();

    const say = (text: string) =>
      new Promise<SayResult>((resolve) => {
        if (isStopped) return resolve('cut-off');
        const settle = (result: SayResult) => {
          clearTimeout(limitTimer);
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
        cutOff();
        synthesis.cancel();
      },
    };
  },
};
