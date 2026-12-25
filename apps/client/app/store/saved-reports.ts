import { atom } from 'jotai';
import { atomEffect } from 'jotai-effect';

import { restoredCountAtom, workspaceReadyAtom } from '@/store';
import { getActiveWorkspaceAccount, updateSavedReports } from '@/utils/lforage';
import type { ReportToSave } from '@/utils/saved-reports/prepare';
import type { SavedReport } from '@/utils/saved-reports/schema';

/** Null until they are read. */
export const savedReportsAtom = atom<SavedReport[] | null>(null);

export type SavedReportsView =
  { type: 'list' } | { type: 'save'; from: ReportToSave } | { type: 'run'; id: string };

/** What the saved reports panel shows; null keeps it closed. */
export const savedReportsViewAtom = atom<SavedReportsView | null>(null);

/** Opens the list, or the only one there is. */
export const openSavedReportsAtom = atom(null, (get, set) => {
  const saved = get(savedReportsAtom) ?? [];
  set(
    savedReportsViewAtom,
    saved.length === 1 ? { type: 'run', id: saved[0].id } : { type: 'list' }
  );
});

const CHANNEL = 'polychat-saved-reports';

const announce = (accountId: string | null) => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(accountId);
  channel.close();
};

/** Rejects when it can't be stored, and then nothing has changed. */
export const changeSavedReportsAtom = atom(
  null,
  async (_get, set, change: (saved: SavedReport[]) => SavedReport[]) => {
    const accountId = getActiveWorkspaceAccount();
    const saved = await updateSavedReports(change);
    if (getActiveWorkspaceAccount() === accountId) set(savedReportsAtom, saved);
    announce(accountId);
  }
);

/** Once everything is deleted from the browser. */
export const resetSavedReportsAtom = atom(null, (_get, set) => {
  set(savedReportsAtom, []);
  set(savedReportsViewAtom, null);
  announce(getActiveWorkspaceAccount());
});

/** Reads an account's reports once it is open, and again after a restore or a change in another tab. */
export const savedReportsSyncEffect = atomEffect((get, set) => {
  get(restoredCountAtom);
  if (!get(workspaceReadyAtom)) {
    set(savedReportsAtom, null);
    set(savedReportsViewAtom, null);
    return;
  }
  const accountId = getActiveWorkspaceAccount();
  let isCurrent = true;
  const load = () =>
    updateSavedReports().then(
      (saved) => {
        if (isCurrent && getActiveWorkspaceAccount() === accountId) set(savedReportsAtom, saved);
      },
      (error) => console.error('Failed to load saved reports', error)
    );
  void load();
  const channel =
    typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(CHANNEL);
  if (channel) {
    channel.onmessage = ({ data }) => {
      if (data === accountId) void load();
    };
  }
  return () => {
    isCurrent = false;
    channel?.close();
  };
});
