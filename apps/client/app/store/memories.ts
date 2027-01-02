import { atom, type SetStateAction } from 'jotai';
import { atomEffect } from 'jotai-effect';

import {
  configAtom,
  defaultConfig,
  enqueuePersistence,
  restoredCountAtom,
  withUnsavedConfig,
  workspaceReadyAtom,
  type IConfig,
} from '@/store';
import { readTabDrafts, saveTabDrafts } from '@/utils/assistant-drafts-session';
import {
  getsMemories,
  isEditChanged,
  restoreMemory,
  saveMemory,
  type DeletedMemory,
  type Memory,
  type MemoryEdit,
} from '@/utils/memories';
import { loadPricesInTime } from '@/utils/model-pricing';
import { untilAborted } from '@/utils/project-files';
import { getActiveWorkspaceAccount, getConfig, updateMemories } from '@/utils/storage';

export const memoriesAtom = atom<Memory[] | 'loading' | 'failed'>('loading');
const DRAFT = 'memory';
const typedMemoryAtom = atom('');
/** A new memory being typed. Kept while Settings is closed, and in the tab over a reload. */
export const memoryDraftAtom = atom(
  (get) => get(typedMemoryAtom),
  (get, set, next: SetStateAction<string>) => {
    set(typedMemoryAtom, next);
    const text = get(typedMemoryAtom);
    saveTabDrafts(DRAFT, getActiveWorkspaceAccount(), text ? { text } : {});
  }
);
// Here and not in the section, which goes when Settings turns from the phone's sheet into a dialog.
export const memoryEditsAtom = atom<MemoryEdit[]>([]);
export const deletedMemoriesAtom = atom<DeletedMemory[]>([]);

/** As Settings closes: what was changed stays, to go on with, and the rest has had its time. */
export const settleMemoriesAtom = atom(null, (_get, set) => {
  set(memoryEditsAtom, (edits) => edits.filter(isEditChanged));
  set(deletedMemoriesAtom, []);
});

const CHANNEL = 'polychat-memories';

/** Has the account's other tabs read the memories and their switches again. */
export const announceMemories = (accountId = getActiveWorkspaceAccount()) => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(accountId);
  channel.close();
};

/** Rejects when it can't be stored, and then nothing has changed. */
const changeMemoriesAtom = atom(
  null,
  async (_get, set, change: (memories: Memory[]) => Memory[]) => {
    const accountId = getActiveWorkspaceAccount();
    const memories = await updateMemories(change);
    if (getActiveWorkspaceAccount() === accountId) set(memoriesAtom, memories);
    announceMemories(accountId);
  }
);

/** Never rejects. What is on screen stays when it can't be read again. */
export const loadMemoriesAtom = atom(null, async (_get, set) => {
  const accountId = getActiveWorkspaceAccount();
  const isCurrent = () => getActiveWorkspaceAccount() === accountId;
  try {
    const memories = await updateMemories();
    if (isCurrent()) set(memoriesAtom, memories);
  } catch (error) {
    console.error('Failed to load memories', error);
    if (isCurrent()) set(memoriesAtom, (shown) => (shown === 'loading' ? 'failed' : shown));
  }
});

/** Saves a text over `id`, or as a new memory. */
export const saveMemoryAtom = atom(
  null,
  (_get, set, { id, text }: { id?: Memory['id']; text: string }) => {
    const saved = { id, text, newId: crypto.randomUUID(), now: Date.now() };
    return set(changeMemoriesAtom, (memories) => saveMemory(memories, saved));
  }
);

export const deleteMemoryAtom = atom(null, (_get, set, id: Memory['id']) =>
  set(changeMemoriesAtom, (memories) => memories.filter((memory) => memory.id !== id))
);

export const restoreMemoryAtom = atom(null, (_get, set, memory: Memory) =>
  set(changeMemoriesAtom, (memories) => restoreMemory(memories, memory))
);

export const deleteAllMemoriesAtom = atom(null, async (_get, set) => {
  await set(changeMemoriesAtom, () => []);
  set(memoryEditsAtom, []);
  set(deletedMemoriesAtom, []);
});

/** Once everything is deleted from the browser. */
export const resetMemoriesAtom = atom(null, (_get, set) => {
  set(memoriesAtom, []);
  set(memoryDraftAtom, '');
  set(memoryEditsAtom, []);
  set(deletedMemoriesAtom, []);
  announceMemories();
});

/**
 * The settings with the switches that hold. Where this tab couldn't save its settings, a switch is on
 * only if it is on there and in storage: another tab may have turned it off since.
 */
const readSwitches = async () => {
  // In turn with saves, or a switch pressed just now could be missed. Nothing stored, such as after
  // everything was deleted, means the defaults.
  const stored = { ...defaultConfig, ...(await enqueuePersistence(getConfig)) };
  const unsaved = withUnsavedConfig(stored);
  return {
    ...unsaved,
    usesMemories: stored.usesMemories && unsaved.usesMemories,
    sharesMemoriesWithFreeModels:
      stored.sharesMemoriesWithFreeModels && unsaved.sharesMemoriesWithFreeModels,
  };
};

const haveSameSwitches = (a: IConfig, b: IConfig) =>
  a.usesMemories === b.usesMemories &&
  a.sharesMemoriesWithFreeModels === b.sharesMemoriesWithFreeModels;

/** The settings as another tab stored them, or this one's next save would put its switches back. */
const loadSwitchesAtom = atom(null, async (get, set) => {
  const accountId = getActiveWorkspaceAccount();
  const before = get(configAtom);
  try {
    const next = await readSwitches();
    // Not ready, the settings may already be reset for another account.
    if (getActiveWorkspaceAccount() !== accountId || !get(workspaceReadyAtom)) return;
    const config = get(configAtom);
    // One pressed here meanwhile is newer, and its own save tells the other tabs.
    if (haveSameSwitches(config, before) && !haveSameSwitches(config, next)) set(configAtom, next);
  } catch (error) {
    console.error('Failed to load the memory settings', error);
  }
});

/** Reads an account's memories once it is open, and again after a restore or a change in another tab. */
export const memoriesSyncEffect = atomEffect((get, set) => {
  get(restoredCountAtom);
  if (!get(workspaceReadyAtom)) {
    set(memoriesAtom, 'loading');
    set(typedMemoryAtom, '');
    set(memoryEditsAtom, []);
    set(deletedMemoriesAtom, []);
    return;
  }
  const accountId = getActiveWorkspaceAccount();
  // This runs again after a restore, which must not take what is typed.
  set(
    typedMemoryAtom,
    (typed) => typed || (readTabDrafts<{ text: string }>(DRAFT, accountId).text ?? '')
  );
  void set(loadMemoriesAtom);
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }) => {
    if (data !== accountId || data !== getActiveWorkspaceAccount()) return;
    void set(loadMemoriesAtom);
    void set(loadSwitchesAtom);
  };
  return () => channel.close();
});

/**
 * The memories for a request, read as it starts: what was deleted or switched off since the prompt
 * was queued, here or in another tab, stays out. They go only if both can be read.
 */
export const readMemoriesToSend = async (
  thread: Parameters<typeof getsMemories>[0],
  isHosted: boolean,
  signal?: AbortSignal
) => {
  try {
    if (!(await updateMemories()).length) return;
    // Before the switches, as one may be turned off during the wait.
    const prices =
      !isHosted && thread.settings.modelProvider === 'openrouter'
        ? await untilAborted(loadPricesInTime(), signal)
        : undefined;
    // Waits for saves, which can be slow, so Stop ends it.
    const config = await untilAborted(readSwitches(), signal);
    if (!config || !getsMemories(thread, config, isHosted, prices)) return;
    // Again, as one may have been deleted meanwhile.
    const memories = await updateMemories();
    return memories.length ? memories.map(({ text }) => text) : undefined;
  } catch (error) {
    console.error('Failed to read memories, so the reply goes without them', error);
  }
};
