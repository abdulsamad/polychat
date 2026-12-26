import type { ICompareRun } from '@/utils/storage';

/** The example run opened by /compare?example=1. Never saved to history and never voted on. */
export const DEMO_COMPARE_PARAM = 'example';

/**
 * A real run captured on 2026-12-23, kept word for word. Gemini 4 Hydrogen is one free users get,
 * captured with a key because free models need sign-in; the other two run only on an own key.
 */
export const createDemoCompareRun = (): ICompareRun => ({
  id: 'demo-compare',
  timestamp: 1798039019238,
  prompt: 'Write a funny out-of-office reply in 2 sentences.',
  winner: null,
  isExample: true,
  columns: [
    {
      id: 'demo-compare-gemini',
      model: 'gemini-4-hydrogen',
      modelLabel: 'Gemini 4 Hydrogen',
      provider: 'google',
      isFree: true,
      status: 'done',
      content:
        "I am currently out of the office with limited access to my inbox and unlimited access to snacks. If this is an emergency, please contact [Colleague's Name], otherwise I will get back to you next week once I figure out my password again.",
      ttftMs: 8214,
      totalMs: 8454,
      usage: {
        inputTokens: 480,
        outputTokens: 588,
        totalTokens: 1068,
        reasoningTokens: 536,
        cachedInputTokens: 0,
      },
      finishReason: 'stop',
    },
    {
      id: 'demo-compare-gpt',
      model: 'openai/gpt-6.2-sol',
      modelLabel: 'OpenAI: GPT-6.2 Sol',
      provider: 'openrouter',
      isFree: false,
      status: 'done',
      content:
        'I’m out of office and giving my inbox a chance to miss me. I’ll reply when I’m back, unless my inbox has learnt to answer its own emails by then.',
      ttftMs: 968,
      totalMs: 1555,
      usage: {
        inputTokens: 427,
        outputTokens: 40,
        totalTokens: 467,
        reasoningTokens: 0,
        cachedInputTokens: 0,
      },
      costUsd: 0.001254,
      finishReason: 'stop',
    },
    {
      id: 'demo-compare-claude',
      model: 'anthropic/claude-sonnet-5.6',
      modelLabel: 'Anthropic: Claude Sonnet 5.6',
      provider: 'openrouter',
      isFree: false,
      status: 'done',
      content:
        '"Thank you for your email. I\'m currently out of the office, bravely testing how long a person can survive on snacks and naps without once saying "let\'s circle back," and I\'ll reply when I return on [date], or when the snacks run out."',
      ttftMs: 714,
      totalMs: 1410,
      usage: {
        inputTokens: 953,
        outputTokens: 73,
        totalTokens: 1026,
        reasoningTokens: 0,
        cachedInputTokens: 0,
      },
      costUsd: 0.002636,
      finishReason: 'stop',
    },
  ],
});
