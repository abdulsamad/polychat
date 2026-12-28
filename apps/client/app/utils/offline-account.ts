import { isOffline } from '@/utils/connection';
import { getDeviceStorage } from '@/utils/storage-keys';

/**
 * Whose chats open while sign-in can't load. Without a connection Clerk can't say who is here, so the
 * account it last named does, until it can. It opens what this browser keeps and nothing else: the
 * server still wants Clerk's token.
 */

const LAST_ACCOUNT_KEY = 'last-account';
const SIGNED_OUT = 'signed-out';

export interface OfflineAccount {
  /** Null when nobody was signed in. */
  userId: string | null;
}

let account: OfflineAccount | null = null;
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

/** Opens the last account. Does nothing when none is known: any chats shown could be the wrong ones. */
export const startOfflineAccount = () => {
  if (account) return;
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
  notify();
};

/**
 * Why a request can't go now, asked before anything in the chat changes. Ollama runs on this device,
 * so it needs no connection.
 */
export const getRequestProblem = (provider: string, hasOwnKey: boolean) => {
  if (provider === 'ollama') return undefined;
  if (isOffline()) return "Not sent. You're offline.";
  if (account && !hasOwnKey) {
    return "Free models can't reply until sign-in can be reached. Try again in a moment, or use your own key.";
  }
  return undefined;
};
