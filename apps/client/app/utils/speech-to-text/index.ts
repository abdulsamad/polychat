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
 * away. Engines are chosen here and nowhere else.
 */
export const speechEngine: SpeechEngine = {
  isSupported: (language) =>
    deviceSpeechEngine.isSupported(language) || browserSpeechEngine.isSupported(language),
  listen: (language, options) =>
    (deviceSpeechEngine.isSupported(language) ? deviceSpeechEngine : browserSpeechEngine).listen(
      language,
      options
    ),
};
