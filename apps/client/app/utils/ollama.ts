/**
 * Ollama runs on the user's own machine or server, so the browser talks to it directly. Its
 * "credential" in the BYOK vault is the server URL rather than an API key.
 */
export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

/**
 * Turns what people paste (a bare host, a trailing slash, the /v1 or /api path) into the base
 * URL Ollama's endpoints hang off. Blank means the default local server. Returns undefined for
 * anything that is not a plain http(s) URL; fetch rejects URLs with credentials in them.
 */
export const normalizeOllamaUrl = (value: string) => {
  const trimmed = value.trim() || DEFAULT_OLLAMA_URL;
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    const path = url.pathname.replace(/\/+$/, '').replace(/\/(?:v1|api)$/, '');
    return `${url.origin}${path}`;
  } catch {
    return undefined;
  }
};

/** Origins Ollama accepts without OLLAMA_ORIGINS: localhost and 127.0.0.1 on any port. */
const isDefaultAllowedOrigin = (hostname: string) =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';

/**
 * The shell command that lets this site reach Ollama, or undefined when Ollama already allows
 * it (the app itself is served from localhost).
 */
export const getOllamaOriginsCommand = () => {
  if (typeof window === 'undefined' || isDefaultAllowedOrigin(window.location.hostname)) {
    return undefined;
  }
  return `OLLAMA_ORIGINS=${window.location.origin} ollama serve`;
};

/** Resolves to Ollama's version, or undefined when the server cannot be reached from here. */
export const pingOllama = async (baseUrl: string, timeoutMs = 3000) => {
  try {
    const response = await fetch(`${baseUrl}/api/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    const { version } = (await response.json()) as { version?: unknown };
    return typeof version === 'string' ? version : 'unknown';
  } catch {
    return undefined;
  }
};
