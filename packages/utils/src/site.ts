/** PolyChat's name, as it appears in page titles, link previews and provider dashboards. */
export const POLYCHAT_APP_NAME = 'PolyChat';

/**
 * PolyChat's public address: the canonical origin for page links, the sitemap and OpenRouter's
 * usage credit. Copies of the site on other hosts point back here.
 */
export const POLYCHAT_APP_URL = 'https://polychat.abdulsamad.dev';

/** What PolyChat does, sized for a search result snippet (150-160 characters). */
export const POLYCHAT_APP_DESCRIPTION =
  'Chat with Gemini, GPT, Claude, Mistral, DeepSeek and local Ollama models in one app. Start free or bring your own API keys. Your chats stay in your browser.';

/** What the browser's install dialog says, which cuts it off after 300 characters. */
export const POLYCHAT_INSTALL_DESCRIPTION =
  'Chat with Gemini, GPT, Claude, Mistral, DeepSeek and local Ollama models in one app. Ask about your files, make charts and images, search the web and compare answers side by side. Start free or bring your own API keys. Your chats stay in your browser.';

/** Who runs PolyChat and how to reach them, as the privacy and terms pages name them. */
export const POLYCHAT_OPERATOR = 'Abdul Samad';
/** In parts, joined only on the page, so address collectors don't find it in the code or bundle. */
export const POLYCHAT_CONTACT_PARTS = ['hello+polychat', 'abdulsamad.dev'] as const;
