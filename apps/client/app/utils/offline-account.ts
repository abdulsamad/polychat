import { isOffline } from '@/utils/connection';
import { getDeviceStorage } from '@/utils/storage-keys';

/**
 * Whose chats open until Clerk says who is here: the account it last named. That is for a moment as the
 * app starts, and for longer when sign-in can't load. It opens what this browser keeps and nothing
 * else: the server still wants Clerk's token.
 */

const LAST_ACCOUNT_KEY = 'last-account';
const SIGNED_OUT = 'signed-out';
/** Clerk's cookie for its servers, up to its value: 0, or since when someone is signed in. */
const SIGN_IN_COOKIE = String.raw`(?:^|;\s*)__client_uat(?:_[^=;]*)?=`;

export interface OfflineAccount {
  /** Null when nobody was signed in. */
  userId: string | null;
}

let account: OfflineAccount | null = null;
let isPending = false;
let isRetrying = false;
let isStuck = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export const onOfflineAccountChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The account standing in for sign-in, or null while Clerk decides. */
export const getOfflineAccount = () => account;

/** Whether the account stands in only until Clerk, still loading, has answered. */
export const isSignInPending = () => isPending;

/** Resolves once Clerk has said who is here. Rejects when sign-in can't be reached. */
export const whenSignInAnswers = () =>
  new Promise<void>((resolve, reject) => {
    const settle = () => {
      if (isPending) return;
      stop();
      if (account) reject(new Error("Free models can't reply until sign-in can be reached."));
      else resolve();
    };
    const stop = onOfflineAccountChange(settle);
    settle();
  });

/** Whether Clerk is being asked again. */
export const isSignInRetrying = () => isRetrying;
export const setSignInRetrying = (next: boolean) => {
  if (isRetrying === next) return;
  isRetrying = next;
  notify();
};

/** Whether an attempt never ended. Another would wait for it, so only a reload helps. */
export const isSignInStuck = () => isStuck;
export const setSignInStuck = (next: boolean) => {
  if (isStuck === next) return;
  isStuck = next;
  notify();
};

/** Null for someone signed out, whose chats of before must then stay closed. */
export const rememberAccount = (userId: string | null) => {
  try {
    getDeviceStorage().setItem(LAST_ACCOUNT_KEY, userId ?? SIGNED_OUT);
  } catch {
    // Site storage is blocked, and nothing opens offline.
  }
};

/**
 * A script for index.html (AppShell), which marks the page before any code has run when it will open
 * signed out. It decides as `startEarlyAccount` does.
 */
export const MARK_SIGNED_OUT = `try{const last=localStorage.getItem('${LAST_ACCOUNT_KEY}');if((!last||last==='${SIGNED_OUT}')&&!/${SIGN_IN_COOKIE}[1-9]/.test(document.cookie))document.documentElement.dataset.account='out'}catch{}`;

/**
 * Whether someone is signed in, by Clerk's cookie. Undefined without one. Another site under the same domain can have its own, so it only ever delays an account.
 */
const readSignInCookie = () => {
  const times = [...document.cookie.matchAll(new RegExp(`${SIGN_IN_COOKIE}(\\d+)`, 'g'))];
  return times.length ? times.some(([, time]) => time !== '0') : undefined;
};

/**
 * Opens the last account as the app starts, so its chats don't wait for Clerk. Where Clerk's cookie
 * says otherwise, as just after signing in, none opens until Clerk has answered. With no account known
 * nobody has signed in here, so the app opens signed out.
 */
export const startEarlyAccount = () => {
  if (account || isOffline()) return;
  try {
    const last = getDeviceStorage().getItem(LAST_ACCOUNT_KEY);
    const userId = last === SIGNED_OUT ? null : last;
    const isSignedIn = readSignInCookie();
    if (isSignedIn !== undefined && isSignedIn !== Boolean(userId)) return;
    account = { userId };
    isPending = true;
    notify();
  } catch {
    // Site storage is blocked, and Clerk decides.
  }
};

/**
 * Opens the last account when sign-in can't load. Does nothing when none is known: any chats shown
 * could be the wrong ones.
 */
export const startOfflineAccount = () => {
  if (account) {
    if (!isPending) return;
    isPending = false;
    notify();
    return;
  }
  let last: string | null = null;
  try {
    last = getDeviceStorage().getItem(LAST_ACCOUNT_KEY);
  } catch {
    // As above.
  }
  if (!last) return;
  account = { userId: last === SIGNED_OUT ? null : last };
  notify();
};

/** Closes the account that stands in here once it is no longer the one of this browser. */
export const followSignOut = () => {
  const check = () => {
    if (!account?.userId) return;
    try {
      if (getDeviceStorage().getItem(LAST_ACCOUNT_KEY) === account.userId) return;
    } catch {
      // It can't be told any more whose chats these are.
    }
    account = { userId: null };
    notify();
  };
  window.addEventListener('storage', check);
  // A page that Back brings back was told nothing meanwhile.
  window.addEventListener('pageshow', check);
  return () => {
    window.removeEventListener('storage', check);
    window.removeEventListener('pageshow', check);
  };
};

export const endOfflineAccount = () => {
  if (!account) return;
  account = null;
  isPending = false;
  notify();
};

/**
 * Why a request can't go now, asked before anything in the chat changes. Ollama runs on this device,
 * so it needs no connection.
 */
export const getRequestProblem = (provider: string, hasOwnKey: boolean) => {
  if (provider === 'ollama') return undefined;
  if (isOffline()) return "Not sent. You're offline.";
  if (account && !isPending && !hasOwnKey) {
    return "Free models can't reply until sign-in can be reached. Try again in a moment, or use your own key.";
  }
  return undefined;
};
