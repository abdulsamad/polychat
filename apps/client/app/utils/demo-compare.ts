import type { ICompareRun } from '@/utils/lforage';

/** The example run opened by /compare?example=1. Never saved to history and never voted on. */
export const DEMO_COMPARE_PARAM = 'example';

/**
 * A real run captured on 2026-12-12, kept word for word. The two Gemini models are the ones free
 * users get, captured with a key because free models need sign-in; Gemma runs only on an own key.
 */
export const createDemoCompareRun = (): ICompareRun => ({
  id: 'demo-compare',
  timestamp: 1_797_087_072_357,
  prompt: "Write a 2-line text apologizing for missing my friend's birthday.",
  winner: null,
  isExample: true,
  columns: [
    {
      id: 'demo-compare-flash-lite',
      model: 'gemini-3.5-flash-lite',
      modelLabel: 'Gemini 3.5 Flash Lite',
      provider: 'google',
      isFree: true,
      status: 'done',
      content:
        "I am so sorry I missed your birthday! Wishing you an amazing year ahead, and let's celebrate soon.",
      ttftMs: 492,
      totalMs: 667,
      usage: {
        inputTokens: 79,
        outputTokens: 23,
        totalTokens: 102,
        reasoningTokens: 0,
        cachedInputTokens: 0,
      },
      finishReason: 'stop',
    },
    {
      id: 'demo-compare-flash',
      model: 'gemini-3.8-flash',
      modelLabel: 'Gemini 3.8 Flash',
      provider: 'google',
      isFree: true,
      status: 'done',
      content:
        "I’m so sorry I missed wishing you on your birthday—belated happy birthday! \nLet's catch up soon so I can make it up to you; the treat is completely on me.",
      ttftMs: 36_454,
      totalMs: 36_573,
      usage: {
        inputTokens: 79,
        outputTokens: 392,
        totalTokens: 471,
        reasoningTokens: 350,
        cachedInputTokens: 0,
      },
      finishReason: 'stop',
    },
    {
      id: 'demo-compare-gemma',
      model: 'gemma-4-31b-it',
      modelLabel: 'Gemma 4 31B IT',
      provider: 'google',
      isFree: false,
      status: 'done',
      content:
        "Depending on your relationship with the friend, here are a few options:\n\n**Option 1: Sincere**\nI'm so sorry I missed your birthday! I hope you had a wonderful day, and I can't wait to make it up to you soon.\n\n**Option 2: Casual**\nHappy belated birthday! So sorry for the slip-up—let's catch up soon, treat's on me!\n\n**Option 3: Short & Sweet**\nReally sorry I missed your special day. Sending you lots of love and a big belated wish!",
      reasoningStartMs: 19_338,
      ttftMs: 28_227,
      totalMs: 31_167,
      usage: {
        inputTokens: 80,
        outputTokens: 431,
        totalTokens: 511,
        reasoningTokens: 311,
        cachedInputTokens: 0,
      },
      finishReason: 'stop',
    },
  ],
});
