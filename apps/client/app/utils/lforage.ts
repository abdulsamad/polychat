import localforage from 'localforage';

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
  getDefaultModelConfig,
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
import { migrateCustomInstructions, type Assistant } from '@/utils/assistants';
import { SaveBlockedError } from '@/utils/save-status';
import { parseSavedList } from '@/utils/saved-reports/schema';
import type { SavedReport } from '@/utils/saved-reports/schema';
import {
  getDeviceStorage,
  type DeclaredStore,
  type StoredKey,
  type StoredKeyName,
} from '@/utils/storage-keys';

/**
 * Stored thread format. Version 3 stopped saving a temperature with every chat, so a profile's
 * own temperature applies until the chat sets one. Version 4 did the same for the 3000-token reply
 * limit, so the chat's limit is Auto until it picks one. Version 5 turned web search on by default
 * for new chats; older ones keep it as it was.
 */
export const THREAD_VERSION = 5;

/**
 * Drops the values older versions saved with every text chat in place of "unset": temperature 0.5
 * before version 3 and a 3000-token reply limit before version 4. Unset hands the temperature back
 * to the profile and the reply limit to Auto.
 */
const dropSavedDefaults = <T extends { temperature?: number; maxTokens?: number | null }>(
  modelConfig: T,
  version = 0
): T => {
  const { temperature, maxTokens, ...rest } = modelConfig;
  return {
    ...rest,
    ...(temperature !== undefined && !(version < 3 && temperature === 0.5) && { temperature }),
    ...(maxTokens !== undefined && !(version < 4 && maxTokens === 3000) && { maxTokens }),
  } as T;
};

/**
 * Search used to be offered on DeepSeek Flash, which ignores it. Left on there, it would now mean
 * Firecrawl, which nobody picked and which bills for itself.
 */
const searchedInVain = ({
  model,
  modelConfig,
}: Partial<Pick<IThreadSettings<enabledModelsType>, 'model' | 'modelConfig'>>) =>
  model === ('deepseek-flash' as string) &&
  modelConfig?.webSearch === true &&
  !modelConfig.searchWith;

export const settingsKey = 'config';
export const threadsKey = 'threads';
export const userSettingsKey = 'user-settings';

export const assistantsKey = 'assistants';
export const savedReportsKey = 'saved-reports';
export const messagesKey = 'messages';
export const startedToastKey = 'has-seen-started-toast';
export const demoThreadsDismissedKey = 'demo-threads-dismissed';
/** Set once the empty chats saved before chats waited for a first message have been removed. */
export const emptyChatsClearedKey = 'empty-chats-cleared';
/** When this browser last made a backup, not whether its file was kept. */
export const lastBackupKey = 'last-backup';
export const compareVotesKey = 'compare-votes';
/** Only the newest compare votes are kept so the store stays small. */
export const MAX_COMPARE_VOTES = 500;
export const compareRunsKey = 'compare-runs';
/** Runs include full answers, so history keeps fewer records than votes. */
export const MAX_COMPARE_RUNS = 100;
/** Generated images are large, so only the newest media runs keep their media in history. */
export const MAX_COMPARE_MEDIA_RUNS = 20;
/** Shared, account-independent cache of public model prices. */
export const modelPricingKey = 'openrouter-model-pricing';
export const compareSuitesKey = 'compare-suites';
export const MAX_COMPARE_SUITES = 50;
export const MAX_SUITE_PROMPTS = 20;
/** Movie Maker: one list of universes, one document per universe or story, one key per blob. */
export const movieUniversesKey = 'movie-universes';
export const movieWorldKey = 'movie-world';
export const movieStoriesKey = 'movie-stories';
export const movieTakesKey = 'movie-takes';
export const movieBlobKey = 'movie-blob';
const movieKeys = [movieUniversesKey, movieWorldKey, movieStoriesKey, movieTakesKey, movieBlobKey];
/** Videos made in chats: one record per provider job, so a chat and its forks share it. */
export const savedVideoKey = 'chat-video';
/** When each saved video was first found unused, by provider job. */
export const unusedVideosKey = 'chat-videos-unused';
export const MAX_SAVED_VIDEO_BYTES = 500 * 1024 * 1024;
/** Files attached to chats: one Blob each, named by the SHA-256 of its bytes. */
export const chatFileKey = 'chat-file';
const anonymousWorkspaceKey = 'anonymous-workspace-account';

export const lforage: DeclaredStore = localforage.createInstance({
  name: 'polychat',
  description: 'A chat application',
  version: 1.0,
});

let activeWorkspaceAccount: string | null = null;

export const getAnonymousWorkspaceAccount = () => {
  if (typeof window === 'undefined') return 'anonymous-server';

  const stored = getDeviceStorage().getItem(anonymousWorkspaceKey);
  if (stored) return stored;

  const accountId = `anonymous-${crypto.randomUUID()}`;
  getDeviceStorage().setItem(anonymousWorkspaceKey, accountId);
  return accountId;
};

/** How long to wait for another tab's lock: one that is stuck would hold up every save here. */
export const LOCK_WAIT_MS = 10_000;
/** For a lock already waited out, until it is free again: writes behind that one don't add up. */
const STUCK_LOCK_WAIT_MS = 1000;
const stuckLocks = new Set<string>();

/**
 * Runs alone across this browser's tabs. It can't be nested in itself. The limit is only on the
 * wait: once `run` has the lock it takes as long as it needs, and it never runs without it.
 */
const withLock = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
  if (typeof navigator === 'undefined' || !navigator.locks) return run();
  const waiting = new AbortController();
  let isGranted = false;
  const timer = setTimeout(
    () => waiting.abort(),
    stuckLocks.has(name) ? STUCK_LOCK_WAIT_MS : LOCK_WAIT_MS
  );
  try {
    return (await navigator.locks.request(name, { signal: waiting.signal }, () => {
      isGranted = true;
      clearTimeout(timer);
      stuckLocks.delete(name);
      return run();
    })) as T;
  } catch (error) {
    if (isGranted || !waiting.signal.aborted) throw error;
    stuckLocks.add(name);
    throw new SaveBlockedError(`Another tab holds ${name.split(':')[0]}`);
  } finally {
    clearTimeout(timer);
  }
};

const scopedKey = <Name extends StoredKeyName>(key: Name): `${Name}:${string}` | null =>
  activeWorkspaceAccount ? `${key}:${activeWorkspaceAccount}` : null;

/**
 * Every tab holds this lock, shared, for as long as it has an account's chats in memory: some, such
 * as an incognito fork, may name a file that no stored chat does. `removeUnusedFiles` looks for it.
 */
const chatFilesLock = (accountId: string) => `polychat-files:${accountId}`;
let chatFilesHold: { accountId: string; isHeld: Promise<boolean>; release: () => void } | null =
  null;
/** Chats load without the lock after this long, and then this tab removes no files. */
const HOLD_WAIT_MS = 2000;

const holdChatFiles = (accountId: string | null) => {
  if (chatFilesHold?.accountId === accountId) return;
  chatFilesHold?.release();
  chatFilesHold = null;
  if (!accountId || typeof navigator === 'undefined' || !navigator.locks) return;
  let release = () => {};
  const isHeld = new Promise<boolean>((resolve) => {
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), HOLD_WAIT_MS);
    navigator.locks
      .request(chatFilesLock(accountId), { mode: 'shared', signal: waiting.signal }, () => {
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
  chatFilesHold = { accountId, isHeld, release: () => void isHeld.then(() => release()) };
};

export const setActiveWorkspaceAccount = (accountId: string | null) => {
  activeWorkspaceAccount = accountId;
  holdChatFiles(accountId);
};

export const getActiveWorkspaceAccount = () => activeWorkspaceAccount;

export const getConfig = async (): Promise<IConfig | null> => {
  const key = scopedKey(settingsKey);
  return key ? ((await lforage.getItem(key)) as IConfig | null) : null;
};

export const setConfig = async (config: IConfig) => {
  const key = scopedKey(settingsKey);
  if (key) await lforage.setItem(key, config);
};

/**
 * Reads the account's assistants and, with `change`, saves them changed, as one step: other tabs
 * wait for this one (a Web Lock) and `change` is given what is stored now. The first read turns
 * the old "Custom instructions" text into an assistant. That text stays in the settings record for
 * now, so going back to the previous version loses nothing.
 */
export const updateAssistants = async (
  change?: (assistants: Assistant[]) => Assistant[]
): Promise<Assistant[]> => {
  const key = scopedKey(assistantsKey);
  const configKey = scopedKey(settingsKey);
  if (!key || !configKey) {
    if (change) throw new Error('No workspace is open to save assistants in');
    return [];
  }
  const run = async () => {
    const stored = await lforage.getItem<Assistant[]>(key);
    const current = Array.isArray(stored)
      ? stored
      : migrateCustomInstructions((await lforage.getItem<IConfig>(configKey))?.customInstructions);
    if (change) {
      const next = change(current);
      await lforage.setItem(key, next);
      return next;
    }
    if (current !== stored && current.length) {
      // With storage full this fails, and must not keep the chats from loading.
      await lforage
        .setItem(key, current)
        .catch((error) => console.error('Failed to save the migrated assistant', error));
    }
    return current;
  };
  return withLock(`polychat-assistants:${key}`, run);
};

/** The same for saved reports. What can't be used is left out, and goes with the next change. */
export const updateSavedReports = async (
  change?: (saved: SavedReport[]) => SavedReport[]
): Promise<SavedReport[]> => {
  const key = scopedKey(savedReportsKey);
  if (!key) {
    if (change) throw new Error('No workspace is open to save reports in');
    return [];
  }
  const run = async () => {
    const saved = parseSavedList(await lforage.getItem(key));
    if (!change) return saved;
    const next = change(saved);
    await lforage.setItem(key, next);
    return next;
  };
  return withLock(`polychat-saved-reports:${key}`, run);
};

const readThreads = async (key: StoredKey): Promise<IThreads | null> => {
  const stored = (await lforage.getItem(key)) as IThreads | null;
  if (!stored) return null;

  return stored.map((thread) => {
    const isLegacy = (thread.metadata?.version ?? 0) < THREAD_VERSION;
    const storedConfig = thread.settings.modelConfig ?? {};
    const searchedOnRequest = (thread.metadata?.version ?? 0) < 5;
    return {
      ...thread,
      settings: {
        ...thread.settings,
        modelConfig: {
          ...getDefaultModelConfig(thread.settings.model),
          ...(isLegacy ? dropSavedDefaults(storedConfig, thread.metadata?.version) : storedConfig),
          ...(searchedOnRequest && {
            webSearch: storedConfig.webSearch === true && !searchedInVain(thread.settings),
          }),
        },
        profile: profiles.some(({ code }) => code === thread.settings.profile)
          ? thread.settings.profile
          : 'normal',
      },
      // Saved back with the next write, so a temperature chosen later is kept.
      metadata: { ...thread.metadata, version: THREAD_VERSION },
    };
  });
};

export const getThreads = async (): Promise<IThreads | null> => {
  const key = scopedKey(threadsKey);
  return key ? readThreads(key) : null;
};

/** Replaces the whole list, another tab's chats included, so only tests use it. */
export const setThreads = async (threads: IThreads) => {
  const key = scopedKey(threadsKey);
  if (key) await lforage.setItem(key, threads);
};

const withThreadsLock = <T>(key: StoredKey, run: () => Promise<T>) =>
  withLock(`polychat-threads:${key}`, run);
const withMessagesLock = <T>(key: StoredKey, run: () => Promise<T>) =>
  withLock(`polychat-messages:${key}`, run);

/**
 * Reads, changes and writes the chat list as one step, so two tabs never undo each other: other
 * tabs wait for this one, and `change` is given what is stored now. Change only the chats meant,
 * and never hand back a list read earlier. The same list handed back writes nothing.
 *
 * Lock order: the save queue, then this lock, then the one in `updateMessages`. So `change` may
 * call `updateMessages`, but never wait for `enqueuePersistence`. `undo` puts back what `change`
 * did besides, before another tab gets in, when it or the write fails.
 */
export const updateThreads = async (
  change: (threads: IThreads) => IThreads | Promise<IThreads>,
  undo?: () => Promise<void>
): Promise<IThreads> => {
  const key = scopedKey(threadsKey);
  if (!key) return [];
  return withThreadsLock(key, async () => {
    const stored = (await readThreads(key)) ?? [];
    try {
      const next = await change(stored);
      if (next !== stored) await lforage.setItem(key, next);
      return next;
    } catch (error) {
      await undo?.();
      throw error;
    }
  });
};

export const getUserSettings = async (): Promise<Partial<
  IThreadSettings<enabledModelsType>
> | null> => {
  const key = scopedKey(userSettingsKey);
  if (!key) return null;

  const settings = (await lforage.getItem(key)) as Partial<
    IThreadSettings<enabledModelsType>
  > | null;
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

export const setUserSettings = async (settings: IThreadSettings<enabledModelsType>) => {
  const key = scopedKey(userSettingsKey);
  if (key) await lforage.setItem(key, settings);
};

export const getMessages = async (): Promise<Record<string, IMessage[]> | null> => {
  const key = scopedKey(messagesKey);
  if (!key) return null;

  await chatFilesHold?.isHeld;
  const messages = (await lforage.getItem(key)) as Record<string, IMessage[]>;
  return messages;
};

export const setMessages = async (messages: Record<string, IMessage[]>) => {
  const key = scopedKey(messagesKey);
  if (key) await lforage.setItem(key, messages);
};

/**
 * Reads, changes and writes the account's messages as one step. Every chat's messages share one
 * record, so two tabs writing it at once would each undo the other's chats: other tabs wait for
 * this one (a Web Lock), and `change` is given what is stored now, not what was read earlier. The
 * same messages handed back write nothing. A file the messages name is saved within `change`, so
 * its message is never stored without it, and `removeUnusedFiles` can't come in between.
 */
export const updateMessages = async (
  change: (
    messages: Record<string, IMessage[]>
  ) => Record<string, IMessage[]> | Promise<Record<string, IMessage[]>>
) => {
  const key = scopedKey(messagesKey);
  if (!key) return;
  await withMessagesLock(key, async () => {
    const stored = ((await lforage.getItem(key)) as Record<string, IMessage[]> | null) || {};
    const next = await change(stored);
    if (next !== stored) await lforage.setItem(key, next);
  });
};

/**
 * Removes the chats `choose` names, with their messages. The list goes first, since a chat listed
 * without its messages would look emptied, and its lock is held throughout, so a restore in another
 * tab can't list one again in between. If the messages can't go, the chats are listed again.
 */
export const removeChats = async (choose: (threads: IThreads) => readonly string[]) => {
  const removed: IMessage[] = [];
  let messages: Record<string, IMessage[]> = {};
  let threads: IThreads = [];
  const key = scopedKey(threadsKey);
  if (key) {
    await withThreadsLock(key, async () => {
      const stored = (await readThreads(key)) ?? [];
      const ids = new Set(choose(stored));
      threads = stored.filter(({ id }) => !ids.has(id));
      if (threads.length < stored.length) await lforage.setItem(key, threads);
      if (!ids.size) return;
      await updateMessages((current) => {
        messages = { ...current };
        ids.forEach((id) => {
          removed.push(...(messages[id] ?? []));
          delete messages[id];
        });
        return messages;
      }).catch(async (error) => {
        if (threads.length < stored.length) {
          await lforage
            .setItem(key, stored)
            .catch((undoError) => console.error('Failed to list chats again', undoError));
        }
        throw error;
      });
    });
  }
  /** What is left, and the messages that went. */
  return { threads, messages, removed };
};

export const markStartedToastAsSeen = async (accountId: string | null = activeWorkspaceAccount) => {
  const key = accountId ? (`${startedToastKey}:${accountId}` as const) : null;
  if (!key) return false;

  const hasSeen = await lforage.getItem<boolean>(key);
  if (hasSeen) return false;

  await lforage.setItem(key, true);
  return true;
};

export const hasSeenStartedToast = async () => {
  const key = scopedKey(startedToastKey);
  return key ? Boolean(await lforage.getItem<boolean>(key)) : false;
};

export const getLastBackupTime = async () => {
  const key = scopedKey(lastBackupKey);
  return key ? lforage.getItem<number>(key) : null;
};

export const setLastBackupTime = async (time: number) => {
  const key = scopedKey(lastBackupKey);
  if (key) await lforage.setItem(key, time);
};

export const hasDismissedDemoThreads = async () => {
  const key = scopedKey(demoThreadsDismissedKey);
  return key ? Boolean(await lforage.getItem<boolean>(key)) : false;
};

/** The example chats are not brought back once someone has removed one. */
export const dismissDemoThreads = async () => {
  const key = scopedKey(demoThreadsDismissedKey);
  if (key) await lforage.setItem(key, true);
};

export const hasClearedEmptyChats = async () => {
  const key = scopedKey(emptyChatsClearedKey);
  return key ? Boolean(await lforage.getItem<boolean>(key)) : false;
};

export const markEmptyChatsCleared = async () => {
  const key = scopedKey(emptyChatsClearedKey);
  if (key) await lforage.setItem(key, true);
};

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

/** Waits for a write another tab is in the middle of, which would bring the chats back. */
const removeChatRecords = async () => {
  const listKey = scopedKey(threadsKey);
  const key = scopedKey(messagesKey);
  if (!listKey || !key) return;
  await withThreadsLock(listKey, () =>
    withMessagesLock(key, async () => {
      await Promise.all([lforage.removeItem(listKey), lforage.removeItem(key)]);
      await removeChatFiles(await getChatFileIds());
    })
  );
};

export const deleteAllChats = async () => {
  await removeChatRecords();
  await removeSavedVideos(() => true);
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

export const getCompareVotes = async (): Promise<ICompareVote[]> => {
  const key = scopedKey(compareVotesKey);
  if (!key) return [];

  const votes = await lforage.getItem<ICompareVote[]>(key);
  return Array.isArray(votes) ? votes : [];
};

/** Insert or replace a vote by run id, keeping the newest MAX_COMPARE_VOTES records. */
export const saveCompareVote = async (vote: ICompareVote) => {
  const key = scopedKey(compareVotesKey);
  if (!key) return false;

  const votes = await getCompareVotes();
  const nextVotes = [vote, ...votes.filter(({ id }) => id !== vote.id)]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_COMPARE_VOTES);
  await lforage.setItem(key, nextVotes);
  return true;
};

export const clearCompareVotes = async () => {
  const key = scopedKey(compareVotesKey);
  if (key) await lforage.removeItem(key);
};

export const getCompareRuns = async (): Promise<ICompareRun[]> => {
  const key = scopedKey(compareRunsKey);
  if (!key) return [];

  const runs = await lforage.getItem<ICompareRun[]>(key);
  return Array.isArray(runs) ? runs : [];
};

/** Drops the generated media of a run, keeping its prompt, metrics and votes. */
const pruneRunMedia = (run: ICompareRun): ICompareRun => ({
  ...run,
  isMediaPruned: true,
  columns: run.columns.map(({ image, video, ...column }) => ({
    ...column,
    ...(image ? { image: { ...image, url: '' } } : {}),
    ...(video ? { video: { ...video, url: '', sourceUrl: undefined, thumbnail: undefined } } : {}),
  })),
});

/**
 * Insert or replace runs by id, keeping the newest MAX_COMPARE_RUNS records. Only the newest
 * MAX_COMPARE_MEDIA_RUNS image and video runs keep their media.
 */
export const saveCompareRuns = async (saved: readonly ICompareRun[]) => {
  const key = scopedKey(compareRunsKey);
  if (!key) return false;

  const runs = await getCompareRuns();
  const savedIds = new Set(saved.map(({ id }) => id));
  let mediaRuns = 0;
  const nextRuns = [...saved, ...runs.filter(({ id }) => !savedIds.has(id))]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_COMPARE_RUNS)
    .map((stored) => {
      if (!stored.outputType || stored.isMediaPruned) return stored;
      mediaRuns += 1;
      return mediaRuns > MAX_COMPARE_MEDIA_RUNS ? pruneRunMedia(stored) : stored;
    });
  await lforage.setItem(key, nextRuns);
  return true;
};

export const saveCompareRun = (run: ICompareRun) => saveCompareRuns([run]);

export const deleteCompareRuns = async (runIds: readonly string[]) => {
  const key = scopedKey(compareRunsKey);
  if (!key) return;

  const runs = await getCompareRuns();
  await lforage.setItem(
    key,
    runs.filter(({ id }) => !runIds.includes(id))
  );
};

export const getCompareSuites = async (): Promise<ICompareSuite[]> => {
  const key = scopedKey(compareSuitesKey);
  if (!key) return [];

  const suites = await lforage.getItem<ICompareSuite[]>(key);
  return Array.isArray(suites) ? suites : [];
};

/** Insert or replace a suite by id, newest first. */
export const saveCompareSuite = async (suite: ICompareSuite) => {
  const key = scopedKey(compareSuitesKey);
  if (!key) return false;

  const suites = await getCompareSuites();
  const nextSuites = [suite, ...suites.filter(({ id }) => id !== suite.id)]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_COMPARE_SUITES);
  await lforage.setItem(key, nextSuites);
  return true;
};

export const deleteCompareSuite = async (suiteId: string) => {
  const key = scopedKey(compareSuitesKey);
  if (!key) return;

  const suites = await getCompareSuites();
  await lforage.setItem(
    key,
    suites.filter(({ id }) => id !== suiteId)
  );
};

export const clearCompareRuns = async () => {
  const key = scopedKey(compareRunsKey);
  if (key) await lforage.removeItem(key);
};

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
  key: StoredKey | null,
  stored: readonly T[],
  records: readonly T[],
  {
    limit,
    timeOf,
    prepare = (added) => added,
  }: { limit: number; timeOf: (record: T) => number; prepare?: (added: T[]) => T[] }
): Promise<AddedRecords<T>> => {
  if (!key) throw new Error('No workspace is active.');
  const newestFirst = (a: T, b: T) => timeOf(b) - timeOf(a);
  const ids = new Set(stored.map(({ id }) => id));
  const missing = records.filter(({ id }) => !ids.has(id) && ids.add(id)).sort(newestFirst);
  const added = prepare(missing.slice(0, Math.max(0, limit - stored.length)));
  if (added.length) await lforage.setItem(key, [...stored, ...added].sort(newestFirst));
  const given = new Set(records.map(({ id }) => id));
  return {
    added: added.length,
    kept: records.length - missing.length,
    here: stored.filter(({ id }) => given.has(id)),
    noRoom: missing.length - added.length,
  };
};

export const addCompareVotes = async (votes: readonly ICompareVote[]) =>
  addMissingRecords(scopedKey(compareVotesKey), await getCompareVotes(), votes, {
    limit: MAX_COMPARE_VOTES,
    timeOf: ({ timestamp }) => timestamp,
  });

export const addCompareSuites = async (suites: readonly ICompareSuite[]) =>
  addMissingRecords(scopedKey(compareSuitesKey), await getCompareSuites(), suites, {
    limit: MAX_COMPARE_SUITES,
    timeOf: ({ createdAt }) => createdAt,
  });

/** Past the media limit the added runs lose their pictures and videos, never the ones here. */
export const addCompareRuns = async (runs: readonly ICompareRun[]) => {
  const stored = await getCompareRuns();
  const hasMedia = ({ outputType, isMediaPruned }: ICompareRun) =>
    Boolean(outputType) && !isMediaPruned;
  let mediaRuns = stored.filter(hasMedia).length;
  let withoutMedia = 0;
  const outcome = await addMissingRecords(scopedKey(compareRunsKey), stored, runs, {
    limit: MAX_COMPARE_RUNS,
    timeOf: ({ timestamp }) => timestamp,
    prepare: (added) =>
      added.map((run) => {
        if (!hasMedia(run)) return run;
        mediaRuns += 1;
        if (mediaRuns <= MAX_COMPARE_MEDIA_RUNS) return run;
        withoutMedia += 1;
        return pruneRunMedia(run);
      }),
  });
  return { ...outcome, withoutMedia };
};

export const clearLocalData = async () => {
  const keys = (
    [
      settingsKey,
      assistantsKey,
      savedReportsKey,
      userSettingsKey,
      startedToastKey,
      demoThreadsDismissedKey,
      emptyChatsClearedKey,
      compareVotesKey,
      compareRunsKey,
      compareSuitesKey,
      unusedVideosKey,
      lastBackupKey,
    ] as const
  )
    .map((key) => scopedKey(key))
    .filter((key) => key !== null);
  const accountId = activeWorkspaceAccount;
  const movieRecordKeys = accountId
    ? (await lforage.keys()).filter((key) => isMovieKeyOf(key, accountId))
    : [];
  await removeChatRecords();
  await Promise.all([...keys, ...movieRecordKeys].map((key) => lforage.removeItem(key)));
  await removeSavedVideos(() => true);
};

/*
 * Movie Maker persistence. Callers run every read-modify-write through `enqueueMovieWrite`, so
 * writes never interleave and no sweep takes media for unused before the record naming it is in. Saves write blobs and documents before the universe list entry,
 * and deletes remove the list entry first: a crash can only leave unreachable records behind,
 * which `sweepMovieStorage` removes, never a visible record that points at missing data.
 */

interface MovieUniversesDocument {
  v: number;
  universes: MovieUniverse[];
}

interface MovieWorldDocument extends MovieWorld {
  v: number;
}

export interface MovieStoriesData {
  stories: MovieStory[];
  scenes: MovieScene[];
}

interface MovieTakesDocument {
  v: number;
  takes: MovieTake[];
}

const recordPrefix = <Name extends StoredKeyName>(key: Name): `${Name}:${string}` | null => {
  const scoped = scopedKey(key);
  return scoped ? `${scoped}:` : null;
};

/** False for what a missing id turns into as text. */
export const isRecordId = (id: unknown): id is string =>
  typeof id === 'string' && Boolean(id) && id !== 'undefined' && id !== 'null';

/** A record's storage key. A missing id is a bug, so it fails instead of writing "...:undefined". */
const recordKey = <Name extends StoredKeyName>(
  key: Name,
  id: string
): `${Name}:${string}` | null => {
  if (!isRecordId(id)) throw new Error(`Missing ${key} id.`);
  const prefix = recordPrefix(key);
  return prefix ? `${prefix}${id}` : null;
};

/** Matches only this account's keys, so "user_1" never matches "user_12". */
const isMovieKeyOf = (key: string, accountId: string): key is StoredKey =>
  movieKeys.some(
    (movieKey) => key === `${movieKey}:${accountId}` || key.startsWith(`${movieKey}:${accountId}:`)
  );

const recordIdsFor = (keys: readonly string[], key: StoredKeyName) => {
  const prefix = recordPrefix(key);
  return prefix
    ? keys
        .filter((stored) => stored.startsWith(prefix))
        .map((stored) => stored.slice(prefix.length))
    : [];
};

/** Saves and deletes take turns across tabs, so the space used is always counted right. */
const withSavedVideos = <T>(run: () => Promise<T>) =>
  withLock(`polychat-${scopedKey(savedVideoKey)}`, run);

export const getSavedVideo = async (jobId: string) => {
  const key = recordKey(savedVideoKey, jobId);
  return key ? lforage.getItem<Blob>(key) : null;
};

export const getSavedVideoBytes = async () => {
  let bytes = 0;
  for (const id of recordIdsFor(await lforage.keys(), savedVideoKey)) {
    bytes += (await getSavedVideo(id))?.size ?? 0;
  }
  return bytes;
};

/**
 * Keeps a finished video, up to `limit` bytes for all of them. It counts as saved only once it
 * reads back whole: until then, and whenever the copy is missing, the provider's own is used, so
 * never drop a message's `jobId` or `sourceUrl`. Nothing is removed to make room, since the
 * person paid for it.
 */
export const saveVideo = async (
  jobId: string,
  blob: Blob,
  limit = MAX_SAVED_VIDEO_BYTES
): Promise<'saved' | 'full' | 'failed'> => {
  const key = recordKey(savedVideoKey, jobId);
  if (!key || !blob.size) return 'failed';
  return withSavedVideos(async () => {
    try {
      if (await lforage.getItem(key)) return 'saved';
      if ((await getSavedVideoBytes()) + blob.size > limit) return 'full';
    } catch (error) {
      console.error('Failed to save a video', error);
      return 'failed';
    }
    return saveBlob(key, blob);
  });
};

/** Counts as saved only once it reads back whole. What was there before stays if it doesn't. */
const saveBlob = async (
  key: StoredKey,
  blob: Blob,
  isNew = true
): Promise<'saved' | 'full' | 'failed'> => {
  let result: 'full' | 'failed' = 'failed';
  try {
    await lforage.setItem(key, blob);
    const copy = await lforage.getItem<Blob>(key);
    const end = await copy?.slice(-1).arrayBuffer();
    if (copy?.size === blob.size && end?.byteLength === Math.min(1, blob.size)) return 'saved';
  } catch (error) {
    console.error('Failed to save a file', error);
    if (error instanceof DOMException && error.name === 'QuotaExceededError') result = 'full';
  }
  if (isNew) await lforage.removeItem(key).catch(() => undefined);
  return result;
};

const removeSavedVideos = async (isRemoved: (jobId: string) => boolean) => {
  if (!activeWorkspaceAccount) return;
  await withSavedVideos(async () => {
    for (const id of recordIdsFor(await lforage.keys(), savedVideoKey)) {
      const key = recordKey(savedVideoKey, id);
      if (key && isRemoved(id)) await lforage.removeItem(key);
    }
  });
};

const videoJobIds = (messages: readonly IMessage[]) =>
  messages.flatMap((message) =>
    message.type === 'video_url' && message.video_url.jobId ? [message.video_url.jobId] : []
  );

/** The videos some message shows: stored ones, and `inMemory`, such as an incognito chat's. */
const usedVideoJobIds = async (inMemory: readonly IMessage[]) =>
  new Set([
    ...videoJobIds(Object.values((await getMessages()) ?? {}).flat()),
    ...videoJobIds(inMemory),
  ]);

/** The saved videos that a stored message shows, by provider job. */
export const getShownSavedVideos = async () => {
  const saved = recordIdsFor(await lforage.keys(), savedVideoKey);
  if (!saved.length) return [];
  const used = await usedVideoJobIds([]);
  return saved.filter((jobId) => used.has(jobId));
};

/** Removes the videos of deleted messages, except those another chat, such as a fork, shows. */
export const removeVideosOf = async (
  deleted: readonly IMessage[],
  inMemory: readonly IMessage[] = []
) => {
  const jobIds = new Set(videoJobIds(deleted));
  if (!jobIds.size) return;
  const used = await usedVideoJobIds(inMemory);
  await removeSavedVideos((jobId) => jobIds.has(jobId) && !used.has(jobId));
};

const UNUSED_VIDEO_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * Removes the videos no message has shown for a day. Until then their message may not be stored
 * yet, or may still come back, from Undo or in another tab.
 */
export const sweepSavedVideos = async (inMemory: readonly IMessage[] = [], now = Date.now()) => {
  const key = scopedKey(unusedVideosKey);
  // Read first: most people have no saved videos, and every message is a lot to read.
  const saved = recordIdsFor(await lforage.keys(), savedVideoKey);
  if (!key || !saved.length) return;
  const used = await usedVideoJobIds(inMemory);
  const known = (await lforage.getItem<Record<string, number>>(key)) ?? {};
  const unused = Object.fromEntries(
    saved.filter((jobId) => !used.has(jobId)).map((jobId) => [jobId, known[jobId] ?? now])
  );
  const isExpired = (jobId: string) =>
    jobId in unused && now - unused[jobId] > UNUSED_VIDEO_KEPT_MS;
  await removeSavedVideos(isExpired);
  await lforage.setItem(
    key,
    Object.fromEntries(Object.entries(unused).filter(([jobId]) => !isExpired(jobId)))
  );
};

/** Null when this browser doesn't have it. Its content may still be damaged: see `readChatFile`. */
export const getChatFile = async (fileId: string) => {
  const key = recordKey(chatFileKey, fileId);
  return key ? lforage.getItem<Blob>(key) : null;
};

/** The id a file is kept under. */
export const hashFile = async (file: Blob) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
    (byte) => byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * The file, or null when this browser no longer has it whole. One whose data was lost on disk still
 * comes with its size: reading it then fails, or gives nothing, so its content is checked.
 */
export const readChatFile = async (fileId: string) => {
  try {
    const blob = await getChatFile(fileId);
    return blob && (await hashFile(blob)) === fileId ? blob : null;
  } catch (error) {
    console.error('Failed to read a file', error);
    return null;
  }
};

export const getChatFileIds = async () => recordIdsFor(await lforage.keys(), chatFileKey);

/** Call it only within `updateMessages`, before the messages that name the file are written. */
export const saveChatFile = async (fileId: string, blob: Blob) => {
  const key = recordKey(chatFileKey, fileId);
  if (!key) return 'failed';
  if (await readChatFile(fileId)) return 'saved';
  // A damaged one is replaced, and never removed: other chats may use it, and be able to read it.
  return saveBlob(key, blob, !(await getChatFileIds()).includes(fileId));
};

/** Whether this browser keeps Blobs at all: some refuse them, such as Safari in a private window. */
export const canKeepBlobs = async () => {
  const key = recordKey(chatFileKey, 'probe');
  if (!key || (await saveBlob(key, new Blob(['a']))) !== 'saved') return false;
  await lforage.removeItem(key);
  return true;
};

const removeChatFiles = async (fileIds: readonly string[]) => {
  for (const fileId of fileIds) {
    const key = recordKey(chatFileKey, fileId);
    if (key) await lforage.removeItem(key);
  }
};

/** The ids of all files named anywhere in `value`, whatever holds them. */
export const collectFileIds = (value: unknown, found = new Set<string>()) => {
  if (typeof value !== 'object' || value === null) return found;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'fileId' && typeof item === 'string') found.add(item);
    else collectFileIds(item, found);
  }
  return found;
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
  if (!accountId || (among && !among.size) || !(await getChatFileIds()).length) return;
  await updateMessages(async (stored) => {
    if (await isOpenInOtherTab(accountId)) return stored;
    const fileIds = await getChatFileIds();
    const used = collectFileIds([stored, getInMemory()]);
    await removeChatFiles(
      fileIds.filter((fileId) => !used.has(fileId) && (!among || among.has(fileId)))
    );
    return stored;
  });
};

/** True, too, when it can't be told. A tab opened later reads the messages as stored now. */
const isOpenInOtherTab = async (accountId: string) => {
  if (chatFilesHold?.accountId !== accountId || !(await chatFilesHold.isHeld)) return true;
  const { held = [] } = await navigator.locks.query();
  return held.filter(({ name }) => name === chatFilesLock(accountId)).length > 1;
};

const arrayOrEmpty = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const getMovieUniverses = async (): Promise<MovieUniverse[]> => {
  const key = scopedKey(movieUniversesKey);
  if (!key) return [];
  const stored = await lforage.getItem<MovieUniversesDocument>(key);
  // Records saved before a field existed get its default.
  return arrayOrEmpty<MovieUniverse>(stored?.universes).map((universe) =>
    createMovieUniverse({ ...universe, now: universe.createdAt })
  );
};

/** One step across tabs, like `updateThreads`. */
const updateMovieUniverses = async (change: (universes: MovieUniverse[]) => MovieUniverse[]) => {
  const key = scopedKey(movieUniversesKey);
  if (!key) throw new Error('No workspace is active.');
  await withLock(`polychat-movie-list:${key}`, async () => {
    const universes = change(await getMovieUniverses());
    await lforage.setItem<MovieUniversesDocument>(key, { v: MOVIE_SCHEMA_VERSION, universes });
  });
};

/** Inserts or replaces a universe in the list. Write its documents first. */
export const saveMovieUniverse = (universe: MovieUniverse) =>
  updateMovieUniverses((universes) =>
    universes.some(({ id }) => id === universe.id)
      ? universes.map((entry) => (entry.id === universe.id ? universe : entry))
      : [...universes, universe]
  );

export const getMovieWorld = async (universeId: string): Promise<MovieWorld> => {
  const key = recordKey(movieWorldKey, universeId);
  const stored = key ? await lforage.getItem<MovieWorldDocument>(key) : null;
  if (!stored) return emptyMovieWorld();
  return {
    characters: arrayOrEmpty(stored.characters),
    locations: arrayOrEmpty(stored.locations),
    assets: arrayOrEmpty(stored.assets),
    canon: arrayOrEmpty(stored.canon),
    arcs: arrayOrEmpty(stored.arcs),
  };
};

export const saveMovieWorld = async (universeId: string, world: MovieWorld) => {
  const key = recordKey(movieWorldKey, universeId);
  if (!key) throw new Error('No workspace is active.');
  await lforage.setItem<MovieWorldDocument>(key, { v: MOVIE_SCHEMA_VERSION, ...world });
};

export const getMovieStories = async (universeId: string): Promise<MovieStoriesData> => {
  const key = recordKey(movieStoriesKey, universeId);
  const stored = key ? await lforage.getItem<MovieStoriesData & { v: number }>(key) : null;
  return { stories: arrayOrEmpty(stored?.stories), scenes: arrayOrEmpty(stored?.scenes) };
};

export const saveMovieStories = async (
  universeId: string,
  { stories, scenes }: MovieStoriesData
) => {
  const key = recordKey(movieStoriesKey, universeId);
  if (!key) throw new Error('No workspace is active.');
  await lforage.setItem(key, { v: MOVIE_SCHEMA_VERSION, stories, scenes });
};

export const getMovieTakes = async (storyId: string): Promise<MovieTake[]> => {
  const key = recordKey(movieTakesKey, storyId);
  const stored = key ? await lforage.getItem<MovieTakesDocument>(key) : null;
  return arrayOrEmpty(stored?.takes);
};

export const saveMovieTakes = async (storyId: string, takes: MovieTake[]) => {
  const key = recordKey(movieTakesKey, storyId);
  if (!key) throw new Error('No workspace is active.');
  await lforage.setItem<MovieTakesDocument>(key, { v: MOVIE_SCHEMA_VERSION, takes });
};

export const getMovieBlob = async (blobKey: string) => {
  const key = recordKey(movieBlobKey, blobKey);
  return key ? await lforage.getItem<Blob>(key) : null;
};

export const getMovieBlobKeys = async () =>
  new Set(recordIdsFor(await lforage.keys(), movieBlobKey));

/** Blobs are immutable: a key is written once and never overwritten. */
export const saveMovieBlob = async (blobKey: string, blob: Blob) => {
  const key = recordKey(movieBlobKey, blobKey);
  if (!key) throw new Error('No workspace is active.');
  await lforage.setItem(key, blob);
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
  const keys = await lforage.keys();
  const universeIds = new Set((await getMovieUniverses()).map(({ id }) => id));
  const removals: Array<StoredKey | null> = [];

  for (const id of recordIdsFor(keys, movieWorldKey))
    if (!universeIds.has(id)) removals.push(recordKey(movieWorldKey, id));
  for (const id of recordIdsFor(keys, movieStoriesKey))
    if (!universeIds.has(id)) removals.push(recordKey(movieStoriesKey, id));

  const liveUniverseIds = [...universeIds];
  const [worlds, storyData] = await Promise.all([
    Promise.all(liveUniverseIds.map(getMovieWorld)),
    Promise.all(liveUniverseIds.map(getMovieStories)),
  ]);
  const storyIds = new Set(storyData.flatMap(({ stories }) => stories.map(({ id }) => id)));
  for (const id of recordIdsFor(keys, movieTakesKey))
    if (!storyIds.has(id)) removals.push(recordKey(movieTakesKey, id));

  const takes = (await Promise.all([...storyIds].map(getMovieTakes))).flat();
  const usedBlobs = collectMovieBlobKeys(worlds, takes);
  for (const blobKey of recordIdsFor(keys, movieBlobKey))
    if (!usedBlobs.has(blobKey)) removals.push(recordKey(movieBlobKey, blobKey));

  await Promise.all(removals.filter((key) => key !== null).map((key) => lforage.removeItem(key)));
};
