import type { BackupPart, RestoreResult } from './index';

/*
 * What Settings says about backups, and what it needs before the rest of the backup code has
 * loaded. Keep it free of that code, which the chat page doesn't load.
 */

export type BackupFileProblem = 'foreign' | 'newer' | 'damaged' | 'unsupported';

export class BackupFileError extends Error {
  constructor(readonly problem: BackupFileProblem) {
    super(`The backup file can't be read: ${problem}`);
  }
}

/** The code itself didn't arrive: offline, or a tab from before a deploy. */
export class BackupLoadError extends Error {}

export const loadBackup = async (load = () => import('./index')) => {
  try {
    return await load();
  } catch (cause) {
    throw new BackupLoadError("The backup code couldn't load", { cause });
  }
};

const LOAD_PROBLEM =
  "This part of PolyChat couldn't load. Your data is fine. Check your connection and try again. If you're online, reload the page.";

const FILE_PROBLEMS: Record<BackupFileProblem, string> = {
  foreign: "This isn't a PolyChat backup. To add a single chat you exported, use Import chats.",
  newer: 'This backup was made by a newer PolyChat. Reload the page to update, then try again.',
  damaged: 'This file is damaged, and nothing in it can be read. Try another copy of it.',
  unsupported: 'This browser is too old to open a backup. Update it, then try again.',
};

/** Why a backup couldn't be opened or restored. */
export const describeRestoreError = (error: unknown) => {
  if (error instanceof BackupLoadError) return LOAD_PROBLEM;
  return error instanceof BackupFileError
    ? FILE_PROBLEMS[error.problem]
    : "The file couldn't be read. Try again, or try another copy of it.";
};

/** Why a backup couldn't be made. `isReading` is before any of it was written. */
export const describeCreateError = (error: unknown, { isReading = false } = {}) => {
  if (error instanceof BackupLoadError) return LOAD_PROBLEM;
  if (error instanceof BackupFileError && error.problem === 'unsupported') {
    return 'This browser is too old to make a backup. Update it, then try again.';
  }
  return isReading
    ? "Your data couldn't be read. Reload the page and try again."
    : "The backup couldn't be made. Your data is still here. If space is low, leave out the large parts.";
};

/** How a restore went, for the dialog and, when it has closed, for a toast. */
export const describeRestore = ({
  sections,
  reason,
  hasAdded,
  hasDifferent,
  hasLeftOut,
  unknown,
}: RestoreResult) => {
  const nothing = 'Nothing was added';
  const part = hasAdded ? 'Part of your backup is restored' : nothing;
  const stays = hasAdded ? 'What was added stays.' : '';
  const say = (...sentences: string[]) => sentences.filter(Boolean).join(' ');
  switch (reason) {
    case 'stopped':
      return {
        title: hasAdded ? part : 'Restore stopped',
        text: hasAdded
          ? say(stays, 'Restore the same file again to add the rest.')
          : 'Nothing was added. Restore the same file again to go on.',
      };
    case 'account':
      return {
        title: part,
        text: say(
          'You switched accounts, so the restore stopped.',
          hasAdded ? 'What was added stays in the account you started in.' : '',
          'Switch back to it and restore the same file again to add the rest.'
        ),
      };
    case 'damaged':
      return {
        title: part,
        text: say(
          hasLeftOut
            ? say(stays, 'Some was left out, and the rest of this file is damaged.')
            : hasAdded
              ? 'Everything readable was added. The rest of this file is damaged.'
              : 'What can be read of this file is here already. The rest of it is damaged.',
          'If you have another copy, restore that one too.'
        ),
      };
  }
  if (hasLeftOut) {
    const notes = sections.flatMap(({ label, note }) => (note ? [`${label}: ${note}`] : []));
    return {
      title: hasAdded ? 'Restored, with some left out' : nothing,
      text: say(stays, 'See below for what was left out and why.'),
      // A toast has nothing below it.
      toastText: say(stays, ...notes),
    };
  }
  if (hasAdded) {
    return {
      title: 'Your backup is restored',
      text: 'API keys are never in a backup. In a new browser, add yours again in Settings.',
    };
  }
  if (hasDifferent) {
    return {
      title: nothing,
      text: 'What is in this backup is here already. Some of it is different here, and stays as it is.',
    };
  }
  return unknown.length
    ? { title: nothing, text: 'You already have everything this PolyChat can read in this backup.' }
    : { title: 'You already have everything in this backup', text: 'Nothing here was changed.' };
};

/** Said when there are no chats to back up, which may be why the person came. */
export const describeMissingChats = (parts: readonly BackupPart[]) => {
  if (parts.some(({ id }) => id === 'chats')) return null;
  const isOnlySettings = parts.every(({ id }) => id === 'settings');
  return `There are no chats here to back up, only ${isOnlySettings ? 'your settings' : 'what is listed below'}.`;
};
