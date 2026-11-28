import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { OPENROUTER_APP_HEADERS } from 'utils';

// The shared server only hosts the models marked enabled in the catalog: Gemini through
// Google directly, everything else through OpenRouter. Other providers are BYOK only and
// run in the browser.
export const googleClient = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY,
});

export const openRouterClient = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
  headers: OPENROUTER_APP_HEADERS,
});
