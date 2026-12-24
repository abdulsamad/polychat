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
export const messagesKey = 'messages';
export const startedToastKey = 'has-seen-started-toast';
export const demoThreadsDismissedKey = 'demo-threads-dismissed';
/** Set once the empty chats saved before chats waited for a first message have been removed. */
export const emptyChatsClearedKey = 'empty-chats-cleared';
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
const anonymousWorkspaceKey = 'anonymous-workspace-account';

export const lforage = localforage.createInstance({
  name: 'polychat',
  description: 'A chat application',
  version: 1.0,
});

let activeWorkspaceAccount: string | null = null;

export const getAnonymousWorkspaceAccount = () => {
  if (typeof window === 'undefined') return 'anonymous-server';

  const stored = window.localStorage.getItem(anonymousWorkspaceKey);
  if (stored) return stored;

  const accountId = `anonymous-${crypto.randomUUID()}`;
  window.localStorage.setItem(anonymousWorkspaceKey, accountId);
  return accountId;
};

const scopedKey = (key: string) =>
  activeWorkspaceAccount ? `${key}:${activeWorkspaceAccount}` : null;

export const setActiveWorkspaceAccount = (accountId: string | null) => {
  activeWorkspaceAccount = accountId;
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
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request(`polychat-assistants:${key}`, run)
    : run();
};

export const getThreads = async (): Promise<IThreads | null> => {
  const key = scopedKey(threadsKey);
  if (!key) return null;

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

export const setThreads = async (threads: IThreads) => {
  const key = scopedKey(threadsKey);
  if (key) await lforage.setItem(key, threads);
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
 * this one (a Web Lock), and `change` is given what is stored now, not what was read earlier.
 */
export const updateMessages = async (
  change: (messages: Record<string, IMessage[]>) => Record<string, IMessage[]>
) => {
  const key = scopedKey(messagesKey);
  if (!key) return;
  const run = async () => {
    const stored = ((await lforage.getItem(key)) as Record<string, IMessage[]> | null) || {};
    await lforage.setItem(key, change(stored));
  };
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(`polychat-messages:${key}`, run);
  } else {
    await run();
  }
};

export const markStartedToastAsSeen = async (accountId: string | null = activeWorkspaceAccount) => {
  const key = accountId ? `${startedToastKey}:${accountId}` : null;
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
  const threads = await getThreads();
  const demoIds = new Set<string>(
    (threads || []).filter((thread) => thread.metadata.isDemo).map(({ id }) => id)
  );
  if (!demoIds.size) return false;

  await Promise.all([
    setThreads((threads || []).filter(({ id }) => !demoIds.has(id))),
    updateMessages((stored) =>
      Object.fromEntries(Object.entries(stored).filter(([id]) => !demoIds.has(id)))
    ),
  ]);
  await dismissDemoThreads();
  return true;
};

export const deleteAllChats = async () => {
  const threadsStorageKey = scopedKey(threadsKey);
  const messagesStorageKey = scopedKey(messagesKey);
  await Promise.all(
    [threadsStorageKey, messagesStorageKey]
      .filter((key): key is string => Boolean(key))
      .map((key) => lforage.removeItem(key))
  );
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

export const clearLocalData = async () => {
  const keys = [
    settingsKey,
    assistantsKey,
    threadsKey,
    userSettingsKey,
    messagesKey,
    startedToastKey,
    demoThreadsDismissedKey,
    emptyChatsClearedKey,
    compareVotesKey,
    compareRunsKey,
    compareSuitesKey,
    unusedVideosKey,
  ]
    .map(scopedKey)
    .filter((key): key is string => Boolean(key));
  const accountId = activeWorkspaceAccount;
  const movieRecordKeys = accountId
    ? (await lforage.keys()).filter((key) => isMovieKeyOf(key, accountId))
    : [];
  await Promise.all([...keys, ...movieRecordKeys].map((key) => lforage.removeItem(key)));
  await removeSavedVideos(() => true);
};

/*
 * Movie Maker persistence. Callers run every read-modify-write through `enqueuePersistence`,
 * so writes never interleave. Saves write blobs and documents before the universe list entry,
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

const recordPrefix = (key: string) => {
  const scoped = scopedKey(key);
  return scoped ? `${scoped}:` : null;
};

/** A record's storage key. A missing id is a bug, so it fails instead of writing "...:undefined". */
const recordKey = (key: string, id: string) => {
  if (typeof id !== 'string' || !id || id === 'undefined' || id === 'null')
    throw new Error(`Missing ${key} id.`);
  const prefix = recordPrefix(key);
  return prefix ? `${prefix}${id}` : null;
};

/** Matches only this account's keys, so "user_1" never matches "user_12". */
const isMovieKeyOf = (key: string, accountId: string) =>
  movieKeys.some(
    (movieKey) => key === `${movieKey}:${accountId}` || key.startsWith(`${movieKey}:${accountId}:`)
  );

const recordIdsFor = (keys: readonly string[], key: string) => {
  const prefix = recordPrefix(key);
  return prefix
    ? keys
        .filter((stored) => stored.startsWith(prefix))
        .map((stored) => stored.slice(prefix.length))
    : [];
};

/** Saves and deletes take turns across tabs, so the space used is always counted right. */
const withSavedVideos = async <T>(run: () => Promise<T>) =>
  typeof navigator !== 'undefined' && navigator.locks
    ? ((await navigator.locks.request(`polychat-${scopedKey(savedVideoKey)}`, run)) as T)
    : run();

export const getSavedVideo = async (jobId: string) => {
  const key = recordKey(savedVideoKey, jobId);
  return key ? lforage.getItem<Blob>(key) : null;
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
  if (!key) return 'failed';
  return withSavedVideos(async () => {
    try {
      if (await lforage.getItem(key)) return 'saved';
      let used = 0;
      for (const id of recordIdsFor(await lforage.keys(), savedVideoKey)) {
        used += (await getSavedVideo(id))?.size ?? 0;
      }
      if (used + blob.size > limit) return 'full';
      await lforage.setItem(key, blob);
      const copy = await lforage.getItem<Blob>(key);
      if (copy?.size === blob.size && (await copy.slice(-1).arrayBuffer()).byteLength === 1) {
        return 'saved';
      }
    } catch (error) {
      console.error('Failed to save a video', error);
      if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'full';
    }
    await lforage.removeItem(key).catch(() => undefined);
    return 'failed';
  });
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

const setMovieUniverses = async (universes: MovieUniverse[]) => {
  const key = scopedKey(movieUniversesKey);
  if (!key) throw new Error('No workspace is active.');
  await lforage.setItem<MovieUniversesDocument>(key, { v: MOVIE_SCHEMA_VERSION, universes });
};

/** Inserts or replaces a universe in the list. Write its documents first. */
export const saveMovieUniverse = async (universe: MovieUniverse) => {
  const universes = await getMovieUniverses();
  const index = universes.findIndex(({ id }) => id === universe.id);
  await setMovieUniverses(
    index === -1
      ? [...universes, universe]
      : universes.map((entry, position) => (position === index ? universe : entry))
  );
};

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

/** Hides the universe at once, then removes its records and any media nothing else uses. */
export const deleteMovieUniverse = async (universeId: string) => {
  await setMovieUniverses((await getMovieUniverses()).filter(({ id }) => id !== universeId));
  await sweepMovieStorage();
};

/**
 * Removes this account's Movie Maker records that no listed universe reaches, and blobs that no
 * remaining record uses. Run it inside the persistence queue so no save is half written.
 */
export const sweepMovieStorage = async () => {
  if (!activeWorkspaceAccount) return;
  const keys = await lforage.keys();
  const universeIds = new Set((await getMovieUniverses()).map(({ id }) => id));
  const removals: Array<string | null> = [];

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

  await Promise.all(
    removals.filter((key): key is string => Boolean(key)).map((key) => lforage.removeItem(key))
  );
};
