import type { IMessage, IThreads } from '@/store';
import {
  createDemoWorkspace,
  createUpdatedDemoWorkspace,
  hasOutdatedDemoThreads,
} from '@/utils/demo-threads';
import {
  getActiveWorkspaceAccount,
  hasDismissedDemoThreads,
  updateThreadsWithMessages,
} from '@/utils/storage';

interface ExampleUpdate {
  /** All the chats, with the examples as they are now. */
  chats: IThreads;
  /** The messages of the examples that were added. */
  messages: Record<string, IMessage[]>;
  removedIds: ReadonlySet<string>;
}

/**
 * Gives an account without chats the examples, unless it removed them before, and swaps an older set
 * for the current one. Null when nothing changes. Every page that loads a workspace calls it.
 */
export const updateExampleChats = async (stored: IThreads): Promise<ExampleUpdate | null> => {
  const accountId = getActiveWorkspaceAccount();
  if (!stored.length) {
    if (await hasDismissedDemoThreads()) return null;
    // Another account's page may have opened meanwhile.
    if (getActiveWorkspaceAccount() !== accountId) return null;
    const { threads, messages } = createDemoWorkspace();
    // Another tab may have saved chats, or restored them, since the list was read.
    await updateThreadsWithMessages(({ chats }) => {
      const storedIds = new Set<string>(chats.map(({ id }) => id));
      return { chats: [...threads.filter(({ id }) => !storedIds.has(id)), ...chats], messages };
    });
    return { chats: threads, messages, removedIds: new Set() };
  }
  if (!hasOutdatedDemoThreads(stored)) return null;

  // The visitor's own chats stay as they are.
  const { threads, messages } = createUpdatedDemoWorkspace(stored);
  const removedIds = new Set<string>(
    stored.filter(({ metadata }) => metadata.isDemo).map(({ id }) => id)
  );
  await updateThreadsWithMessages(({ chats }) => ({
    chats: [...chats.filter(({ metadata }) => !metadata.isDemo), ...threads],
    messages: { ...Object.fromEntries([...removedIds].map((id) => [id, []])), ...messages },
  }));
  return {
    chats: [...stored.filter(({ id }) => !removedIds.has(id)), ...threads],
    messages,
    removedIds,
  };
};
