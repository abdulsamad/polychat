import { browserVoiceEngine } from './browser-engine';
import type { VoiceEngine } from './types';

export type {
  SayResult,
  Voice,
  VoiceEngine,
  VoiceOptions,
  VoiceOutput,
  VoiceProblem,
} from './types';
export { AUTOMATIC, findVoice, getVoicesFor, isVoice } from './voices';

/** The engine that reads aloud. Another one is chosen here and nowhere else. */
export const voiceEngine: VoiceEngine = browserVoiceEngine;
