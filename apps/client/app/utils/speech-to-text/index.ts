import { browserSpeechEngine } from './browser-engine';
import type { SpeechEngine } from './types';

export type {
  ListenOptions,
  SpeechEngine,
  SpeechProblem,
  SpeechResult,
  SpeechSession,
} from './types';

/** The engine voice input uses. Another one is chosen here and nowhere else. */
export const speechEngine: SpeechEngine = browserSpeechEngine;
