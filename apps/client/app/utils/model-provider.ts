import { supportedModels, type availableModelsType, type modelProviderType } from 'utils';

import type { ByokProvider } from './byok-vault';

/** Whose a model is by its name, for chats saved without a provider on a model no longer offered. */
const MAKERS: readonly (readonly [RegExp, ByokProvider])[] = [
  [/^(gemini|nano-banana)/, 'google'],
  [/^(gpt|dall-e)/, 'openai'],
  [/^claude/, 'anthropic'],
  [/^mistral/, 'mistral'],
  [/^deepseek/, 'deepseek'],
];

/** Never throws: opening a chat asks it, and an old chat must still open. */
export const providerForModel = (
  model: availableModelsType,
  explicitProvider?: modelProviderType
): ByokProvider => {
  if (explicitProvider) return explicitProvider;
  const definition = supportedModels.find((entry) => entry.name === model);
  if (definition) return definition.provider;
  // OpenRouter has models of every maker.
  return MAKERS.find(([name]) => name.test(model))?.[1] ?? 'openrouter';
};
