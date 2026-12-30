import { cleanMemory, MAX_MEMORIES, MAX_MEMORY_CHARS, usesProjectInstructions } from 'utils';

import type { IConfig, IThreads } from '@/store';
import { isFreeOpenRouterModel, type PriceTable } from '@/utils/model-pricing';

/** Something a person wants known in all their chats. It is sent with the instructions. */
export interface Memory {
  id: string;
  text: string;
  createdAt: number;
}

/** One being changed, with its text so far. */
export interface MemoryEdit extends Memory {
  savedText: string;
}

/** One just deleted, which can be brought back. */
export interface DeletedMemory extends Memory {
  deletedAt: number;
}

export const isEditChanged = ({ text, savedText }: MemoryEdit) => cleanMemory(text) !== savedText;

export const MEMORY_LIMIT_TEXT = `You have ${MAX_MEMORIES} memories, the most you can save. Delete one to add another.`;

/** What stops a text from being saved over `id`, or as a new memory without one. */
export const getMemoryProblem = (text: string, memories: readonly Memory[], id?: string) => {
  const clean = cleanMemory(text);
  if (!clean) return 'Write something to remember.';
  const over = clean.length - MAX_MEMORY_CHARS;
  if (over > 0)
    return `${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'} over`;
  if (memories.some((other) => other.id !== id && other.text === clean)) {
    return 'You already have this memory.';
  }
  return id === undefined && memories.length >= MAX_MEMORIES
    ? 'Your list is full. Delete one first.'
    : undefined;
};

/** Thrown when the stored list, which another tab may have changed, refuses a memory. */
export class MemoryProblemError extends Error {}

/** The oldest first, and the same every time, or the instructions of a chat would change. */
const sortMemories = (memories: readonly Memory[]) =>
  [...memories].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

/** The list with a text saved over `id`, or added when there is none (another tab deleted it). */
export const saveMemory = (
  memories: readonly Memory[],
  { id, text, newId, now }: { id?: string; text: string; newId: string; now: number }
) => {
  const existing = memories.find((memory) => memory.id === id);
  const problem = getMemoryProblem(text, memories, existing?.id);
  if (problem) throw new MemoryProblemError(problem);
  return sortMemories([
    ...memories.filter((memory) => memory !== existing),
    {
      id: existing?.id ?? newId,
      text: cleanMemory(text),
      createdAt: existing?.createdAt ?? now,
    },
  ]);
};

/** The list with a memory put back. One that says the same is enough. */
export const restoreMemory = (memories: readonly Memory[], memory: Memory) => {
  if (memories.some(({ id, text }) => id === memory.id || text === memory.text)) {
    return [...memories];
  }
  if (memories.length >= MAX_MEMORIES)
    throw new MemoryProblemError('Your list is full. Delete one first.');
  return sortMemories([...memories, memory]);
};

/**
 * Whether a text chat's requests carry memories. `isHosted` is for models on PolyChat's own keys.
 * OpenRouter's free models count as free on the person's own key too: they may use what they get.
 * Without `prices`, that is all of its models.
 */
export const getsMemories = (
  { settings, metadata }: Pick<IThreads[number], 'settings' | 'metadata'>,
  {
    usesMemories,
    sharesMemoriesWithFreeModels,
  }: Pick<IConfig, 'usesMemories' | 'sharesMemoriesWithFreeModels'>,
  isHosted: boolean,
  prices?: PriceTable | null
) =>
  usesMemories &&
  (sharesMemoriesWithFreeModels || !(isHosted || isFreeOpenRouterModel(settings, prices))) &&
  !metadata.incognito &&
  !metadata.isDemo &&
  usesProjectInstructions(settings.profile);
