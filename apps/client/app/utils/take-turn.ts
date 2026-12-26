/** The last send of each chat, for as long as it isn't done. */
const turns = new Map<string, Promise<unknown>>();

export const isTurnTaken = (chatId: string) => turns.has(chatId);

/**
 * Runs the sends of one chat one after another, whichever button or key they came from: a prompt
 * waiting for its files to be read must be gone before the next press looks at what is left to send.
 */
export const takeTurn = async <T>(chatId: string, send: () => Promise<T>): Promise<T> => {
  const before = turns.get(chatId);
  const turn = before ? before.then(send, send) : send();
  turns.set(chatId, turn);
  try {
    return await turn;
  } finally {
    if (turns.get(chatId) === turn) turns.delete(chatId);
  }
};
