import type { ReasoningLevel } from './models';
import { POLYCHAT_APP_NAME, POLYCHAT_APP_URL } from './site';

/**
 * Headers that credit a request to PolyChat in OpenRouter's activity, analytics and rankings.
 * OpenRouter attributes usage only when HTTP-Referer is set; a title on its own is ignored.
 * Both headers are on OpenRouter's CORS allow list, so browser (BYOK) requests send them too.
 */
export const OPENROUTER_APP_HEADERS = {
  'HTTP-Referer': POLYCHAT_APP_URL,
  'X-OpenRouter-Title': POLYCHAT_APP_NAME,
} as const;

/**
 * A thinking level as OpenRouter provider options. OpenRouter's AI SDK provider ignores the SDK's
 * own reasoning setting and reads the level from here instead.
 */
export const openRouterReasoning = (reasoning: ReasoningLevel | undefined) =>
  reasoning ? { openrouter: { reasoning: { effort: reasoning } } } : undefined;
