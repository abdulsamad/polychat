import type {
  ImageAttachment,
  PythonRun,
  ChatResponseMetadata,
  enabledModelsType,
  modelProviderType,
  MovieScene,
  MovieStory,
  MovieTake,
  MovieUniverse,
  MovieUniverseBundle,
  MovieWorld,
  profilesType,
} from 'utils';
import {
  collectMovieBlobKeys,
  createMovieUniverse,
  emptyMovieWorld,
  MOVIE_SCHEMA_VERSION,
  profiles,
} from 'utils';
import type {
  IConfig,
  IImageMessage,
  IMessage,
  IThreadSettings,
  IThreads,
  IVideoMessage,
} from '@/store';
import type { Assistant } from '@/utils/assistants';
import * as db from '@/utils/db';
import { collectFileIds, hashFile } from '@/utils/file-ids';
import {
  deleteOldRecords,
  isWaiting,
  markNewTab,
  moveOldGroup,
  readOldIds,
  readOldList,
  readOldValue,
  readOldVideoSizes,
} from '@/utils/move-old-records';
import { isStorageFull } from '@/utils/save-status';
import { parseSavedList } from '@/utils/saved-reports/schema';
import type { SavedReport } from '@/utils/saved-reports/schema';
import { getDeviceStorage, type StoredKeyName } from '@/utils/storage-keys';
import { storeRunPictures } from '@/utils/stored-files';
import { dropSavedDefaults, searchedInVain } from '@/utils/thread-version';

export { THREAD_VERSION } from '@/utils/thread-version';
export { collectFileIds, hashFile };

export const settingsKey = 'config';
export const userSettingsKey = 'user-settings';

export const startedToastKey = 'has-seen-started-toast';
export const demoThreadsDismissedKey = 'demo-threads-dismissed';
/** Set once the empty chats saved before chats waited for a first message have been removed. */
export const emptyChatsClearedKey = 'empty-chats-cleared';
/** When this browser last made a backup, not whether its file was kept. */
export const lastBackupKey = 'last-backup';
/** Only the newest compare votes are kept so the store stays small. */
export const MAX_COMPARE_VOTES = 500;
/** Runs include full answers, so history keeps fewer records than votes. */
export const MAX_COMPARE_RUNS = 100;
/** Generated images are large, so only the newest media runs keep their media in history. */
export const MAX_COMPARE_MEDIA_RUNS = 20;
/** Shared, account-independent cache of public model prices. */
export const modelPricingKey = 'openrouter-model-pricing';
export const MAX_COMPARE_SUITES = 50;
export const MAX_SUITE_PROMPTS = 20;
/** When each saved video was first found unused, by provider job. */
export const unusedVideosKey = 'chat-videos-unused';
export const MAX_SAVED_VIDEO_BYTES = 500 * 1024 * 1024;
const anonymousWorkspaceKey = 'anonymous-workspace-account';

let activeWorkspaceAccount: string | null = null;

export const getAnonymousWorkspaceAccount = () => {
  if (typeof window === 'undefined') return 'anonymous-server';

  const stored = getDeviceStorage().getItem(anonymousWorkspaceKey);
  if (stored) return stored;

  const accountId = `anonymous-${crypto.randomUUID()}`;
  getDeviceStorage().setItem(anonymousWorkspaceKey, accountId);
  return accountId;
};

/** How long a wait for this tab's saves, or for another tab's lock, may take. */
export const LOCK_WAIT_MS = 10_000;
/**
 * Every tab holds this lock, shared, for as long as it has an account's chats in memory: some, such
 * as an incognito fork, may name a file that no stored chat does. `removeUnusedFiles` looks for it.
 */
const tabLock = (accountId: string) => `polychat-tab:${accountId}`;
let tabHold: { accountId: string; isHeld: Promise<boolean>; release: () => void } | null = null;
/** Chats load without the lock after this long, and then this tab removes no files. */
const HOLD_WAIT_MS = 2000;

const holdTab = (accountId: string | null) => {
  if (tabHold?.accountId === accountId) return;
  tabHold?.release();
  tabHold = null;
  if (!accountId || typeof navigator === 'undefined' || !navigator.locks) return;
  markNewTab();
  let release = () => {};
  const isHeld = new Promise<boolean>((resolve) => {
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), HOLD_WAIT_MS);
    navigator.locks
      .request(tabLock(accountId), { mode: 'shared', signal: waiting.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise<void>((free) => (release = free));
      })
      .catch((error) => {
        clearTimeout(timer);
        console.error('Failed to hold the files of chats', error);
        resolve(false);
      });
  });
  tabHold = { accountId, isHeld, release: () => void isHeld.then(() => release()) };
};

export const setActiveWorkspaceAccount = (accountId: string | null) => {
  activeWorkspaceAccount = accountId;
  holdTab(accountId);
};

export const getActiveWorkspaceAccount = () => activeWorkspaceAccount;

/** What is here, or still waits to be moved. Moved between those two looks, it is here by the third. */
const readEither = async <T>(readHere: () => Promise<T | null>, readOld: () => Promise<T | null>) =>
  (await readHere()) ?? (await readOld()) ?? (await readHere());

const readValue = async <T>(
  table: db.ValueTable,
  id: string,
  accountId = activeWorkspaceAccount
): Promise<T | null> =>
  accountId
    ? readEither(
        () => db.readValue<T>(accountId, table, id),
        () => readOldValue<T>(accountId, table, id)
      )
    : null;

/** A blob, by an id that can't be missing: that would be a bug. */
const readBlob = async (table: db.BlobTable, id: string): Promise<Blob | null> => {
  const accountId = activeWorkspaceAccount;
  if (!isRecordId(id)) throw new Error(`Missing ${table} id.`);
  return accountId
    ? readEither(
        () => db.readBlob(accountId, table, id),
        () => readOldValue<Blob>(accountId, table, id)
      )
    : null;
};

const readSetting = <T>(name: StoredKeyName, accountId = activeWorkspaceAccount) =>
  readValue<T>('settings', name, accountId);

const writeSetting = async (
  name: StoredKeyName,
  value: unknown,
  accountId = activeWorkspaceAccount
) => {
  if (!accountId) return;
  // Settings that wait are replaced by any that are here.
  await moveOldGroup(accountId, 'settings');
  await db.writeValue(accountId, 'settings', name, value);
};

const readList = async <T extends { id: string }>(table: db.ListTable): Promise<T[]> => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return [];
  // First: once moved, they are in the other.
  const old = await readOldList<T>(accountId, table);
  const rows = await db.readList<T>(accountId, table);
  const ids = new Set(rows.map(({ id }) => id));
  return db
    .inListOrder([...rows, ...old.filter(({ id }) => !ids.has(id))])
    .map(({ value }) => value);
};

/** See `updateList` in `db.ts`. */
const updateList = async <T extends { id: string }>(
  table: db.ListTable,
  change: (items: T[]) => T[],
  fileIds?: Iterable<string>
): Promise<T[]> => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) throw new Error('No workspace is active.');
  await moveOldGroup(accountId, table);
  return db.updateList(accountId, table, change, fileIds);
};

/** Also when what waits can't be moved, such as on a full disk. */
const clearList = async (table: db.ListTable) => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return;
  await deleteOldRecords(accountId, (old) => old?.table === table);
  await db.updateList(accountId, table, () => []);
};

export const getConfig = () => readSetting<IConfig>(settingsKey);

export const setConfig = (config: IConfig) => writeSetting(settingsKey, config);

/**
 * Reads the account's assistants and, with `change`, saves them changed, as one step: `change` is
 * given what is stored now.
 */
export const updateAssistants = async (
  change?: (assistants: Assistant[]) => Assistant[]
): Promise<Assistant[]> =>
  change ? updateList('assistants', change) : readList<Assistant>('assistants');

/** The same for saved reports. What can't be used is left out, and goes with the next change. */
export const updateSavedReports = async (
  change?: (saved: SavedReport[]) => SavedReport[]
): Promise<SavedReport[]> =>
  change
    ? updateList<SavedReport>('savedReports', (saved) => change(parseSavedList(saved)))
    : parseSavedList(await readList<SavedReport>('savedReports'));

export const getThreads = async (): Promise<IThreads> => {
  return activeWorkspaceAccount ? db.readChats(activeWorkspaceAccount) : [];
};

/** See `updateChats` in `db.ts`. */
export const updateThreads = async (change: (threads: IThreads) => IThreads): Promise<IThreads> =>
  activeWorkspaceAccount ? db.updateChats(activeWorkspaceAccount, change) : [];

export const getUserSettings = async (): Promise<Partial<
  IThreadSettings<enabledModelsType>
> | null> => {
  const settings = await readSetting<Partial<IThreadSettings<enabledModelsType>>>(userSettingsKey);
  if (!settings) return null;
  return {
    ...settings,
    // Defaults offer no temperature or reply-limit control, so a stored 0.5 or 3000 is the old
    // automatic value. When defaults gain these controls, version these settings like threads.
    ...(settings.modelConfig && {
      modelConfig: {
        ...dropSavedDefaults(settings.modelConfig),
        ...(searchedInVain(settings) && { webSearch: undefined }),
      },
    }),
    profile:
      settings.profile && profiles.some(({ code }) => code === settings.profile)
        ? settings.profile
        : 'normal',
  };
};

export const setUserSettings = (settings: IThreadSettings<enabledModelsType>) =>
  writeSetting(userSettingsKey, settings);

/** The stored messages of these chats, or of all of them. A chat without any is left out. */
export const getMessages = async (
  threadIds?: readonly string[]
): Promise<Record<string, IMessage[]>> => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return {};
  await tabHold?.isHeld;
  return db.readMessages(accountId, threadIds);
};

export const saveMessages = async (
  getChanges: () => db.MessageChanges,
  fileIds: Iterable<string>
): Promise<string[]> =>
  activeWorkspaceAccount ? db.saveMessages(activeWorkspaceAccount, getChanges, { fileIds }) : [];

/** See `updateChatsWithMessages` in `db.ts`. */
export const updateThreadsWithMessages = async (
  change: (stored: db.StoredChats) => db.StoredChats,
  options?: { read?: readonly string[]; fileIds?: Iterable<string> }
) => {
  if (!activeWorkspaceAccount) throw new Error('No workspace is active.');
  await db.updateChatsWithMessages(activeWorkspaceAccount, change, options);
};

/** Removes the chats `choose` names, with their messages. Gives what is left, and what went. */
export const removeChats = async (choose: (threads: IThreads) => readonly string[]) => {
  if (!activeWorkspaceAccount) return { threads: [], removed: [] };
  const { chats, removed } = await db.removeChats(activeWorkspaceAccount, choose);
  return { threads: chats, removed };
};

export const markStartedToastAsSeen = async (accountId: string | null = activeWorkspaceAccount) => {
  if (!accountId || (await readSetting<boolean>(startedToastKey, accountId))) return false;
  await writeSetting(startedToastKey, true, accountId);
  return true;
};

export const getLastBackupTime = () => readSetting<number>(lastBackupKey);

export const setLastBackupTime = (time: number) => writeSetting(lastBackupKey, time);

export const hasDismissedDemoThreads = async () =>
  Boolean(await readSetting<boolean>(demoThreadsDismissedKey));

/** The example chats are not brought back once someone has removed one. */
export const dismissDemoThreads = () => writeSetting(demoThreadsDismissedKey, true);

export const hasClearedEmptyChats = async () =>
  Boolean(await readSetting<boolean>(emptyChatsClearedKey));

export const markEmptyChatsCleared = () => writeSetting(emptyChatsClearedKey, true);

export const removeDemoThreads = async () => {
  let hasDemos = false;
  await removeChats((threads) => {
    const demoIds = threads.filter(({ metadata }) => metadata.isDemo).map(({ id }) => id);
    hasDemos = demoIds.length > 0;
    return demoIds;
  });
  if (hasDemos) await dismissDemoThreads();
  return hasDemos;
};

export const deleteAllChats = async () => {
  if (!activeWorkspaceAccount) return;
  const accountId = activeWorkspaceAccount;
  // First, or one could still be moved after the others are gone.
  await deleteOldRecords(accountId, (old) => old?.table === 'videoData');
  await db.deleteChatRows(accountId);
};

export type CompareWinner = enabledModelsType | 'tie' | 'none';

export interface ICompareVoteResult {
  model: enabledModelsType;
  provider: modelProviderType;
  ttftMs: number | null;
  totalMs: number | null;
  usage?: ChatResponseMetadata['usage'];
  /** Exact provider-reported cost. Estimates are derived at read time from current prices. */
  costUsd?: number;
  finishReason?: string;
  ranPython?: true;
  rubric?: CompareRubric;
  failed: boolean;
}

/** What a compare run generates; text runs leave it unset in stored records. */
export type CompareOutputType = 'text' | 'image' | 'video';

export const compareRubricCriteria = ['correctness', 'clarity', 'conciseness'] as const;
export type CompareRubricCriterion = (typeof compareRubricCriteria)[number];
/** Optional 1-5 scores per criterion for one answer. */
export type CompareRubric = Partial<Record<CompareRubricCriterion, number>>;

/** A settled compare column as stored in run history. */
export interface ICompareRunColumn {
  id: string;
  model: enabledModelsType;
  modelLabel: string;
  provider: modelProviderType;
  /** Ran on the free shared keys (true) or needs a key (false). Only example runs set it. */
  isFree?: boolean;
  status: 'done' | 'failed' | 'stopped';
  content: string;
  /** Generated output of image and video runs; text runs only use `content`. */
  image?: IImageMessage['image_url'];
  video?: IVideoMessage['video_url'];
  /** The answer could run Python, whether or not it did. */
  hasPython?: true;
  ranPython?: true;
  pythonRuns?: PythonRun[];
  /** The pictures inside an attached document couldn't be sent, so the answer uses only its text. */
  arePicturesLeftOut?: true;
  /** Files Python made. History keeps their names, not their data. */
  fileAttachments?: ImageAttachment[];
  error?: string;
  /** Milliseconds from request start, without the time spent getting Python ready; reasoning start is set only when reasoning was streamed. */
  ttftMs?: number;
  totalMs?: number;
  reasoningStartMs?: number;
  usage?: ChatResponseMetadata['usage'];
  finishReason?: string;
  /** The model that actually served the request, when the provider reports a different id. */
  servedModelId?: string;
  costUsd?: number;
  rubric?: CompareRubric;
  /** Per-slot overrides of the model's default settings. */
  settings?: CompareSlotSettings;
  /** 1-based sample number when a slot ran the same configuration more than once. */
  sample?: number;
  /** The compare slot the column ran from, so its pane stays put when the run is reopened. */
  slotId?: string;
  /** Earlier turns of this column's conversation, oldest first (follow-up runs only). */
  history?: CompareTurn[];
}

/** Overrides a compare slot can apply on top of the model's default config. */
export interface CompareSlotSettings {
  temperature?: number;
  maxTokens?: number;
  profile?: profilesType;
  /** False keeps the model from running Python. Unset lets it, where it can. */
  pythonTool?: false;
  /** Image models. */
  size?: string;
  quality?: 'standard' | 'hd';
  style?: 'vivid' | 'natural';
  /** Video models. */
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
}

export interface CompareTurn {
  prompt: string;
  answer: string;
}

/** Saved prompt list run in sequence against the same models. */
export interface ICompareSuite {
  id: string;
  name: string;
  prompts: string[];
  createdAt: number;
}

/** Ties a run to one execution of a suite. */
export interface CompareSuiteTag {
  suiteId: string;
  suiteName: string;
  /** One id per suite execution, shared by all of its runs. */
  suiteRunId: string;
  /** 0-based position of this prompt within the suite. */
  index: number;
  total: number;
}

export interface ICompareRun {
  id: string;
  timestamp: number;
  prompt: string;
  columns: ICompareRunColumn[];
  winner: CompareWinner | null;
  /** The voted column, which disambiguates runs with the same model in several columns. */
  winnerColumnId?: string;
  /** Columns were shuffled and model names hidden until the vote. */
  blind?: boolean;
  /** The run this one followed up on. */
  parentRunId?: string;
  /** Names and types of attached files; their data is not kept in history. */
  attachments?: Array<{ name: string; mediaType: string; size: number }>;
  suite?: CompareSuiteTag;
  /** Unset for text runs, so records saved before media support stay valid. */
  outputType?: Exclude<CompareOutputType, 'text'>;
  /** Set once the run fell out of the newest media runs and its media was dropped. */
  isMediaPruned?: boolean;
  /** The read-only example run shown to visitors; it is never saved or voted on. */
  isExample?: boolean;
}

export interface ICompareVote {
  /** The compare run id, so changing a vote replaces the earlier record. */
  id: string;
  timestamp: number;
  prompt: string;
  results: ICompareVoteResult[];
  winner: CompareWinner;
  winnerColumnId?: string;
  blind?: boolean;
  outputType?: ICompareRun['outputType'];
}

const newestFirst = (a: { timestamp: number }, b: { timestamp: number }) =>
  b.timestamp - a.timestamp;

export const getCompareVotes = () => readList<ICompareVote>('compareVotes');

/** Insert or replace a vote by run id, keeping the newest MAX_COMPARE_VOTES records. */
export const saveCompareVote = async (vote: ICompareVote) => {
  if (!activeWorkspaceAccount) return false;
  await updateList<ICompareVote>('compareVotes', (votes) =>
    [vote, ...votes.filter(({ id }) => id !== vote.id)]
      .sort(newestFirst)
      .slice(0, MAX_COMPARE_VOTES)
  );
  return true;
};

export const clearCompareVotes = () => clearList('compareVotes');

export const getCompareRuns = () => readList<ICompareRun>('compareRuns');

/** Drops the generated media of a run, keeping its prompt, metrics and votes. */
const pruneRunMedia = (run: ICompareRun): ICompareRun => ({
  ...run,
  isMediaPruned: true,
  columns: run.columns.map(({ image, video, ...column }) => ({
    ...column,
    ...(image ? { image: { url: '', alt: image.alt, size: image.size } } : {}),
    ...(video ? { video: { ...video, url: '', sourceUrl: undefined, thumbnail: undefined } } : {}),
  })),
});

/**
 * Insert or replace runs by id, keeping the newest MAX_COMPARE_RUNS records. Only the newest
 * MAX_COMPARE_MEDIA_RUNS image and video runs keep their media.
 */
export const saveCompareRuns = async (saved: readonly ICompareRun[]) => {
  if (!activeWorkspaceAccount) return false;
  const { stored: added, fileIds } = await storeRunPictures(saved);
  const savedIds = new Set(saved.map(({ id }) => id));
  await updateList<ICompareRun>(
    'compareRuns',
    (runs) => {
      let mediaRuns = 0;
      return [...added, ...runs.filter(({ id }) => !savedIds.has(id))]
        .sort(newestFirst)
        .slice(0, MAX_COMPARE_RUNS)
        .map((run) => {
          if (!run.outputType || run.isMediaPruned) return run;
          mediaRuns += 1;
          return mediaRuns > MAX_COMPARE_MEDIA_RUNS ? pruneRunMedia(run) : run;
        });
    },
    fileIds
  );
  return true;
};

export const saveCompareRun = (run: ICompareRun) => saveCompareRuns([run]);

export const deleteCompareRuns = async (runIds: readonly string[]) => {
  if (!activeWorkspaceAccount) return;
  await updateList<ICompareRun>('compareRuns', (runs) =>
    runs.filter(({ id }) => !runIds.includes(id))
  );
};

export const getCompareSuites = () => readList<ICompareSuite>('compareSuites');

/** Insert or replace a suite by id, newest first. */
export const saveCompareSuite = async (suite: ICompareSuite) => {
  if (!activeWorkspaceAccount) return false;
  await updateList<ICompareSuite>('compareSuites', (suites) =>
    [suite, ...suites.filter(({ id }) => id !== suite.id)]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_COMPARE_SUITES)
  );
  return true;
};

export const deleteCompareSuite = async (suiteId: string) => {
  if (!activeWorkspaceAccount) return;
  await updateList<ICompareSuite>('compareSuites', (suites) =>
    suites.filter(({ id }) => id !== suiteId)
  );
};

export const clearCompareRuns = () => clearList('compareRuns');

export interface AddedRecords<T> {
  added: number;
  kept: number;
  /** Those kept, as they are here. */
  here: T[];
  noRoom: number;
}

/**
 * Adds records from a backup, newest first, while there is room: nothing saved here is replaced or
 * pushed out. A record whose id is here already is left as it is.
 */
const addMissingRecords = async <T extends { id: string }>(
  table: db.ListTable,
  records: readonly T[],
  {
    limit,
    timeOf,
    prepare = (added) => added,
    fileIds,
  }: {
    limit: number;
    timeOf: (record: T) => number;
    prepare?: (added: T[], stored: readonly T[]) => T[];
    fileIds?: Iterable<string>;
  }
): Promise<AddedRecords<T>> => {
  let outcome!: AddedRecords<T>;
  await updateList<T>(
    table,
    (stored) => {
      const newest = (a: T, b: T) => timeOf(b) - timeOf(a);
      const ids = new Set(stored.map(({ id }) => id));
      const missing = records.filter(({ id }) => !ids.has(id) && ids.add(id)).sort(newest);
      const added = prepare(missing.slice(0, Math.max(0, limit - stored.length)), stored);
      const given = new Set(records.map(({ id }) => id));
      outcome = {
        added: added.length,
        kept: records.length - missing.length,
        here: stored.filter(({ id }) => given.has(id)),
        noRoom: missing.length - added.length,
      };
      return [...stored, ...added];
    },
    fileIds
  );
  return outcome;
};

export const addCompareVotes = (votes: readonly ICompareVote[]) =>
  addMissingRecords('compareVotes', votes, {
    limit: MAX_COMPARE_VOTES,
    timeOf: ({ timestamp }) => timestamp,
  });

export const addCompareSuites = (suites: readonly ICompareSuite[]) =>
  addMissingRecords('compareSuites', suites, {
    limit: MAX_COMPARE_SUITES,
    timeOf: ({ createdAt }) => createdAt,
  });

/**
 * Past the media limit the added runs lose their pictures and videos, never the ones here. `fileIds`
 * are the files stored just before for these runs.
 */
export const addCompareRuns = async (runs: readonly ICompareRun[], fileIds?: Iterable<string>) => {
  const hasMedia = ({ outputType, isMediaPruned }: ICompareRun) =>
    Boolean(outputType) && !isMediaPruned;
  let withoutMedia = 0;
  const outcome = await addMissingRecords('compareRuns', runs, {
    limit: MAX_COMPARE_RUNS,
    timeOf: ({ timestamp }) => timestamp,
    prepare: (added, stored) => {
      let mediaRuns = stored.filter(hasMedia).length;
      return added.map((run) => {
        if (!hasMedia(run)) return run;
        mediaRuns += 1;
        if (mediaRuns <= MAX_COMPARE_MEDIA_RUNS) return run;
        withoutMedia += 1;
        return pruneRunMedia(run);
      });
    },
    fileIds,
  });
  return { ...outcome, withoutMedia };
};

export const clearLocalData = async () => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return;
  // First, or one could still be moved after the others are gone.
  await deleteOldRecords(accountId);
  await db.deleteAccountRows(accountId);
};

/*
 * Movie Maker persistence. Callers run every read-modify-write through `enqueueMovieWrite`, so
 * writes never interleave and no sweep takes media for unused before the record naming it is in. Saves write blobs and documents before the universe list entry,
 * and deletes remove the list entry first: a crash can only leave unreachable records behind,
 * which `sweepMovieStorage` removes, never a visible record that points at missing data.
 */

interface MovieWorldDocument extends MovieWorld {
  v: number;
}

export interface MovieStoriesData {
  stories: MovieStory[];
  scenes: MovieScene[];
}

/** False for what a missing id turns into as text. */
export const isRecordId = (id: unknown): id is string =>
  typeof id === 'string' && Boolean(id) && id !== 'undefined' && id !== 'null';

export const getSavedVideo = (jobId: string) => readBlob('videoData', jobId);

/** The size of each saved video, by provider job. */
export const getSavedVideoSizes = async (): Promise<Map<string, number>> => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return new Map();
  // First: once moved, they are in the other.
  const old = await readOldVideoSizes(accountId);
  return new Map([...old, ...(await db.readVideoSizes(accountId))]);
};

const addUp = (sizes: ReadonlyMap<string, number>) =>
  [...sizes.values()].reduce((sum, size) => sum + size, 0);

export const getSavedVideoBytes = async () => addUp(await getSavedVideoSizes());

/**
 * Keeps a finished video, up to `limit` bytes for all of them. It counts as saved only once it
 * reads back whole: until then, and whenever the copy is missing, the provider's own is used, so
 * never drop a message's `jobId` or `sourceUrl`. Nothing is removed to make room, since the
 * person paid for it, and only a copy written here is removed when it can't be read: the same video
 * may be saved from elsewhere, or another tab, at the same time.
 */
export const saveVideo = async (
  jobId: string,
  blob: Blob,
  limit = MAX_SAVED_VIDEO_BYTES
): Promise<'saved' | 'full' | 'failed'> => {
  const accountId = activeWorkspaceAccount;
  if (!accountId || !blob.size) return 'failed';
  try {
    let here = await getSavedVideo(jobId);
    if (!here) {
      const old = await readOldVideoSizes(accountId);
      const outcome = await db.writeVideo(
        accountId,
        jobId,
        blob,
        (sizes) => addUp(new Map([...old, ...sizes])) + blob.size > limit
      );
      if (outcome === 'refused') return 'full';
      const readHere = () => db.readBlob(accountId, 'videoData', jobId);
      if (outcome === 'written') {
        if (await db.readsBackWhole(blob, readHere)) return 'saved';
        await db.deleteVideo(accountId, jobId);
        return 'failed';
      }
      here = await readHere();
    }
    // Whoever wrote it may not have read it back yet.
    return here && (await db.readsBackWhole(here, async () => here)) ? 'saved' : 'failed';
  } catch (error) {
    console.error('Failed to save a video', error);
    return isStorageFull(error) ? 'full' : 'failed';
  }
};

const videoJobIds = (messages: readonly IMessage[]) =>
  messages.flatMap((message) =>
    message.type === 'video_url' && message.video_url.jobId ? [message.video_url.jobId] : []
  );

/** The videos some message shows: stored ones, and `inMemory`, such as an incognito chat's. */
const usedVideoJobIds = async (inMemory: readonly IMessage[]) => {
  const stored = activeWorkspaceAccount ? await db.readVideoJobIds(activeWorkspaceAccount) : [];
  return new Set([...stored, ...videoJobIds(inMemory)]);
};

/** The saved videos that a stored message shows. */
export const getShownSavedVideos = async () => {
  const saved = await getSavedVideoSizes();
  if (!saved.size) return [];
  const used = await usedVideoJobIds([]);
  return [...saved].flatMap(([jobId, bytes]) => (used.has(jobId) ? [{ jobId, bytes }] : []));
};

/** Removes the videos of deleted messages, except those another chat, such as a fork, shows. */
export const removeVideosOf = async (
  deleted: readonly IMessage[],
  inMemory: readonly IMessage[] = []
) => {
  const accountId = activeWorkspaceAccount;
  const jobIds = new Set(videoJobIds(deleted));
  if (!accountId || !jobIds.size) return;
  const used = await usedVideoJobIds(inMemory);
  const isUnused = (jobId: string) => jobIds.has(jobId) && !used.has(jobId);
  // First, or one could still be moved after the others are gone.
  await deleteOldRecords(accountId, (old) => old?.table === 'videoData' && isUnused(old.id));
  await db.removeUnusedVideos(accountId, isUnused);
};

const UNUSED_VIDEO_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * Removes the videos no message has shown for a day. Until then their message may not be stored
 * yet, or may still come back, from Undo or in another tab.
 */
export const sweepSavedVideos = async (inMemory: readonly IMessage[] = [], now = Date.now()) => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return;
  // Read first: most people have no saved videos. One still to be moved is looked at once it is here.
  const saved = [...(await db.readVideoSizes(accountId)).keys()];
  if (!saved.length) return;
  const used = await usedVideoJobIds(inMemory);
  const known = (await readSetting<Record<string, number>>(unusedVideosKey)) ?? {};
  const unused = Object.fromEntries(
    saved.filter((jobId) => !used.has(jobId)).map((jobId) => [jobId, known[jobId] ?? now])
  );
  const isExpired = (jobId: string) =>
    jobId in unused && now - unused[jobId] > UNUSED_VIDEO_KEPT_MS;
  await db.removeUnusedVideos(accountId, isExpired);
  await writeSetting(
    unusedVideosKey,
    Object.fromEntries(Object.entries(unused).filter(([jobId]) => !isExpired(jobId)))
  );
};

/** Null when this browser doesn't have it. Its content may still be damaged: see `readChatFile`. */
export const getChatFile = async (fileId: string): Promise<Blob | null> => {
  return activeWorkspaceAccount ? db.readFile(activeWorkspaceAccount, fileId) : null;
};

/** Whether this browser has it, without reading it. */
export const hasChatFile = async (fileId: string) =>
  activeWorkspaceAccount ? db.hasFile(activeWorkspaceAccount, fileId) : false;

/**
 * The file, or null when this browser no longer has it whole. One whose data was lost on disk still
 * comes with its size: reading it then fails, or gives nothing, so its content is checked.
 */
export const readChatFile = async (fileId: string, accountId = activeWorkspaceAccount) => {
  try {
    const blob = accountId ? await db.readFile(accountId, fileId) : null;
    return blob && (await hashFile(blob)) === fileId ? blob : null;
  } catch (error) {
    console.error('Failed to read a file', error);
    return null;
  }
};

export const getChatFileIds = async () =>
  activeWorkspaceAccount ? db.readFileIds(activeWorkspaceAccount) : [];

/** Call it before the messages that name the file are written, never the other way round. */
export const saveChatFile = async (
  fileId: string,
  blob: Blob,
  accountId = activeWorkspaceAccount
): Promise<'saved' | 'full' | 'failed'> => {
  if (!accountId) return 'failed';
  if (await readChatFile(fileId, accountId)) return 'saved';
  try {
    return (await db.writeFile(accountId, fileId, blob)) ? 'saved' : 'failed';
  } catch (error) {
    console.error('Failed to save a file', error);
    return isStorageFull(error) ? 'full' : 'failed';
  }
};

/** Whether this browser keeps Blobs at all: some refuse them, such as Safari in a private window. */
export const canKeepBlobs = async () => {
  if ((await saveChatFile('probe', new Blob(['a']))) !== 'saved') return false;
  if (activeWorkspaceAccount) await db.deleteFiles(activeWorkspaceAccount, ['probe']);
  return true;
};

/**
 * Removes the chat files, or those of `among`, that neither a stored message nor `getInMemory`,
 * which returns whatever may name one in this tab, uses. What other tabs have in memory can't be
 * seen from here, so while one is open nothing is removed, and the sweep of a later load does it.
 */
export const removeUnusedFiles = async (
  getInMemory: () => unknown,
  among?: ReadonlySet<string>
) => {
  const accountId = activeWorkspaceAccount;
  if (!accountId || (among && !among.size) || (await isOpenInOtherTab(accountId))) return;
  // Pictures of runs being moved are stored before the runs that name them.
  if (await isWaiting(accountId, ['compareRuns'])) return;
  await db.removeUnusedFiles(accountId, () => collectFileIds(getInMemory()), among);
};

/** True, too, when it can't be told. A tab opened later reads the messages as stored now. */
export const isOpenInOtherTab = async (accountId: string) => {
  if (tabHold?.accountId !== accountId || !(await tabHold.isHeld)) return true;
  const { held = [] } = await navigator.locks.query();
  return held.filter(({ name }) => name === tabLock(accountId)).length > 1;
};

const arrayOrEmpty = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** Records saved before a field existed get its default. */
const withDefaults = (universe: MovieUniverse) =>
  createMovieUniverse({ ...universe, now: universe.createdAt });

export const getMovieUniverses = async (): Promise<MovieUniverse[]> => {
  return (await readList<MovieUniverse>('movieUniverses')).map(withDefaults);
};

/** One step across tabs, like `updateThreads`. */
const updateMovieUniverses = async (change: (universes: MovieUniverse[]) => MovieUniverse[]) => {
  await updateList<MovieUniverse>('movieUniverses', (universes) =>
    change(universes.map(withDefaults))
  );
};

type MovieDocuments = 'movieWorlds' | 'movieStories' | 'movieTakes';

/** A missing id is a bug, so it fails instead of writing under "undefined". */
const readDocument = async <T>(table: MovieDocuments, id: string) => {
  if (!isRecordId(id)) throw new Error(`Missing ${table} id.`);
  return readValue<T>(table, id);
};

const writeDocument = async (table: MovieDocuments, id: string, document: object) => {
  if (!isRecordId(id)) throw new Error(`Missing ${table} id.`);
  if (!activeWorkspaceAccount) throw new Error('No workspace is active.');
  await db.writeValue(activeWorkspaceAccount, table, id, { v: MOVIE_SCHEMA_VERSION, ...document });
};

/** Inserts or replaces a universe in the list. Write its documents first. */
export const saveMovieUniverse = (universe: MovieUniverse) =>
  updateMovieUniverses((universes) =>
    universes.some(({ id }) => id === universe.id)
      ? universes.map((entry) => (entry.id === universe.id ? universe : entry))
      : [...universes, universe]
  );

export const getMovieWorld = async (universeId: string): Promise<MovieWorld> => {
  const stored = await readDocument<MovieWorldDocument>('movieWorlds', universeId);
  if (!stored) return emptyMovieWorld();
  return {
    characters: arrayOrEmpty(stored.characters),
    locations: arrayOrEmpty(stored.locations),
    assets: arrayOrEmpty(stored.assets),
    canon: arrayOrEmpty(stored.canon),
    arcs: arrayOrEmpty(stored.arcs),
  };
};

export const saveMovieWorld = (universeId: string, world: MovieWorld) =>
  writeDocument('movieWorlds', universeId, world);

export const getMovieStories = async (universeId: string): Promise<MovieStoriesData> => {
  const stored = await readDocument<MovieStoriesData>('movieStories', universeId);
  return { stories: arrayOrEmpty(stored?.stories), scenes: arrayOrEmpty(stored?.scenes) };
};

export const saveMovieStories = (universeId: string, { stories, scenes }: MovieStoriesData) =>
  writeDocument('movieStories', universeId, { stories, scenes });

export const getMovieTakes = async (storyId: string): Promise<MovieTake[]> => {
  const stored = await readDocument<{ takes: MovieTake[] }>('movieTakes', storyId);
  return arrayOrEmpty(stored?.takes);
};

export const saveMovieTakes = (storyId: string, takes: MovieTake[]) =>
  writeDocument('movieTakes', storyId, { takes });

export const getMovieBlob = (blobKey: string) => readBlob('movieBlobs', blobKey);

export const getMovieBlobKeys = async () => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return new Set<string>();
  // First: once moved, they are in the other.
  const old = await readOldIds(accountId, 'movieBlobs');
  return new Set([...old, ...(await db.readIds(accountId, 'movieBlobs'))]);
};

/** Blobs are immutable: a key is written once and never overwritten. */
export const saveMovieBlob = async (blobKey: string, blob: Blob) => {
  if (!isRecordId(blobKey)) throw new Error('Missing movieBlobs id.');
  if (!activeWorkspaceAccount) throw new Error('No workspace is active.');
  await db.writeMovieBlob(activeWorkspaceAccount, blobKey, blob);
};

/** Loads a whole universe for copying, or null when it is not in the list. */
export const loadMovieBundle = async (universeId: string): Promise<MovieUniverseBundle | null> => {
  const universe = (await getMovieUniverses()).find(({ id }) => id === universeId);
  if (!universe) return null;
  const [world, { stories, scenes }] = await Promise.all([
    getMovieWorld(universeId),
    getMovieStories(universeId),
  ]);
  const takes = (await Promise.all(stories.map(({ id }) => getMovieTakes(id)))).flat();
  return { universe, world, stories, scenes, takes };
};

/** Writes a whole universe. The list entry goes last, so a partial write stays invisible. */
export const saveMovieBundle = async (bundle: MovieUniverseBundle) => {
  const universeId = bundle.universe.id;
  await saveMovieWorld(universeId, bundle.world);
  await saveMovieStories(universeId, { stories: bundle.stories, scenes: bundle.scenes });
  const storyBySceneId = new Map(bundle.scenes.map(({ id, storyId }) => [id, storyId]));
  for (const story of bundle.stories) {
    await saveMovieTakes(
      story.id,
      bundle.takes.filter(({ sceneId }) => storyBySceneId.get(sceneId) === story.id)
    );
  }
  await saveMovieUniverse(bundle.universe);
};

/** Hides the universe at once. The sweep then removes its records and any media nothing else uses. */
export const deleteMovieUniverse = (universeId: string) =>
  updateMovieUniverses((universes) => universes.filter(({ id }) => id !== universeId));

const movieTables = [
  'movieUniverses',
  'movieWorlds',
  'movieStories',
  'movieTakes',
  'movieBlobs',
] as const;

const moviesLock = () => `polychat-movies:${activeWorkspaceAccount}`;

/**
 * Holds off sweeps, in every tab, until the function it gives is called. Any number of writers can
 * hold it at once. A sweep never waits for them: it is skipped, and the next one does its work.
 * Await the function before a sweep of your own, as a lock is not free the moment it is let go.
 */
export const holdMovieSweeps = async (): Promise<() => Promise<void>> => {
  if (typeof navigator === 'undefined' || !navigator.locks) return async () => {};
  return new Promise((resolve, reject) => {
    const freed: Promise<void> = navigator.locks.request(
      moviesLock(),
      { mode: 'shared' },
      () => new Promise<void>((free) => resolve(() => (free(), freed)))
    );
    freed.catch(reject);
  });
};

/**
 * Removes this account's Movie Maker records that no listed universe reaches, and blobs that no
 * remaining record uses. Run it through `enqueueMovieWrite` with `sweep`, never in the write itself,
 * whose own hold would have it skipped.
 */
export const sweepMovieStorage = async () => {
  if (!activeWorkspaceAccount) return;
  if (typeof navigator === 'undefined' || !navigator.locks) return removeUnusedMovieRecords();
  await navigator.locks.request(moviesLock(), { ifAvailable: true }, async (lock) => {
    if (lock) await removeUnusedMovieRecords();
  });
};

const removeUnusedMovieRecords = async () => {
  const accountId = activeWorkspaceAccount;
  if (!accountId) return;
  // What still waits to be moved may be what names a record that is here.
  if (await isWaiting(accountId, [...movieTables])) return;
  const universeIds = (await getMovieUniverses()).map(({ id }) => id);
  const [worlds, storyData] = await Promise.all([
    Promise.all(universeIds.map(getMovieWorld)),
    Promise.all(universeIds.map(getMovieStories)),
  ]);
  const storyIds = storyData.flatMap(({ stories }) => stories.map(({ id }) => id));
  const takes = (await Promise.all(storyIds.map(getMovieTakes))).flat();
  const used = {
    movieWorlds: universeIds,
    movieStories: universeIds,
    movieTakes: storyIds,
    movieBlobs: collectMovieBlobKeys(worlds, takes),
  };
  for (const table of Object.keys(used) as (keyof typeof used)[]) {
    const kept = new Set<string>(used[table]);
    const ids = await db.readIds(accountId, table);
    await db.deleteValues(
      accountId,
      table,
      ids.filter((id) => !kept.has(id))
    );
  }
};
