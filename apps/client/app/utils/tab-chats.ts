/**
 * The chats this tab opened, so a link to one that is gone is explained only when that is news. Only
 * ids, in sessionStorage: nothing of a chat itself, and the tab closing clears them.
 */
const KEY = 'polychat-tab-chats';
const LIMIT = 200;

interface TabChat {
  id: string;
  accountId: string | null;
  /** Empty, or removed here: nobody wonders where it went. */
  isExpendable: boolean;
  isRemoved?: boolean;
}

const read = (): TabChat[] => {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    return Array.isArray(value)
      ? value.filter((chat): chat is TabChat => typeof chat?.id === 'string')
      : [];
  } catch {
    return [];
  }
};

const write = (chats: TabChat[]) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(chats.slice(0, LIMIT)));
  } catch {
    // Without sessionStorage a missing chat is only explained once too often.
  }
};

export const noteOpenChat = (accountId: string | null, id: string, isEmpty: boolean) => {
  const chats = read();
  // Its messages go before the page leaves it. One that has some again was brought back.
  if (isEmpty && chats.some((chat) => chat.id === id && chat.isRemoved)) return;
  const [first] = chats;
  if (first?.id === id && first.accountId === accountId && first.isExpendable === isEmpty) return;
  write([{ id, accountId, isExpendable: isEmpty }, ...chats.filter((chat) => chat.id !== id)]);
};

/** For chats removed in this tab, before their messages go. Without `ids`, all of them. */
export const noteRemovedChats = (ids?: ReadonlySet<string>) => {
  const chats = read();
  const removed = ids ?? new Set(chats.map(({ id }) => id));
  write([
    ...[...removed].map((id) => ({ id, accountId: null, isExpendable: true, isRemoved: true })),
    ...chats.filter(({ id }) => !removed.has(id)),
  ]);
};

/** Without its messages, a removed chat would pass for a new one. */
export const wasRemovedHere = (id: string) =>
  read().some((chat) => chat.id === id && chat.isRemoved);

/** What to say about a link to a chat that isn't here. Null when the person knows why. */
export const describeMissingChat = (accountId: string, id: string, wasIncognito: boolean) => {
  const chat = read().find((item) => item.id === id);
  if (chat?.isExpendable) return null;
  if (wasIncognito) {
    return "That chat isn't here. Incognito chats end when this tab closes or reloads.";
  }
  // Opened before the person signed in or out, which can reload the page.
  if (chat && chat.accountId !== accountId) return null;
  return "That chat isn't here. It may have been deleted, or it's in another browser or account.";
};
