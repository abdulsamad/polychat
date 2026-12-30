/** Why something wasn't said. */
export type VoiceProblem = 'blocked' | 'failed' | 'unreachable';

export interface Voice {
  /** What is saved when a person picks it. */
  id: string;
  name: string;
  /** A BCP 47 tag. Left out for a voice that speaks any language. */
  language?: string;
  /** Whether what it says is sent to a service. */
  isOnline: boolean;
  /** A joke or robotic voice, listed apart from the others. */
  isNovelty?: boolean;
  /** Ids of the same voice in other qualities, which a person may have picked before. */
  otherIds?: string[];
}

export interface VoiceOptions {
  /** The BCP 47 tag of what is said. */
  language: string;
  /** A voice's id, or `AUTOMATIC`. One the engine doesn't have, or of another language, is ignored. */
  voice: string;
  /** 1 is the voice's own. */
  speed: number;
  pitch: number;
}

/** How a part ended. After `cut-off`, by the browser or `stop`, nothing more should be said. */
export type SayResult = 'said' | 'cut-off' | VoiceProblem;

/** Says the parts of one text, one after another. */
export interface VoiceOutput {
  /**
   * Gets a part ready and returns what says it, called once at most. The next part is prepared
   * while one is said, so an engine that has to fetch or make its audio starts that here. Saying
   * settles once and never rejects, also when the browser never tells that it is done.
   */
  prepare: (text: string) => () => Promise<SayResult>;
  /** Always called once at the end, however it came. Goes silent and drops what was prepared. */
  stop: () => void;
}

/** One way of turning text into speech. It owns the sound from `start` to `stop`. */
export interface VoiceEngine {
  isSupported: () => boolean;
  /** What of `VoiceOptions` its voices follow. Settings shows only those. */
  canAdjust: { speed: boolean; pitch: boolean };
  /** The voices known by now, the best of each language first. */
  getVoices: () => Voice[];
  /** Calls back when `getVoices` has others, and returns what ends that. */
  onVoicesChange: (listener: () => void) => () => void;
  /** Called in a press, for browsers that let a page speak later only if it did so in one. */
  allowLater: () => void;
  start: (options: VoiceOptions) => VoiceOutput;
}
