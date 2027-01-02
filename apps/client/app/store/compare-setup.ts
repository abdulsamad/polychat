import { atom } from 'jotai';
import type { ImageAttachment } from 'utils';

import { readTabDrafts, saveTabDrafts } from '@/utils/assistant-drafts-session';
import { compareProfiles, normalizeSettings } from '@/utils/compare-settings';
import { countSlotColumns, MAX_COMPARE_MODELS, type CompareSlot } from '@/utils/compare-slots';
import { getActiveWorkspaceAccount } from '@/utils/storage';

/**
 * What the compare page is set up with, kept for this tab while the person is elsewhere and over a
 * reload. Apart from the chat composer's draft: each page gets its own text back. Files stay in
 * memory only, so a reload can just name them.
 */
export interface CompareSetup {
  prompt: string;
  slots: CompareSlot[];
  files: ImageAttachment[];
}

interface StoredSetup {
  prompt: string;
  slots: CompareSlot[];
  fileNames: string[];
}

const KIND = 'compare';
const MAX_SLOT_SAMPLES = 3;

const keptSetupAtom = atom<(CompareSetup & { accountId: string; fileNames: string[] }) | null>(
  null
);

/** Counts resets, so that an open compare page starts anew as well. */
export const compareSetupResetsAtom = atom(0);

/** An older version of the app may have written them, in a tab open since before an update. */
const toSlots = (value: unknown): CompareSlot[] => {
  if (!Array.isArray(value)) return [];
  const slots: CompareSlot[] = [];
  const ids = new Set<string>();
  for (const item of value as (Partial<CompareSlot> | null)[]) {
    if (typeof item?.id !== 'string' || typeof item.model !== 'string' || ids.has(item.id)) {
      continue;
    }
    const { id, model, samples, settings } = item;
    const normalized = normalizeSettings(
      settings && typeof settings === 'object' ? settings : undefined
    );
    if (!compareProfiles.some(({ code }) => code === normalized.profile)) {
      delete normalized.profile;
    }
    const slot: CompareSlot = {
      id,
      model,
      ...(Object.keys(normalized).length ? { settings: normalized } : {}),
      ...(Number.isInteger(samples) && samples! > 1
        ? { samples: Math.min(samples!, MAX_SLOT_SAMPLES) }
        : {}),
    };
    if (countSlotColumns([...slots, slot]) > MAX_COMPARE_MODELS) break;
    ids.add(id);
    slots.push(slot);
  }
  return slots;
};

/** The account's setup, and the names of files it had that are gone. */
export const readCompareSetupAtom = atom(
  null,
  (get, _set, accountId: string): CompareSetup & { lostFiles: string[] } => {
    const kept = get(keptSetupAtom);
    const own = kept?.accountId === accountId ? kept : null;
    const { prompt, slots, fileNames } = own ?? readTabDrafts<StoredSetup>(KIND, accountId);
    const files = own?.files ?? [];
    const names = Array.isArray(fileNames)
      ? fileNames.filter((name) => typeof name === 'string')
      : [];
    return {
      prompt: typeof prompt === 'string' ? prompt : '',
      slots: toSlots(slots),
      files,
      lostFiles: names.filter((name) => !files.some((file) => file.name === name)),
    };
  }
);

/** Without `slots`, those kept before stay: the example run's are not the person's. */
export const keepCompareSetupAtom = atom(
  null,
  (
    get,
    set,
    {
      accountId,
      prompt,
      files,
      readingNames,
      ...next
    }: Omit<CompareSetup, 'slots'> & {
      accountId: string;
      slots?: CompareSlot[];
      /** Files still being read, which are lost if the person leaves now. */
      readingNames: string[];
    }
  ) => {
    const slots = next.slots ?? set(readCompareSetupAtom, accountId).slots;
    const fileNames = [...files.map(({ name }) => name), ...readingNames];
    set(keptSetupAtom, { accountId, prompt, slots, files, fileNames });
    saveTabDrafts(KIND, accountId, { prompt, slots, fileNames } satisfies StoredSetup);
  }
);

/** Once everything is deleted from the browser. */
export const resetCompareSetupAtom = atom(null, (_get, set) => {
  set(keptSetupAtom, null);
  saveTabDrafts(KIND, getActiveWorkspaceAccount(), {});
  set(compareSetupResetsAtom, (count) => count + 1);
});
