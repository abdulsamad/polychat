export type SavedPart = 'messages' | 'chats' | 'settings';
/**
 * Whether the browser said it was out of space (a full disk often fails without saying so), or
 * another tab kept the lock.
 */
type SaveFailure = 'full' | 'blocked' | 'unknown';
export type FailedSaves = Readonly<Partial<Record<SavedPart, SaveFailure>>>;

/** Another tab kept a lock for too long, so nothing was written. */
export class SaveBlockedError extends Error {
  name = 'SaveBlockedError';
}

let failedSaves: FailedSaves = {};
const listeners = new Set<() => void>();

const update = (next: FailedSaves) => {
  failedSaves = next;
  listeners.forEach((listener) => listener());
};

/** What this tab holds and couldn't store. The save queue in the store keeps it up to date. */
export const getFailedSaves = () => failedSaves;

export const onFailedSavesChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const noteFailedSave = (part: SavedPart, error: unknown) => {
  const failure =
    error instanceof DOMException && error.name === 'QuotaExceededError'
      ? 'full'
      : error instanceof SaveBlockedError
        ? 'blocked'
        : 'unknown';
  // Once known to be full, it stays said until a save works.
  if (failedSaves[part] === failure || failedSaves[part] === 'full') return;
  update({ ...failedSaves, [part]: failure });
};

export const noteSaved = (part: SavedPart) => {
  if (!failedSaves[part]) return;
  const { [part]: _saved, ...rest } = failedSaves;
  update(rest);
};

export const forgetFailedSaves = () => {
  if (Object.keys(failedSaves).length) update({});
};

/** Undefined when everything is saved. */
export const describeFailedSaves = (
  { messages, chats, settings }: FailedSaves,
  hasRetried = false
) => {
  if (!messages && !chats && !settings) return undefined;
  const hasChats = Boolean(messages || chats);
  const what = [messages ? 'messages' : chats && 'chat changes', settings && 'settings']
    .filter(Boolean)
    .join(' and ');
  const failures = [messages, chats, settings];
  return {
    title: `Your latest ${what} ${hasRetried ? 'still ' : ''}aren't saved`,
    text: [
      "They're still in this tab, so keep it open.",
      failures.includes('full')
        ? 'There is no space left for PolyChat. Free some up on this device, or delete chats with large files or videos.'
        : failures.includes('blocked')
          ? 'Another PolyChat tab is holding up saving. Wait for it to finish or close it, then try again.'
          : 'If this device is low on space, free some up, or delete chats with large files or videos.',
      hasChats && 'To keep a copy now, export the chat from its menu.',
    ]
      .filter(Boolean)
      .join(' '),
  };
};
