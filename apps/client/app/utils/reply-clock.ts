import type { ReplyPhase } from 'utils';

/** In ms. */
export interface ReplyTiming {
  /** From sending to the answer's first word. */
  ttftMs?: number;
  totalMs: number;
  /**
   * What the total went to. All three are there or none is: replies from before they were recorded
   * can't be split. The rest of the total went to waiting for the model.
   */
  thinkingMs?: number;
  toolsMs?: number;
  writingMs?: number;
}

/**
 * Adds up what a reply's time goes to, from the moments the model turns to something else. It reads
 * the reply's own time, which stands still while the reply waits for the person.
 */
export const createReplyClock = (getElapsedMs: () => number) => {
  const spent: Record<ReplyPhase, number> = { waiting: 0, thinking: 0, tools: 0, writing: 0 };
  let phase: ReplyPhase = 'waiting';
  let since = 0;
  let lastStep = { ...spent };

  const enter = (next: ReplyPhase) => {
    const now = getElapsedMs();
    spent[phase] += now - since;
    since = now;
    phase = next;
  };

  return {
    enter,
    /** Some providers say that thinking ended only once a tool runs, which then goes on. */
    endThinking: () => {
      if (phase === 'thinking') enter('waiting');
    },
    /** So far. */
    read: () => {
      enter(phase);
      return {
        thinkingMs: Math.max(0, spent.thinking),
        toolsMs: Math.max(0, spent.tools),
        writingMs: Math.max(0, spent.writing),
      };
    },
    /** The thinking and writing since the last call: that of one request, asked at its end. */
    endStep: () => {
      enter(phase);
      const step = {
        thinkingMs: spent.thinking - lastStep.thinking,
        writingMs: spent.writing - lastStep.writing,
      };
      lastStep = { ...spent };
      return step;
    },
  };
};

/** A reply's own time in ms, from now on. It stands still during a wait that isn't the model's. */
export const createReplyTime = (now = () => performance.now()) => {
  const startedAt = now();
  const waits = new Set<symbol>();
  let pausedMs = 0;
  let pausedAt: number | undefined;

  return {
    getElapsedMs: () => Math.round((pausedAt ?? now()) - startedAt - pausedMs),
    /** Gives back what ends the wait. Several can overlap. */
    pause: () => {
      const wait = Symbol('wait');
      waits.add(wait);
      pausedAt ??= now();
      return () => {
        if (!waits.delete(wait) || waits.size || pausedAt === undefined) return;
        pausedMs += now() - pausedAt;
        pausedAt = undefined;
      };
    },
  };
};
