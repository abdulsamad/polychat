import { POLYCHAT_APP_NAME } from 'utils';

/**
 * Connecting OpenRouter by signing in instead of pasting a key (OAuth PKCE,
 * https://openrouter.ai/docs/use-cases/oauth-pkce). The browser trades the returned code for a
 * key the person owns, so the key never reaches our servers. OpenRouter sends the person back to
 * the callback route (`routes/connect-openrouter.tsx`), which finishes here.
 */
export const OPENROUTER_CALLBACK_PATH = '/connect/openrouter';

const AUTH_URL = 'https://openrouter.ai/auth';
const EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
// sessionStorage: the verifier stays in this tab and is used once.
const PENDING_KEY = 'openrouter-sign-in';

interface PendingSignIn {
  verifier: string;
  state: string;
  returnTo: string;
  // The key goes only to the account that asked for it.
  accountId: string;
}

export type OpenRouterSignInResult = { returnTo: string } & ({ key: string } | { error: string });

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** A path on this site, so coming back can never leave it. */
const toLocalPath = (path: unknown) =>
  typeof path === 'string' && path.startsWith('/') && !/^\/[/\\]/.test(path) ? path : '/';

const takePending = (): PendingSignIn | null => {
  try {
    const stored = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    const pending: unknown = stored ? JSON.parse(stored) : null;
    if (!pending || typeof pending !== 'object') return null;
    const { verifier, state, returnTo, accountId } = pending as Partial<PendingSignIn>;
    if (typeof verifier !== 'string' || typeof state !== 'string') return null;
    if (typeof accountId !== 'string') return null;
    return { verifier, state, returnTo: toLocalPath(returnTo), accountId };
  } catch {
    return null;
  }
};

/**
 * Leaves for OpenRouter's sign-in for this account. `returnTo` is the page to come back to
 * afterwards.
 */
export const startOpenRouterSignIn = async (returnTo: string, accountId: string) => {
  const verifier = randomToken();
  const state = randomToken();
  const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const pending: PendingSignIn = { verifier, state, returnTo: toLocalPath(returnTo), accountId };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    callback_url: new URL(OPENROUTER_CALLBACK_PATH, window.location.origin).href,
    code_challenge: base64url(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
    state,
    // Names the key in the person's OpenRouter account, so they can find and revoke it there.
    key_label: POLYCHAT_APP_NAME,
  }).toString();
  window.location.assign(url);
};

/**
 * Trades the callback's code for the person's key. Each sign-in finishes once, and only for the
 * account that started it.
 */
export const finishOpenRouterSignIn = async (
  search: string,
  accountId: string
): Promise<OpenRouterSignInResult> => {
  // Pressing Back, reloading, or finishing in a tab OpenRouter opened (its sign-up email does).
  const reused = 'This link was already used or opened in another tab.';
  const pending = takePending();
  if (!pending) return { returnTo: '/', error: reused };
  const { verifier, state, returnTo } = pending;
  const params = new URLSearchParams(search);
  const code = params.get('code');
  if (!code) return { returnTo, error: "The sign-in was cancelled or didn't finish." };
  if (params.get('state') !== state) return { returnTo, error: reused };
  // Another account signed in meanwhile, in another tab: no key is made for it.
  if (pending.accountId !== accountId) {
    return { returnTo, error: 'This sign-in started under a different account.' };
  }

  let response: Response;
  try {
    response = await fetch(EXCHANGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      // A stalled request ends in an error to retry, not an endless spinner.
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { returnTo, error: "Couldn't reach OpenRouter. Check your connection." };
  }
  const body = (await response.json().catch(() => null)) as {
    key?: unknown;
    error?: { message?: unknown };
  } | null;
  if (response.ok && typeof body?.key === 'string' && body.key) {
    return { returnTo, key: body.key };
  }
  const reason = typeof body?.error?.message === 'string' ? ` (${body.error.message})` : '';
  return { returnTo, error: `OpenRouter couldn't finish the sign-in${reason}.` };
};
