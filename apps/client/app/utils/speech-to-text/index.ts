import { cueMicrophone, cueVoiceFailed, prepareVoiceCues, restVoiceCues } from '@/utils/voice-cues';
import { browserSpeechEngine } from './browser-engine';
import { deviceSpeechEngine } from './tinyasr/engine';
import type { SpeechEngine } from './types';

export type {
  ListenOptions,
  SpeechEngine,
  SpeechProblem,
  SpeechResult,
  SpeechSession,
} from './types';

/** Languages can only be told apart by the models a person downloaded. */
export const canFindLanguage = deviceSpeechEngine.isSupported;

/**
 * The engine voice input uses: the model a person downloaded for the language, or else the browser's
 * own recognition. Never the browser's in place of a model that went missing, as it may send the voice
 * away. Engines are chosen here and nowhere else, and all of them give the same tones.
 */
export const speechEngine: SpeechEngine = {
  isSupported: (language) =>
    deviceSpeechEngine.isSupported(language) || browserSpeechEngine.isSupported(language),
  listen: (language, options) => {
    const engine = deviceSpeechEngine.isSupported(language)
      ? deviceSpeechEngine
      : browserSpeechEngine;
    // Android beeps by itself for the browser's recognition, and no page can turn that off.
    const hasOwnSound = engine === browserSpeechEngine && /android/i.test(navigator.userAgent);
    if (!hasOwnSound) prepareVoiceCues();
    const session = engine.listen(language, {
      ...options,
      onMicrophone: hasOwnSound ? undefined : cueMicrophone,
    });
    void session.result.then(({ problem }) => {
      if (problem && problem !== 'nothing-heard') cueVoiceFailed();
      restVoiceCues();
    });
    return session;
  },
};
