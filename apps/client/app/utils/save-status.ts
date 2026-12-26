export type SavedPart = 'messages' | 'chats' | 'settings';
/**
 * Whether the browser said it was out of space (a full disk often fails without saying so), or a
 * newer version in another tab took over the database.
 */
type SaveFailure = 'full' | 'outdated' | 'unknown';
export type FailedSaves = Readonly<Partial<Record<SavedPart, SaveFailure>>>;

/** The error and those it wraps: Dexie hands on the browser's own inside one or two of its own. */
const unwrap = (error: unknown): unknown[] => {
  if (typeof error !== 'object' || error === null) return [];
  const { inner, failures } = error as { inner?: unknown; failures?: unknown };
  return [
    error,
    ...(inner === error ? [] : unwrap(inner)),
    ...(Array.isArray(failures) ? failures.flatMap(unwrap) : []),
  ];
};

const isNamed = (error: unknown, name: string) =>
  unwrap(error).some((each) => (each as { name?: unknown }).name === name);

/** Whether the browser said it had no room. Use it for every write, whatever made it. */
export const isStorageFull = (error: unknown) => isNamed(error, 'QuotaExceededError');

/** Whether this tab had to let go of the database for a newer version in another one. */
export const isStorageOutdated = (error: unknown) => isNamed(error, 'DatabaseClosedError');

/** The problem, with what to do about it: that there is no room, or `otherwise`. */
export const describeSaveProblem = (problem: string, error: unknown, otherwise = '') =>
  `${problem} ${isStorageFull(error) ? 'Your browser is out of space. Delete chats with large files or videos, then try again.' : otherwise}`.trim();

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
  const failure = isStorageOutdated(error) ? 'outdated' : isStorageFull(error) ? 'full' : 'unknown';
  // Once known to be full, it stays said until a save works.
  if (failedSaves[part] === failure || (failedSaves[part] === 'full' && failure === 'unknown')) {
    return;
  }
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
  if (failures.includes('outdated')) {
    return {
      title: 'This tab can no longer save',
      text: 'PolyChat was updated in another tab. Copy anything you still need, then reload this one.',
      needsReload: true,
    };
  }
  return {
    title: `Your latest ${what} ${hasRetried ? 'still ' : ''}aren't saved`,
    text: [
      "They're still in this tab, so keep it open.",
      failures.includes('full')
        ? 'There is no space left for PolyChat. Free some up on this device, or delete chats with large files or videos.'
        : 'If this device is low on space, free some up, or delete chats with large files or videos.',
      hasChats && 'To keep a copy now, export the chat from its menu.',
    ]
      .filter(Boolean)
      .join(' '),
  };
};
