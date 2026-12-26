import type { useStore } from 'jotai';

import { announceRestore, enqueuePersistence, loadRestoredAtom, waitForPersistence } from '@/store';
import { getActiveWorkspaceAccount, setLastBackupTime } from '@/utils/storage';
import { backupSectionIds, type BackupSectionId } from '@/utils/storage-keys';

import { createBackupWriter, openBackup, type BackupRecord } from './file';
import { BackupFileError } from './messages';
import {
  describeFailure,
  plural,
  type BackupSection,
  type Loss,
  type RestoreOutcome,
  type Restorer,
} from './section';
import { backupSections } from './sections';

/*
 * Backs up everything this browser keeps, and restores it. Everything here loops over the sections
 * and knows nothing about any of them. Loaded when it is first used, since the chat page needs
 * neither this nor Movie Maker's code. Run `utils/backup/backup.test.ts` (see its header) after
 * changing it.
 */

const isSectionId = (id: string): id is BackupSectionId =>
  (backupSectionIds as readonly string[]).includes(id);

/** Thrown when the account was switched meanwhile: what is left belongs to the other one. */
class AccountChangedError extends Error {}

const watchAccount = () => {
  const accountId = getActiveWorkspaceAccount();
  if (!accountId) throw new Error('No workspace is active.');
  const check = () => {
    if (getActiveWorkspaceAccount() !== accountId) throw new AccountChangedError();
  };
  return { accountId, check };
};

export interface BackupProgress {
  /** What is being worked on. */
  label: string;
  /** From 0 to 1, when it can be told. */
  fraction?: number;
}

interface TaskOptions {
  onProgress?: (progress: BackupProgress) => void;
  signal?: AbortSignal;
}

export interface BackupPart {
  id: BackupSectionId;
  label: string;
  /** Such as "12 chats". */
  content: string;
  /** Set on parts with large media, which can be left out. */
  bytes?: number;
}

const isCounted = (section: BackupSection, item: unknown) => section.isCounted?.(item) ?? true;

/** What this browser has to back up. Parts with nothing in them are left out. */
export const getBackupParts = async (): Promise<BackupPart[]> => {
  const parts: BackupPart[] = [];
  for (const id of backupSectionIds) {
    const section = backupSections[id];
    let count = 0;
    let bytes: number | undefined;
    if (section.media) ({ count, bytes } = await section.media.measure());
    else for await (const entry of section.read()) if (isCounted(section, entry)) count += 1;
    if (count) parts.push({ id, label: section.label, content: section.describe(count), bytes });
  }
  return parts;
};

export interface BackupResult {
  file: Blob;
  /** Whole sentences about what did not make it in. */
  warnings: string[];
}

const items = plural('item');

/** One entry for each kind of loss, with the counts of all of it. */
const sumLosses = (losses: readonly Loss[]) => {
  const sums = new Map<string, Loss>();
  for (const loss of losses) {
    const key = `${loss.what} ${loss.why ?? ''}`;
    sums.set(key, { ...loss, count: loss.count + (sums.get(key)?.count ?? 0) });
  }
  return [...sums.values()];
};
const describeParts = ({ count, what }: Loss) => plural(what)(count);

export const createBackup = async (
  parts: readonly BackupPart[],
  { onProgress, signal }: TaskOptions = {}
): Promise<BackupResult> => {
  const { check } = watchAccount();
  // What this tab still has to save goes in too. A save that fails says so where it happens.
  await waitForPersistence().catch(() => undefined);
  const createdAt = new Date();
  const writer = await createBackupWriter({
    createdAt: createdAt.toISOString(),
    sections: parts.map(({ id, label }) => ({ id, label, version: backupSections[id].version })),
  });
  const totalBytes = parts.reduce((sum, { bytes = 0 }) => sum + bytes, 0);
  let doneBytes = 0;
  const warnings: string[] = [];
  try {
    for (const { id, label, bytes: mediaBytes } of parts) {
      const section = backupSections[id];
      const report = () =>
        onProgress?.({
          label,
          ...(totalBytes && { fraction: Math.min(1, doneBytes / totalBytes) }),
        });
      report();
      let leftOut = 0;
      const doubtful: Loss[] = [];
      for await (const entry of section.read()) {
        signal?.throwIfAborted();
        check();
        const isAdded = await writer.add(id, entry, (bytes) => {
          signal?.throwIfAborted();
          if (mediaBytes) doneBytes += bytes;
          report();
        });
        if (!isAdded) {
          leftOut += 1;
          continue;
        }
        // Better known now than when the file is all that is left.
        const item = section.parse(entry, section.version);
        if (item === null) doubtful.push({ count: 1, what: 'item' });
        else doubtful.push(...(section.getLost?.(item) ?? []));
      }
      if (leftOut) {
        warnings.push(`${label}: ${items(leftOut)} left out, too large or not readable.`);
      }
      if (doubtful.length) {
        const parts = sumLosses(doubtful).map(describeParts).join(', ');
        warnings.push(`${label}: ${parts} may not restore, being damaged or missing here.`);
      }
    }
    const file = await writer.finish();
    await enqueuePersistence(async () => {
      check();
      await setLastBackupTime(createdAt.getTime());
    }).catch((error) => console.error('Failed to note when a backup was made', error));
    return { file, warnings };
  } catch (error) {
    await writer.cancel();
    throw error;
  }
};

export interface BackupContent {
  id: BackupSectionId;
  label: string;
  content: string;
  readable: number;
  /** Items that can't be used, such as damaged ones. */
  unreadable: number;
  /** Asked before the section replaces something here. */
  question?: { text: string; hint: string; isOnByDefault: boolean };
}

export interface BackupSummary {
  createdAt: Date;
  bytes: number;
  contents: BackupContent[];
  /** Labels of parts this version can't read, from a newer PolyChat. */
  unknown: string[];
  /** The file is cut off or damaged: `contents` is what comes before that. */
  isIncomplete: boolean;
}

const canRead = ({ id, version }: { id: string; version: number }) =>
  isSectionId(id) && version <= backupSections[id].version;

const getUnknown = (sections: ReadonlyArray<{ id: string; label: string; version: number }>) =>
  sections.filter((section) => !canRead(section)).map(({ label }) => label);

/** Goes through the records this version can read, up to where a damaged file breaks off. */
async function* readKnown(
  records: AsyncGenerator<BackupRecord>,
  sections: ReadonlyArray<{ id: string; version: number }>,
  onDamaged: () => void
) {
  const versions = new Map(sections.filter(canRead).map(({ id, version }) => [id, version]));
  try {
    for await (const { section: id, value, bytes } of records) {
      const version = versions.get(id);
      if (version === undefined || !isSectionId(id)) continue;
      const section = backupSections[id];
      yield { id, section, bytes, item: section.parse(value, version) };
    }
  } catch (error) {
    if (!(error instanceof BackupFileError)) throw error;
    onDamaged();
  }
}

/** Reads the whole file and says what is in it. Nothing is written. */
export const inspectBackup = async (
  file: Blob,
  { onProgress, signal }: TaskOptions = {}
): Promise<BackupSummary> => {
  const { header, records } = await openBackup(file, {
    skipMedia: true,
    onProgress: (fraction) => onProgress?.({ label: 'Checking the file', fraction }),
  });
  const counts = new Map<BackupSectionId, { readable: number; unreadable: number }>();
  let isIncomplete = false;
  for await (const { id, section, item } of readKnown(records, header.sections, () => {
    isIncomplete = true;
  })) {
    signal?.throwIfAborted();
    const count = counts.get(id) ?? { readable: 0, unreadable: 0 };
    if (item === null) count.unreadable += 1;
    else if (isCounted(section, item)) count.readable += 1;
    counts.set(id, count);
  }

  const contents: BackupContent[] = [];
  for (const id of backupSectionIds) {
    const { readable, unreadable } = counts.get(id) ?? { readable: 0, unreadable: 0 };
    if (!readable && !unreadable) continue;
    const { label, describe, replaces } = backupSections[id];
    contents.push({
      id,
      label,
      content: readable ? describe(readable) : "Can't be read",
      readable,
      unreadable,
      ...(replaces &&
        readable && {
          question: {
            text: replaces.question,
            hint: replaces.hint,
            isOnByDefault: await replaces.hasNothingToLose(),
          },
        }),
    });
  }
  if (isIncomplete && !contents.length) throw new BackupFileError('damaged');
  return {
    createdAt: new Date(header.createdAt),
    bytes: file.size,
    contents,
    unknown: getUnknown(header.sections),
    isIncomplete,
  };
};

export interface RestoreResult {
  sections: Array<{ id: BackupSectionId; label: string; summary: string; note?: string }>;
  /** Why it ended early, if it did. */
  reason?: 'stopped' | 'damaged' | 'account';
  hasAdded: boolean;
  /** Something here isn't the same as in the file, and was left as it is. */
  hasDifferent: boolean;
  /** Some didn't fit or couldn't be read. The notes say which and why. */
  hasLeftOut: boolean;
  /** Labels of parts only a newer PolyChat can read. */
  unknown: string[];
}

const BATCH_BYTES = 32 * 1024 * 1024;

const describeOutcome = ({ added, kept, failed }: RestoreOutcome) =>
  [added && `${added} added`, kept && `${kept} already here`, failed && `${failed} not added`]
    .filter(Boolean)
    .join(', ') || 'Nothing to add';

const describeCopies = (count: number, areMarked = false) => {
  if (!count) return '';
  const mark = areMarked ? ', marked (restored)' : '';
  return count === 1
    ? `1 differs from the one here, so it was added beside it${mark}.`
    : `${count} differ from the ones here, so they were added beside them${mark}.`;
};

const describeDifferent = (count: number) => {
  if (!count) return '';
  return count === 1
    ? '1 is different here, and stays as it is.'
    : `${count} are different here, and stay as they are.`;
};

const describeLoss = (loss: Loss) =>
  `${describeParts(loss)} ${loss.why ?? "couldn't be read and stayed out."}`;

const newOutcome = (): Required<RestoreOutcome> => ({
  added: 0,
  copied: 0,
  kept: 0,
  different: 0,
  failed: 0,
  lost: [],
  note: '',
});

/**
 * Adds what is in the file to what is here. Each batch is written whole or not at all, so stopping
 * or failing part way keeps everything that was here and what was added so far, and restoring the
 * same file again goes on from there. `replacing` has the sections allowed to replace something, and
 * `contents` what `inspectBackup` found, to tell what is left when it is stopped.
 */
export const restoreBackup = async (
  file: Blob,
  {
    store,
    replacing,
    contents = [],
    onProgress,
    signal,
  }: TaskOptions & {
    store: ReturnType<typeof useStore>;
    replacing: ReadonlySet<BackupSectionId>;
    contents?: readonly BackupContent[];
  }
): Promise<RestoreResult> => {
  const { accountId, check } = watchAccount();
  let label = '';
  const { header, records } = await openBackup(file, {
    onProgress: (fraction) => onProgress?.({ label, fraction }),
  });
  const outcomes = new Map<BackupSectionId, Required<RestoreOutcome>>();
  const outcomeOf = (id: BackupSectionId) => {
    const outcome = outcomes.get(id) ?? newOutcome();
    outcomes.set(id, outcome);
    return outcome;
  };
  const isDeclined = (id: BackupSectionId) =>
    Boolean(backupSections[id].replaces) && !replacing.has(id);
  const restorers = new Map<BackupSectionId, Restorer<unknown>>();
  const restorerOf = (id: BackupSectionId) => {
    const restorer = restorers.get(id) ?? backupSections[id].createRestorer({ store, write });
    restorers.set(id, restorer);
    return restorer;
  };
  const write = <T>(change: () => Promise<T>) =>
    enqueuePersistence(async () => {
      check();
      return change();
    });

  let batch: { id: BackupSectionId; items: unknown[]; bytes: number } | undefined;
  const flush = async () => {
    if (!batch) return;
    const { id, items } = batch;
    batch = undefined;
    const outcome = outcomeOf(id);
    try {
      const result = await restorerOf(id).add(items);
      outcome.added += result.added;
      outcome.copied += result.copied ?? 0;
      outcome.kept += result.kept;
      outcome.different += result.different ?? 0;
      outcome.failed += result.failed ?? 0;
      outcome.lost.push(...(result.lost ?? []));
      if (result.note) outcome.note = result.note;
    } catch (error) {
      if (error instanceof AccountChangedError) throw error;
      console.error(`Failed to restore ${id}`, error);
      outcome.failed += items.filter((item) => isCounted(backupSections[id], item)).length;
      outcome.note = describeFailure(error);
    }
    // A section may report the switch as writes that failed.
    check();
  };

  let reason: RestoreResult['reason'];
  try {
    for await (const { id, section, item, bytes } of readKnown(records, header.sections, () => {
      reason = 'damaged';
    })) {
      if (signal?.aborted) break;
      check();
      label = section.label;
      if (isDeclined(id)) {
        const isSame = item !== null && (await section.replaces?.isSame(item));
        outcomeOf(id).kept = 1;
        if (!isSame) outcomeOf(id).different = 1;
        continue;
      }
      if (batch && (batch.id !== id || batch.bytes >= BATCH_BYTES)) await flush();
      if (item === null) {
        const outcome = outcomeOf(id);
        outcome.failed += 1;
        outcome.note ||= "What wasn't added couldn't be read.";
        continue;
      }
      batch ??= { id, items: [], bytes: 0 };
      batch.items.push(item);
      batch.bytes += bytes;
    }
    if (signal?.aborted) reason = 'stopped';
    else await flush();
  } catch (error) {
    if (!(error instanceof AccountChangedError)) throw error;
    reason = 'account';
  } finally {
    for (const { finish } of restorers.values()) {
      await finish?.().catch((error) => console.error('Failed to finish a restore', error));
    }
    if (getActiveWorkspaceAccount() === accountId) {
      announceRestore(accountId);
      await store
        .set(loadRestoredAtom)
        .catch((error) => console.error('Failed to load what was restored', error));
    }
  }

  const inFile = new Set(header.sections.filter(canRead).map(({ id }) => id));
  const sections = backupSectionIds.flatMap((id): RestoreResult['sections'] => {
    if (!inFile.has(id)) return [];
    const { label, marksCopies, summarize = describeOutcome } = backupSections[id];
    const outcome = isDeclined(id) ? { ...newOutcome(), kept: 1 } : outcomes.get(id);
    const handled = outcome ? outcome.added + outcome.kept + outcome.failed : 0;
    if (!outcome || !handled) {
      if (!reason) return [];
      const summary = reason === 'damaged' ? 'Not in the readable part' : 'Not restored yet';
      return [{ id, label, summary }];
    }
    const found = contents.find((content) => content.id === id);
    const left =
      reason && reason !== 'damaged' && found && !isDeclined(id)
        ? found.readable + found.unreadable - handled
        : 0;
    const note = [
      describeCopies(outcome.copied, marksCopies),
      describeDifferent(outcome.different),
      ...sumLosses(outcome.lost).map(describeLoss),
      outcome.note,
    ]
      .filter(Boolean)
      .join(' ');
    return [
      {
        id,
        label,
        summary: `${isDeclined(id) ? 'Kept yours' : summarize(outcome)}${left > 0 ? `, ${left} not restored yet` : ''}`,
        ...(note && { note }),
      },
    ];
  });
  const all = [...outcomes.values()];
  return {
    sections,
    reason,
    hasAdded: all.some(({ added }) => added > 0),
    hasDifferent: all.some(({ different }) => different > 0),
    hasLeftOut: all.some(
      ({ failed, lost, note }) => failed > 0 || lost.length > 0 || Boolean(note)
    ),
    unknown: getUnknown(header.sections),
  };
};
