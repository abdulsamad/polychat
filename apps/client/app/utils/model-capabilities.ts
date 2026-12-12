import type { modelProviderType, ReasoningLevel } from 'utils';

// Provider model lists rarely state what a model can do, so some capabilities are read from its
// id. These patterns name each family's first matching generation and every later one, so new
// releases (gpt-6.2-sol, gemini-4-argon, deepseek-v4.1-flash) match without an update.
const gpt5OrLater = /^gpt-(?:[5-9]|[1-9]\d)/i;

export const hasReasoningModelId = (provider: modelProviderType, modelId: string) => {
  if (provider === 'openai') {
    return (gpt5OrLater.test(modelId) || /^o\d/i.test(modelId)) && !/chat/i.test(modelId);
  }
  if (provider === 'google') return /gemini-(?:2\.5|[3-9]|[1-9]\d)/i.test(modelId);
  // Claude 3.7 and every model named after it (claude-sonnet-4-5, claude-opus-5-5, ...).
  if (provider === 'anthropic') {
    return /claude-(?:3-7|[4-9]|opus|sonnet|haiku|fable)/i.test(modelId);
  }
  if (provider === 'deepseek') {
    return /reasoner|reasoning|deepseek-v(?:[4-9]|[1-9]\d)/i.test(modelId);
  }
  return /reasoner|reasoning/i.test(modelId);
};

/**
 * Sampling settings the AI SDK strips before calling this model, each with the reason to show by
 * its control. OpenAI's reasoning models take neither temperature nor top P, and neither does
 * Claude while it thinks. Otherwise Claude drops top P whenever temperature is set, and every
 * profile sets one.
 */
export const getIgnoredSampling = (
  provider: modelProviderType,
  modelId: string,
  reasoning?: ReasoningLevel
): { temperature?: string; topP?: string } => {
  if (provider === 'openai' && hasReasoningModelId('openai', modelId)) {
    const reason = 'This model sets its own temperature and top P while it reasons.';
    return { temperature: reason, topP: reason };
  }
  if (provider === 'anthropic' && reasoning && reasoning !== 'none') {
    const reason = 'Claude sets its own temperature and top P while it thinks.';
    return { temperature: reason, topP: reason };
  }
  if (provider === 'anthropic') {
    return { topP: 'Claude uses temperature, so top P has no effect.' };
  }
  return {};
};

/** The highest temperature the provider accepts: Anthropic's API takes 0-1, the others 0-2. */
export const getTemperatureMax = (provider: modelProviderType | undefined) =>
  provider === 'anthropic' ? 1 : 2;

/** OpenAI's model list says nothing about image input; its vision models are known by name. */
export const hasOpenAIVisionModelId = (modelId: string) =>
  /gpt-4o|gpt-4\.1|^o[134]/i.test(modelId) || gpt5OrLater.test(modelId);
