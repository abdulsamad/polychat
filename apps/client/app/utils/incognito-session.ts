/**
 * The ids of this tab's incognito chats that had messages, so a reload can say why one is gone.
 * Only ids, in sessionStorage: nothing of the chat itself, and the tab closing clears them.
 */
const KEY = 'polychat-incognito-chats';
const LIMIT = 50;

const read = (): string[] => {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

export const rememberIncognitoChats = (ids: string[]) => {
  if (!ids.length) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...new Set([...ids, ...read()])].slice(0, LIMIT)));
  } catch {
    // Without sessionStorage a reload just opens a new chat, without the notice.
  }
};

export const wasIncognitoChat = (id: string) => read().includes(id);
