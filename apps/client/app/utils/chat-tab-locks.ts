/**
 * Chats that one tab is sending in. That tab holds a Web Lock per chat until its prompts there
 * have gone and been saved; other tabs leave the chat alone meanwhile (no sending, no saving
 * over it) and load it again once the lock is free. A tab that closes lets go of its locks, so
 * what it left behind is offered as Not sent in the tabs still open.
 *
 * A lock alone can't say when one is taken, so the taking tab also announces it on a
 * BroadcastChannel. Without either API, tabs don't coordinate, as before.
 */
/** Said wherever a chat in use in another tab is shown. */
export const BUSY_ELSEWHERE_TEXT =
  'This chat is in use in another tab. It updates here when that tab is done.';
/** Said when something is refused in such a chat. */
export const BUSY_ELSEWHERE_REFUSAL =
  "This chat is in use in another tab. Try again when it's done there.";

const PREFIX = 'polychat-chat:';
const CHANNEL = 'polychat-chats';

const lockName = (accountId: string, threadId: string) => `${PREFIX}${accountId}:${threadId}`;

const isSupported = () =>
  typeof navigator !== 'undefined' &&
  Boolean(navigator.locks) &&
  typeof BroadcastChannel !== 'undefined';

interface BusyMessage {
  accountId: string;
  threadId: string;
}

let channel: BroadcastChannel | undefined;
const getChannel = () => (channel ??= new BroadcastChannel(CHANNEL));

interface HeldLock {
  release: () => void;
  /** Whether it was granted: one still being asked for is another tab's until then. */
  granted: boolean;
  /** Resolves once that is known. */
  answered: Promise<void>;
}

/** Locks this tab holds or is asking for, by name. */
const held = new Map<string, HeldLock>();
/** Each lock's last request, which ends once the lock is really let go. */
const settling = new Map<string, Promise<unknown>>();

/** Why this tab can't send in a chat it meant to: taken over, or already in use elsewhere. */
export type ChatLockLoss = 'taken-over' | 'in-use';
type LostListener = (accountId: string, threadId: string, reason: ChatLockLoss) => void;
const lostListeners = new Set<LostListener>();

/** Calls `onLost` when this tab can't keep or get a chat it was sending in. */
export const onChatLockLost = (onLost: LostListener) => {
  lostListeners.add(onLost);
  return () => {
    lostListeners.delete(onLost);
  };
};

const NOT_FREE = Symbol('not free');
/** A tab waiting for the chat holds it for a moment when it frees; it is asked once more. */
const RETRY_MS = 150;

/**
 * Takes the chat's lock for this tab, if it doesn't hold it already. A chat another tab is
 * using is not waited for: this tab can't send in it, and `onChatLockLost` says so.
 */
export const holdChatLock = (accountId: string, threadId: string) => {
  if (!isSupported()) return;
  const name = lockName(accountId, threadId);
  if (held.has(name)) return;
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const entry: HeldLock = { release, granted: false, answered };
  held.set(name, entry);
  const lose = (reason: ChatLockLoss) => {
    if (held.get(name) !== entry) return;
    held.delete(name);
    lostListeners.forEach((listener) => listener(accountId, threadId, reason));
  };
  const attempt = (triesLeft: number): Promise<unknown> =>
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        // Let go before it was even granted: nothing to hold.
        if (held.get(name) !== entry) return undefined;
        if (!lock) return NOT_FREE;
        entry.granted = true;
        answer();
        getChannel().postMessage({ accountId, threadId } satisfies BusyMessage);
        return done;
      })
      .then((result) => {
        if (result !== NOT_FREE) return undefined;
        if (!triesLeft) return lose('in-use');
        return new Promise((resolve) => setTimeout(resolve, RETRY_MS)).then(() =>
          held.get(name) === entry ? attempt(triesLeft - 1) : undefined
        );
      });
  // This tab's last hold on it may still be letting go; that isn't another tab using it.
  const request = (settling.get(name) ?? Promise.resolve())
    .then(() => (held.get(name) === entry ? attempt(1) : undefined))
    .catch((error: unknown) => {
      // Taken by another tab ("Use it here"), which now uses the chat.
      if (error instanceof DOMException && error.name === 'AbortError') lose('taken-over');
      else if (held.get(name) === entry) held.delete(name);
    });
  settling.set(name, request);
  void request.then(() => {
    answer();
    if (settling.get(name) === request) settling.delete(name);
  });
};

/**
 * Takes the chat over from the tab using it, which stops sending in it, and lets go at once so
 * this tab's wait for it ends and loads it.
 */
export const takeOverChat = async (accountId: string, threadId: string) => {
  if (!isSupported()) return;
  try {
    await navigator.locks.request(lockName(accountId, threadId), { steal: true }, () => undefined);
  } catch {
    // Nothing held it any more.
  }
};

/** Whether no other tab can be using the chat, since this one has its lock. */
export const hasChatLock = (accountId: string, threadId: string) =>
  Boolean(held.get(lockName(accountId, threadId))?.granted);

/** Resolves once this tab got the chat's lock, or didn't. At once when it isn't asking for it. */
export const waitForChatLock = async (accountId: string, threadId: string) =>
  held.get(lockName(accountId, threadId))?.answered;

/** Lets the chat's lock go (or stops asking for it), so other tabs load what this one saved. */
export const releaseChatLock = (accountId: string, threadId: string) => {
  const name = lockName(accountId, threadId);
  held.get(name)?.release();
  held.delete(name);
};

/** The account's chats another tab is sending in now. */
export const getChatsBusyElsewhere = async (accountId: string) => {
  if (!isSupported()) return [];
  try {
    const { held: locks = [] } = await navigator.locks.query();
    const prefix = `${PREFIX}${accountId}:`;
    return locks.flatMap(({ name }) =>
      name?.startsWith(prefix) && !held.get(name)?.granted ? [name.slice(prefix.length)] : []
    );
  } catch {
    return [];
  }
};

/** Calls `onBusy` when another tab starts sending in one of the account's chats. */
export const onChatBusyElsewhere = (accountId: string, onBusy: (threadId: string) => void) => {
  if (!isSupported()) return () => {};
  const listener = ({ data }: MessageEvent<BusyMessage>) => {
    if (data?.accountId === accountId && typeof data.threadId === 'string') onBusy(data.threadId);
  };
  getChannel().addEventListener('message', listener);
  return () => getChannel().removeEventListener('message', listener);
};

/**
 * Resolves true once no tab is sending in the chat (taking its lock for a moment, then letting
 * go), or false if `signal` aborts first.
 */
export const waitUntilChatFree = async (
  accountId: string,
  threadId: string,
  signal: AbortSignal
) => {
  if (!isSupported()) return true;
  try {
    await navigator.locks.request(lockName(accountId, threadId), { signal }, () => undefined);
    return true;
  } catch {
    return false;
  }
};
