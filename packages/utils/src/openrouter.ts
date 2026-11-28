/** PolyChat's public address. OpenRouter credits usage to the app this URL names. */
export const POLYCHAT_APP_URL = 'https://polychat.abdulsamad.dev';

/**
 * Headers that credit a request to PolyChat in OpenRouter's activity, analytics and rankings.
 * OpenRouter attributes usage only when HTTP-Referer is set; a title on its own is ignored.
 * Both headers are on OpenRouter's CORS allow list, so browser (BYOK) requests send them too.
 */
export const OPENROUTER_APP_HEADERS = {
  'HTTP-Referer': POLYCHAT_APP_URL,
  'X-OpenRouter-Title': 'PolyChat',
} as const;
