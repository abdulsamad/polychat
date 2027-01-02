import { atom } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { atomEffect } from 'jotai-effect';
import { atomFamily } from 'jotai-family';
import { getTime, format } from 'date-fns';

import type {
  profilesType,
  supportedLanguagesType,
  enabledModelsType,
  ImageSizeType,
  modelProviderType,
  ImageAttachment,
  ReasoningLevel,
  ChatCitation,
  WebProblem,
  ChatSource,
  FoundImage,
  WebActivity,
  PythonProgress,
  PythonRun,
  ProjectActivity,
  ReplyProjectSearch,
} from 'utils';

import { defaultModel, getDefaultModelConfig } from 'utils';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import {
  getActiveWorkspaceAccount,
  getAnonymousWorkspaceAccount,
  getThreads,
  getMessages,
  saveMessages,
  updateThreads,
  getConfig,
  setConfig,
  THREAD_VERSION,
  updateAssistants,
  collectFileIds,
  removeUnusedFiles,
  sweepSavedVideos,
  hasChatFile,
} from '@/utils/storage';
import {
  findAssistant,
  saveAssistantDraft,
  restoreAssistant,
  LEGACY_ASSISTANT_ID,
  type Assistant,
  type UnsavedAssistant,
  type AssistantRef,
} from '@/utils/assistants';
import { getVideoShape } from '@/utils/video-settings';
import {
  findDocumentMessage,
  isDocumentLong,
  type ContextMessageLimit,
} from '@/utils/chat-context';
import { forgetNewChat, rememberNewChat } from '@/utils/new-chat-session';
import { noteOpenChat, wasRemovedHere } from '@/utils/tab-chats';
import { canModelReadFiles, wereItsPagesRefused } from '@/utils/message-actions';
import { getPromptName } from '@/utils/prompt-name';
import {
  isPreviousReplyCurrent,
  isSameSettings,
  restoreReplySettings,
  swapPreviousReply,
  type PreviousReply,
  type ReplacedAnswer,
} from '@/utils/previous-reply';
import type { ReplyCost } from '@/utils/reply-cost';
import type { SavedReplyRequest } from '@/utils/reply-requests';
import { endPythonRuns } from '@/utils/reply-parts';
import {
  readAssistantDrafts,
  saveAssistantDrafts,
  type AssistantDrafts,
} from '@/utils/assistant-drafts-session';
import { saveQueuedPrompts } from '@/utils/queued-prompts-session';
import {
  describeLostFiles,
  readComposerDraft,
  saveComposerDraft,
} from '@/utils/composer-draft-session';
import { isEmptyDraft } from '@/utils/editor-html';
import { isDemoFile } from '@/utils/demo-files';
import { forgetFailedSaves, getFailedSaves, noteFailedSave, noteSaved } from '@/utils/save-status';
import {
  hasChatLock,
  holdChatLock,
  releaseChatLock,
  waitForChatLock,
} from '@/utils/chat-tab-locks';
import { discardThreadStream } from '@/utils/chat-stream-registry';
import { fileStore, isPointer, storeAttachment, storeFiles } from '@/utils/stored-files';
import { getRetryRun } from '@/utils/retry-run';
import { AUTOMATIC } from '@/utils/text-to-speech/voices';
import type { PictureQuestion } from '@/utils/chat-pictures';
import type { MoreRunsQuestion } from '@/utils/python/more-runs';
import type { ChatChange } from '@/utils/db';
import type { ReplyTiming } from '@/utils/reply-clock';
import { onStorageOutdated } from '@/utils/db';
import type { VaultError } from '@/utils/byok-vault';

// Editor

export const editorAtom = atom('');
/** About how long the composer's prompt is, counted as `countPromptChars` does. */
export const promptCharsAtom = atom(0);
/** Files attached in the composer, so a cancelled prompt can give its own back. */
export const composerAttachmentsAtom = atom<ImageAttachment[]>([]);

/** What the composer knows of the model that gets the next message. Unset where there is no composer. */
export interface ChatReader {
  model: ModelOption;
  isFree: boolean;
  runsPython: boolean;
}
export const chatReaderAtom = atom<ChatReader | undefined>(undefined);
/** Those of a message that left the composer and waits to be sent: it may come back. */
export const waitingFilesAtom = atom<ImageAttachment[]>([]);
export type ReadingFile = Pick<ImageAttachment, 'id' | 'name' | 'mediaType' | 'size'>;
/** Those still being read for it. Taking one out leaves it out. */
export const readingFilesAtom = atom<ReadingFile[]>([]);
/** Pointers to the composer's files that were stored ahead of a message, by attachment id. */
const keptDraftFilesAtom = atom<Record<string, ImageAttachment>>({});

// Chats

export const speechPlaybackAtom = atom(false);
/** What the composer's voice input is doing. */
export const voiceInputAtom = atom<'idle' | 'listening' | 'transcribing'>('idle');
/** What it has heard so far. Its last words may still change. */
export const dictatedTextAtom = atom('');
export interface VoiceConversation {
  threadId: ThreadId;
  /** Paused while the composer holds text, which speech would otherwise send unfinished. */
  phase: 'listening' | 'paused' | 'thinking' | 'speaking';
  /** What was heard of the prompt being said. */
  heard: string;
}
/** The spoken conversation that is on, in the open chat. In memory only. */
export const voiceConversationAtom = atom<VoiceConversation | null>(null);
export const threadSettingsOpenAtom = atom(false);
/** Whether Compare, while it is open, has a model of Ollama picked. Null on other pages. */
export const compareHasOllamaAtom = atom<boolean | null>(null);
/** Whether Compare is still writing answers. They are saved only once all of them are done. */
export const isComparingAtom = atom(false);
export const NO_CHAT_SEARCH = { isOpen: false, query: '', scrollTop: 0 };
/** Kept here, as the phone's sidebar leaves the page each time it closes. */
export const chatSearchAtom = atom(NO_CHAT_SEARCH);
export const userSettingsScrollTargets = [
  'appearance',
  'install',
  'assistants',
  'byok',
  'tools',
  'language',
  'voice-input',
  'read-aloud',
  'memories',
  'defaults',
  'chats',
  'backup',
  'danger',
] as const;
export type UserSettingsScrollTarget = (typeof userSettingsScrollTargets)[number];
export const userSettingsScrollTargetAtom = atom<UserSettingsScrollTarget | null>(null);
// The provider whose key to add next, picked in Settings when it opens at the keys. 'any' readies
// the key field for whichever provider the person picks.
export const byokProviderRequestAtom = atom<modelProviderType | 'any' | null>(null);
// The open unlock dialog. `error` says why the passkey prompt that ran first did not unlock.
export interface VaultUnlockRequest {
  id: string;
  accountId: string;
  /** What needs the keys, when that is not the chat's own model. */
  reason?: string;
  error?: VaultError;
  resolve: (unlocked: boolean) => void;
}
export const vaultUnlockRequestAtom = atom<VaultUnlockRequest | null>(null);
export const workspaceReadyAtom = atom(false);
/** Why the account couldn't be opened, on the pages beside the chats. */
export const workspaceErrorAtom = atom<string | null>(null);

export interface IMessageCommons {
  id: ReturnType<typeof crypto.randomUUID>;
  role: 'assistant' | 'user';
  content: string; // URL or Text
  imageAttachments?: ImageAttachment[];
  fileAttachments?: ImageAttachment[];
  /** Pictures the reply is still generating. Only set while it streams. */
  pendingImages?: number;
  /** Those of them that change pictures of the chat, by the ids of what they change. */
  editedPictures?: string[][];
  pythonRuns?: PythonRun[];
  /** What Python is doing right now. Only set while the reply streams. */
  pythonProgress?: PythonProgress;
  /** Web pages the reply drew on, from a web search or a link the model read. */
  sources?: ChatSource[];
  /** Pictures an image search found, shown from their own sites. */
  foundImages?: FoundImage[];
  /** What the reply searched the web for, in the order it searched. */
  searchQueries?: string[];
  /** Where the reply cites its sources, as positions in `content`. */
  citations?: ChatCitation[];
  /** What the reply is doing on the web right now. Only set while it streams. */
  /** `results`: it has searched or read, and what comes next hasn't begun. */
  webActivity?: { activity: WebActivity | 'results'; detail?: string };
  /** What the reply looked up in its chat's project. */
  projectSearch?: ReplyProjectSearch;
  /** Only set while the reply streams. */
  projectActivity?: ProjectActivity;
  /** Linked pages the provider could not open, so the reply is not based on them. */
  unreadLinks?: string[];
  /** The service that searched, when it was not the model's own provider. */
  searchService?: 'firecrawl';
  /** Picture searches Firecrawl ran in a reply that didn't search the web with it. */
  firecrawlQueries?: string[];
  /** Why the reply may lack web results: its search service failed. */
  webProblem?: WebProblem;
  /** The pictures inside an attached document couldn't be sent, so the reply uses only its text. */
  arePicturesLeftOut?: true;
  /** The provider refused them, so later prompts to this model go without them. */
  wereRefused?: true;
  /** On a prompt: its files don't go along with later questions, as the person asked. */
  isLeftOut?: true;
  metadata: {
    profile: null | profilesType; // null is for self
    /** The saved assistant that replied, as it was named then. */
    assistantName?: string;
    /** Its chat's project had instructions, which its thinking may quote. */
    hadProjectInstructions?: true;
    /** The same for its files. */
    hadProjectFiles?: true;
    /** The same for what it found in the project's files and other chats. */
    hadProjectSearch?: true;
    /** The same for the person's memories. */
    hadMemories?: true;
    timestamp: number;
    model: enabledModelsType;
    usage?: IMessageUsage;
    /** What the model read before it used a tool. `usage` adds up every step. */
    firstInputTokens?: number;
    /** A picture in the reply came back without usage, so `usage` leaves it out. */
    imageUsageUnreported?: boolean;
    /** Missing when the price isn't known, and on replies from before it was saved. */
    cost?: ReplyCost;
    /** Every request the reply made with the person's own key, in order. Free models have none. */
    requests?: SavedReplyRequest[];
    /** Firecrawl credits the reply's searches and page reads used, as Firecrawl reports them. */
    firecrawlCredits?: number;
    finishReason?: string;
    cancelled?: boolean;
    responseId?: string;
    responseModelId?: string;
    responseTimestamp?: string;
    requestId?: string;
    /**
     * `interrupted`: cut off while it streamed. `unsent`: still waiting in the queue when the page
     * that queued it closed, so it never went out.
     */
    requestState?: 'queued' | 'streaming' | 'failed' | 'interrupted' | 'unsent';
    /**
     * On a prompt for a video, until the provider answers whether it took it. Sent again with the
     * same key, it returns that video instead of making and billing another.
     */
    videoKey?: string;
    emptyResponse?: boolean;
    reasoningComplete?: boolean;
    /**
     * When the reply's answer started, how long it took in all and what that went to. Speed and
     * time stats come from these; replies saved before they were recorded have none. Pictures
     * and videos have only the total, and a video none if it ended unseen.
     */
    timing?: ReplyTiming;
  };
  reasoning?: string;
}

export interface IMessageUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

export interface ITextMessage {
  type: 'text';
}

export interface IImageMessage {
  type: 'image_url';
  image_url: {
    url: string;
    alt: string;
    size: string;
    /** Set, with an empty `url`, for a picture kept apart, as in an `ImageAttachment`. */
    fileId?: string;
    mediaType?: string;
    bytes?: number;
    width?: number;
    height?: number;
  };
}

export interface IVideoMessage {
  type: 'video_url';
  video_url: {
    url: string;
    mediaType: string;
    size: number;
    sourceUrl?: string;
    thumbnail?: string;
    /** The clip's size, or just its shape (16 by 9) until it is made. */
    width?: number;
    height?: number;
    status?: 'generating' | 'ready' | 'expired' | 'failed';
    expiresAt?: number;
    jobId?: string;
    jobStatus?: 'pending' | 'in_progress' | 'completed';
    startedAt?: number;
    error?: string;
    terminal?: boolean;
    cost?: number;
  };
}

export type IMessage = IMessageCommons & (ITextMessage | IImageMessage | IVideoMessage);

export type ThreadId = string;

/** All loaded thread messages. Streams always update this map by thread id. */
export const threadMessagesAtom = atom<Record<ThreadId, IMessage[]>>({});

/** The selected thread's message view, retained for existing consumers. */
export const messagesAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? get(threadMessagesAtom)[thread.id] || [] : [];
});

const noFiles: ImageAttachment[] = [];

/**
 * The files of the open chat's latest answered or failed message that has any, apart from pictures
 * and videos. Messages change on every streamed token, and these don't.
 */
export const earlierFilesAtom = selectAtom(
  messagesAtom,
  (messages) => {
    const lastReply = messages.findLastIndex(({ role }) => role === 'assistant');
    for (let at = messages.length - 1; at >= 0; at -= 1) {
      if (at > lastReply && messages[at].metadata.requestState !== 'failed') continue;
      const files = messages[at].imageAttachments?.filter(
        ({ mediaType }) => !/^(?:image|video)\//.test(mediaType)
      );
      if (files?.length) return files;
    }
    return noFiles;
  },
  (a, b) => a.length === b.length && a.every(({ id }, at) => id === b[at].id)
);

/** Without a reply that waits or still streams, so what adds them up isn't run on every token. */
export const settledMessagesAtom = selectAtom(
  messagesAtom,
  (messages) =>
    messages.filter(
      ({ role, metadata: { requestState } }) =>
        requestState !== 'streaming' && (role === 'user' || requestState !== 'queued')
    ),
  (a, b) => a.length === b.length && a.every((message, at) => message === b[at])
);

/** The open chat's message whose document goes along with the next prompt, waiting ones included. */
export const documentMessageAtom = selectAtom(messagesAtom, findDocumentMessage<IMessage>);

export const isDocumentLongAtom = atom((get) =>
  isDocumentLong(get(messagesAtom), get(documentMessageAtom))
);

export const isDocumentRefusedAtom = atom((get) =>
  wereItsPagesRefused(get(messagesAtom), get(documentMessageAtom), get(threadAtom)?.settings.model)
);

/** Leaves the files of a message out of later questions, or sends them along again. */
export const setLeftOutAtom = atom(
  null,
  (get, set, { id, isLeftOut }: { id: IMessage['id']; isLeftOut: boolean }) => {
    const thread = get(threadAtom);
    if (!thread || get(threadBusyElsewhereAtom)) return;
    set(threadMessagesAtom, {
      ...get(threadMessagesAtom),
      [thread.id]: get(messagesAtom).map((message) =>
        message.id === id ? { ...message, isLeftOut: isLeftOut || undefined } : message
      ),
    });
  }
);

export const hasMessagesAtom = atom((get) => get(messagesAtom).length > 0);

/** Message ids selected for bulk actions in the active thread. */
export const selectedMessageIdsAtom = atom<string[]>([]);

/** Cached lookup set used by message-level selection atoms. */
const selectedMessageIdsSetAtom = atom((get) => new Set(get(selectedMessageIdsAtom)));

/** Selection mode changes only when the first or last message is selected. */
export const selectionModeAtom = atom((get) => get(selectedMessageIdsAtom).length > 0);

/** Each message subscribes only to whether its own id is selected. */
export const selectedMessageAtom = atomFamily((id: string) =>
  atom((get) => get(selectedMessageIdsSetAtom).has(id))
);

export const toggleSelectedMessageAtom = atom(null, (get, set, id: string) => {
  const selected = get(selectedMessageIdsAtom);
  set(
    selectedMessageIdsAtom,
    selected.includes(id) ? selected.filter((selectedId) => selectedId !== id) : [...selected, id]
  );
});

export const selectMessageAtom = atom(null, (get, set, id: string) => {
  const selected = get(selectedMessageIdsAtom);
  if (!selected.includes(id)) set(selectedMessageIdsAtom, [...selected, id]);
});

export const clearSelectedMessagesAtom = atom(null, (_get, set) => {
  set(selectedMessageIdsAtom, []);
});

/**
 * The message whose text can be selected on a touch screen, chosen with "Select text" in the
 * selection bar. Elsewhere a long press selects the message, so text is selectable only here.
 */
export const textSelectionMessageIdAtom = atom<string | null>(null);

export const isTextSelectionMessageAtom = atomFamily((id: string) =>
  atom((get) => get(textSelectionMessageIdAtom) === id)
);

/** The message "Edit" in the selection bar asks to open for editing, until it has. */
export const editRequestMessageIdAtom = atom<string | null>(null);

export const isEditRequestedAtom = atomFamily((id: string) =>
  atom((get) => get(editRequestMessageIdAtom) === id)
);

/** The reply "Regenerate with" in the selection bar asks to pick a model for, until it opens. */
export const regenerateWithMessageIdAtom = atom<string | null>(null);

export const isRegenerateWithRequestedAtom = atomFamily((id: string) =>
  atom((get) => get(regenerateWithMessageIdAtom) === id)
);

/**
 * Each chat's other version of its last answer, so regenerating never loses one. In memory only:
 * it goes with the next prompt, edit, delete or reload.
 */
export const previousRepliesAtom = atom<Partial<Record<ThreadId, PreviousReply>>>({});

export const forgetPreviousReplyAtom = atom(null, (get, set, threadId: ThreadId) => {
  const { [threadId]: forgotten, ...rest } = get(previousRepliesAtom);
  if (forgotten) set(previousRepliesAtom, rest);
});

/** The open chat's other version of its last answer, while nothing is being sent there. */
export const threadPreviousReplyAtom = atom((get) => {
  const thread = get(threadAtom);
  if (!thread || get(threadLoadingAtom) || get(threadQueuedJobAtom)) return undefined;
  if (get(threadBusyElsewhereAtom)) return undefined;
  const previous = get(previousRepliesAtom)[thread.id];
  return isPreviousReplyCurrent(previous, get(messagesAtom)) ? previous : undefined;
});

/** Swaps the open chat's last answer with its other version. Says whether it did. */
export const showPreviousReplyAtom = atom(null, (get, set) => {
  const thread = get(threadAtom);
  const kept = get(threadPreviousReplyAtom);
  if (!thread || !kept) return false;
  const own = withOwnModel(thread).settings;
  const { messages, settings, previous } = swapPreviousReply(kept, get(messagesAtom), own);
  set(threadMessagesAtom, { ...get(threadMessagesAtom), [thread.id]: messages });
  set(previousRepliesAtom, { ...get(previousRepliesAtom), [thread.id]: previous });
  if (settings !== own) set(threadAtom, { ...thread, settings });
  // An error, or a selection, belonged to the version put away.
  set(clearThreadChatErrorAtom, thread.id);
  set(selectedMessageIdsAtom, []);
  return true;
});

/** Replace messages when the active route/thread changes. */
export const replaceMessagesAtom = atom(null, (get, set, messages: IMessage[]) => {
  const thread = get(threadAtom);
  if (!thread) return;
  set(threadMessagesAtom, { ...get(threadMessagesAtom), [thread.id]: messages });
});

/**
 * A chat as this tab last loaded or saved it. A save writes only the messages that differ from
 * `stored` (changed here) and removes only those it had and the chat no longer has, so what another
 * tab changed, or added after this one loaded, is left as stored.
 */
interface SyncedChat {
  /** As it is in memory: the same list means that nothing changed. */
  list: IMessage[];
  /** Its messages that are stored just so. The rest changed as they were loaded. */
  stored: readonly IMessage[];
}

/**
 * Hydrate storage without replacing newer in-memory stream updates. `asStored` has the messages as
 * they were read, where some were changed since.
 */
export const hydrateThreadMessagesAtom = atom(
  null,
  (
    get,
    set,
    loadedMessages: Record<ThreadId, IMessage[]>,
    asStored: Record<ThreadId, IMessage[]> = loadedMessages
  ) => {
    const current = get(threadMessagesAtom);
    const next = { ...loadedMessages, ...current };
    const { synced } = workspace;
    Object.entries(loadedMessages).forEach(([threadId, list]) => {
      chatLoad.waiting.delete(threadId);
      if (threadId in current) return;
      synced.set(threadId, { list, stored: asStored[threadId] ?? [] });
      noteLoaded(threadId);
    });
    set(threadMessagesAtom, next);
  }
);

// The open chat is loaded first and the others after it, so a chat without messages in memory may
// only not be loaded yet.

const newChatLoad = () => ({
  waiting: new Set<ThreadId>(),
  /** False when some couldn't be read. */
  done: Promise.resolve(true),
});
let chatLoad = newChatLoad();
const CHATS_PER_LOAD = 25;

/** Lets the page draw and take input first. A timer would wait a second each time in a hidden tab. */
const nextTask = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** Whether older chats are still being loaded. */
export const areChatsLoadingAtom = atom(false);

/** Resolves once every chat is in memory, with false when some couldn't be read. */
export const whenAllLoaded = () => chatLoad.done;

const loadChatsAtom = atom(null, async (_get, set, threadIds: readonly ThreadId[]) => {
  const load = chatLoad;
  const wanted = threadIds.filter((id) => load.waiting.has(id));
  if (!wanted.length) return;
  const read = await getMessages(wanted);
  if (load !== chatLoad) return;
  // One removed or loaded meanwhile is not to come back as it was read.
  const stored = Object.fromEntries(Object.entries(read).filter(([id]) => load.waiting.has(id)));
  wanted.forEach((id) => load.waiting.delete(id));
  if (Object.keys(stored).length) {
    set(hydrateThreadMessagesAtom, interruptPendingRequests(stored), stored);
  }
});

/**
 * The messages of a chat, read first when memory lacks them: it may be on its way, or another tab may
 * have made it. Rejects when it can't be read.
 */
export const loadChatAtom = atom(null, async (get, set, threadId: ThreadId) => {
  const isIncognito = [
    get(threadAtom),
    ...get(incognitoThreadsAtom),
    ...get(leftEmptyChatsAtom),
  ].some((chat) => chat?.id === threadId && chat.metadata.incognito);
  if (!isIncognito && !(threadId in get(threadMessagesAtom))) chatLoad.waiting.add(threadId);
  await set(loadChatsAtom, [threadId]);
  return get(threadMessagesAtom)[threadId] ?? [];
});

/** Loads the chats that memory lacks, some at a time, so the page never waits for them. */
export const loadOtherChatsAtom = atom(null, (get, set, threadIds: readonly ThreadId[]) => {
  const load = chatLoad;
  const current = get(threadMessagesAtom);
  const isLoading = get(areChatsLoadingAtom);
  // Those that couldn't be read the last time are tried again.
  const missing = threadIds.filter(
    (id) => !(id in current) && !(isLoading && load.waiting.has(id))
  );
  if (!missing.length) return load.done;
  missing.forEach((id) => load.waiting.add(id));
  set(areChatsLoadingAtom, true);
  const before = isLoading ? load.done : Promise.resolve(true);
  const run = async () => {
    let areAllRead = await before;
    for (let at = 0; at < missing.length && load === chatLoad; at += CHATS_PER_LOAD) {
      await nextTask();
      try {
        await set(loadChatsAtom, missing.slice(at, at + CHATS_PER_LOAD));
      } catch (error) {
        console.error('Failed to load older chats', error);
        areAllRead = false;
      }
    }
    if (load === chatLoad && load.done === done) set(areChatsLoadingAtom, false);
    // Another account's chats came in their place.
    return areAllRead && load === chatLoad;
  };
  const done = run();
  load.done = done;
  return done;
});

/**
 * Clears every loaded chat. Incognito chats exist only in memory, so they end here too. `keepsSettings`
 * is for when the settings stay open: those not saved yet then stay to be saved (`retryUnsaved`).
 */
export const clearThreadMessagesAtom = atom(null, (_get, set, { keepsSettings = false } = {}) => {
  const { config } = workspace;
  // A save still pending keeps the workspace it was made in, to compare with what was stored.
  startWorkspace();
  if (keepsSettings) workspace.config = config;
  chatLoad = newChatLoad();
  set(chatSearchAtom, NO_CHAT_SEARCH);
  set(areChatsLoadingAtom, false);
  set(composerAttachmentsAtom, []);
  set(waitingFilesAtom, []);
  set(readingFilesAtom, []);
  set(keptDraftFilesAtom, {});
  set(threadMessagesAtom, {});
  set(previousRepliesAtom, {});
  set(incognitoThreadsAtom, []);
  set(leftEmptyChatsAtom, []);
});

export const removeThreadMessagesAtom = atom(null, (get, set, threadId: ThreadId) => {
  set(forgetPreviousReplyAtom, threadId);
  forgetUnsavedChat(threadId);
  chatLoad.waiting.delete(threadId);
  const current = get(threadMessagesAtom);
  if (!(threadId in current)) return;

  const { [threadId]: _removed, ...remaining } = current;
  set(threadMessagesAtom, remaining);
});

/** Append a new message, or replace an existing message while it streams. */
export const upsertMessageAtom = atom(null, (get, set, message: IMessage) => {
  const thread = get(threadAtom);
  if (!thread) return;
  set(upsertThreadMessageAtom, { threadId: thread.id, message });
});

export const upsertThreadMessageAtom = atom(
  null,
  (get, set, update: { threadId: ThreadId; message: IMessage }) => {
    const messages = get(threadMessagesAtom)[update.threadId] || [];
    const index = messages.findIndex(({ id }) => id === update.message.id);

    if (index === -1) {
      const requestId = update.message.metadata.requestId;
      const pairedMessageIndex = requestId
        ? messages.findIndex(
            (message) =>
              message.metadata.requestId === requestId && message.role !== update.message.role
          )
        : -1;
      const insertionIndex =
        pairedMessageIndex === -1
          ? messages.length
          : update.message.role === 'user'
            ? pairedMessageIndex
            : pairedMessageIndex + 1;
      const nextMessages = messages.slice();
      nextMessages.splice(insertionIndex, 0, update.message);

      set(threadMessagesAtom, {
        ...get(threadMessagesAtom),
        [update.threadId]: nextMessages,
      });
      return;
    }

    const nextMessages = messages.slice();
    nextMessages[index] = update.message;
    set(threadMessagesAtom, { ...get(threadMessagesAtom), [update.threadId]: nextMessages });
  }
);

/**
 * Files wanted though no message names them. Atoms, as `fileHoldersAtom` isn't worked out again for
 * anything else that changes.
 */
/** Of messages deleted one by one, which Undo may bring back. */
export const deletedFileIdsAtom = atom<readonly string[]>([]);
/** Of a backup being restored, whose chats come after them. */
export const restoringFileIdsAtom = atom<readonly string[]>([]);

/** The Compare run on screen, which a vote or a retry saves again. */
export const shownCompareRunAtom = atom<object | null>(null);
/** Compare runs that Undo may bring back. */
export const deletedCompareRunsAtom = atom<readonly object[]>([]);
/** The same for projects and for files taken out of one. */
export const deletedProjectFilesAtom = atom<readonly object[]>([]);

/** Everything in this tab that may name a file, for `removeUnusedFiles`. */
export const fileHoldersAtom = atom((get) => [
  get(threadMessagesAtom),
  get(previousRepliesAtom),
  get(activeChatJobsAtom),
  get(queuedChatJobsAtom),
  get(composerAttachmentsAtom),
  get(waitingFilesAtom),
  get(keptDraftFilesAtom),
  get(shownCompareRunAtom),
  get(deletedCompareRunsAtom),
  get(deletedProjectFilesAtom),
  [...get(deletedFileIdsAtom), ...get(restoringFileIdsAtom)].map((fileId) => ({ fileId })),
]);

/** Removes the videos and files that nothing uses. Never before all chats are loaded. */
export const sweepStorageAtom = atom(null, (get) => {
  const accountId = getActiveWorkspaceAccount();
  return enqueuePersistence(async () => {
    if (getActiveWorkspaceAccount() !== accountId) return;
    await sweepSavedVideos([
      ...Object.values(get(threadMessagesAtom)).flat(),
      ...Object.values(get(previousRepliesAtom)).flatMap((reply) => reply?.messages ?? []),
    ]);
    await removeUnusedFiles(() => get(fileHoldersAtom));
  }).catch((error) => console.error('Failed to remove unused videos and files', error));
});

/** Once Undo is over, used or not: removes the files that only these had. */
const createForgetAtom = (heldAtom: typeof deletedCompareRunsAtom) =>
  atom(null, (get, set, gone: readonly object[]) => {
    set(heldAtom, (held) => held.filter((item) => !gone.includes(item)));
    return enqueuePersistence(() =>
      removeUnusedFiles(() => get(fileHoldersAtom), collectFileIds(gone))
    ).catch((error) => console.error('Failed to remove the files of what was deleted', error));
  });
export const forgetCompareRunsAtom = createForgetAtom(deletedCompareRunsAtom);
export const forgetProjectFilesAtom = createForgetAtom(deletedProjectFilesAtom);

/** Removes one message and returns it with its position, so the caller can offer Undo. */
export const removeThreadMessageAtom = atom(
  null,
  (get, set, update: { threadId: ThreadId; id: string }) => {
    // Another tab owns the chat until it's done; a change here would be lost when it loads again.
    if (get(chatsBusyElsewhereAtom)[update.threadId]) return undefined;
    const messages = get(threadMessagesAtom)[update.threadId] || [];
    const index = messages.findIndex((message) => message.id === update.id);
    if (index === -1) return undefined;

    set(threadMessagesAtom, {
      ...get(threadMessagesAtom),
      [update.threadId]: messages.filter((message) => message.id !== update.id),
    });
    set(deletedFileIdsAtom, (ids) => [...ids, ...collectFileIds(messages[index])]);
    return { message: messages[index], index };
  }
);

/** Puts a removed message back where it was, unless it already returned (e.g. a stream update). */
export const restoreThreadMessageAtom = atom(
  null,
  (get, set, update: { threadId: ThreadId; message: IMessage; index: number }) => {
    const current = get(threadMessagesAtom);
    if (!(update.threadId in current)) return;

    const messages = current[update.threadId];
    if (messages.some(({ id }) => id === update.message.id)) return;

    const nextMessages = messages.slice();
    nextMessages.splice(Math.min(update.index, nextMessages.length), 0, update.message);
    set(threadMessagesAtom, { ...current, [update.threadId]: nextMessages });
  }
);

export const removeThreadMessagesByIdAtom = atom(
  null,
  (get, set, update: { threadId: ThreadId; ids: string[] }) => {
    if (get(chatsBusyElsewhereAtom)[update.threadId]) return;
    const messages = get(threadMessagesAtom)[update.threadId] || [];
    const ids = new Set(update.ids);
    set(forgetPreviousReplyAtom, update.threadId);
    set(threadMessagesAtom, {
      ...get(threadMessagesAtom),
      [update.threadId]: messages.filter((message) => !ids.has(message.id)),
    });
    set(selectedMessageIdsAtom, []);
  }
);

// Base Configuration for all models
export interface IBaseModelConfig {
  /** Unset is Auto; null is no limit, the model's own maximum. */
  maxTokens?: number | null;
  temperature?: number;
  topP?: number;
  seed?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  reasoning?: ReasoningLevel;
  /** Search the web for the reply. Unset is on where the model has its own search. */
  webSearch?: boolean;
  /** Search with Firecrawl on a model that has its own search. Unset uses the model's own. */
  searchWith?: 'firecrawl';
  /**
   * The project and files the person turned search on beside (`getProjectWithFiles`). A file added
   * later isn't among them, so search waits again (`isWebHeldBack`). It stays with this chat: forks, imports and restored chats start without it.
   */
  searchAllowedIn?: string;
  /** False keeps the model from running Python. Unset lets it, where it can. */
  pythonTool?: false;
  /** False keeps the model from finding pictures with Firecrawl. Unset lets it, where it can. */
  imageSearch?: false;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
}

// Base types for different model categories
interface IBaseImageModelConfig extends IBaseModelConfig {
  size: ImageSizeType;
}

// Model-specific configurations
interface IDallE3Config extends IBaseImageModelConfig {
  quality: 'standard' | 'hd';
  style: 'vivid' | 'natural';
}

interface IStableDiffusionConfig extends IBaseImageModelConfig {
  samplingMethod: 'DDIM' | 'PLMS' | 'K_EULER';
  guidanceScale: number;
}

export type ModelConfigMap = {
  [K in enabledModelsType]: K extends 'dall-e-3'
    ? IDallE3Config
    : K extends 'stable-diffusion'
      ? IStableDiffusionConfig
      : IBaseModelConfig;
};

export type ModelConfig<T extends enabledModelsType> = ModelConfigMap[T];

export type ConversationContextMode = 'single-turn' | 'multi-turn';

// Thread Settings interface
export interface IThreadSettings<T extends enabledModelsType> {
  model: T;
  modelProvider?: modelProviderType;
  modelType?: 'text' | 'image' | 'video';
  profile: profilesType;
  /** The saved assistant in use, with the `custom` profile. Read it through findAssistant. */
  assistant?: AssistantRef;
  conversationContextMode: ConversationContextMode;
  /**
   * How many earlier messages context sends. Optional so chats saved before it existed load;
   * read it through getContextMessageLimit, which supplies the default.
   */
  contextMessageLimit?: ContextMessageLimit;
  isTextToSpeechEnabled: boolean;
  showDetailedUsage: boolean;
  modelConfig: ModelConfig<T>;
}

export interface IThread<T extends enabledModelsType> {
  id: ReturnType<typeof crypto.randomUUID>;
  settings: IThreadSettings<T>;
  metadata: {
    name: string;
    /** 'prompt' once the first prompt named it (getNameFromPrompt); 'custom' once renamed by hand. */
    nameSource: 'default' | 'prompt' | 'custom';
    timestamp: number;
    status: 'idle' | 'streaming' | 'saving';
    version: number;
    isDemo?: boolean;
    /** Which demo set a demo chat came from; missing on the first set. */
    demoVersion?: number;
    /**
     * Display name of the model a demo was captured with on an API key, for a demo showing what
     * free models can't do (web search, images).
     */
    demoKeyModel?: string;
    /** Set on a chat forked from a reply in another chat. */
    fork?: IThreadFork;
    /** Never written to this device: the chat lives in memory until the tab reloads. */
    incognito?: boolean;
    /** Listed above the other chats in the sidebar, or above those of its project. */
    pinned?: boolean;
    /** Read it through findProject: the project may be gone. */
    projectId?: string;
  };
  queue?: {
    pending: IMessage[];
    failed: Array<{ message: IMessage; error: string }>;
  };
}

/** Where a forked chat came from. Lineage is capped at MAX_FORK_DEPTH (utils/thread-forks.ts). */
export interface IThreadFork {
  /** The first chat of the family, which the sidebar groups every fork under. */
  rootId: ThreadId;
  /** Lineage parent. At the depth cap it is the source's parent, so the fork is a sibling. */
  parentId: ThreadId;
  /** The chat the messages were copied from. */
  sourceId: ThreadId;
  /** The reply the chat was forked at. Copied messages keep their ids. */
  messageId: string;
  /** 1 for a fork of the root, up to MAX_FORK_DEPTH. */
  depth: number;
}

export const getDefaultThreadName = (date = new Date()) =>
  `New chat - ${format(date, "MMM d, yyyy 'at' h:mm a")}`;

export const getDefaultThread = (
  settings: Partial<IThreadSettings<enabledModelsType>> = {}
): IThread<enabledModelsType> => {
  const defaultSettings: IThreadSettings<enabledModelsType> = {
    model: defaultModel,
    profile: 'normal',
    // On by default so follow-ups work; buildContextMessages keeps the history bounded.
    conversationContextMode: 'multi-turn',
    isTextToSpeechEnabled: false,
    showDetailedUsage: true,
    modelConfig: {
      ...getDefaultModelConfig(defaultModel),
    },
  };

  return {
    id: crypto.randomUUID(),
    settings: {
      ...defaultSettings,
      ...settings,
      modelConfig: { ...defaultSettings.modelConfig, ...settings.modelConfig },
    } as IThreadSettings<enabledModelsType>,
    metadata: {
      name: getDefaultThreadName(),
      nameSource: 'default',
      timestamp: getTime(new Date()),
      status: 'idle',
      version: THREAD_VERSION,
    },
    queue: {
      pending: [],
      failed: [],
    },
  };
};

export const threadAtom = atom<IThread<enabledModelsType> | null>(null);

/**
 * Incognito chats, newest first. They are kept here instead of storage, and their messages stay
 * in threadMessagesAtom but are left out of every message save.
 */
export const incognitoThreadsAtom = atom<IThread<enabledModelsType>[]>([]);

/**
 * Empty chats this tab left, newest first, so Back finds one as it was, incognito included. They
 * hold no messages, and memory only: a reload ends an incognito one as it ends any other.
 */
export const leftEmptyChatsAtom = atom<IThread<enabledModelsType>[]>([]);
export const MAX_LEFT_EMPTY_CHATS = 10;

/**
 * The ids of incognito chats with messages, joined into one string so subscribers re-render only
 * when the set changes. The reload notice remembers them for this tab.
 */
export const incognitoIdsWithMessagesAtom = atom((get) => {
  const messagesByThread = get(threadMessagesAtom);
  return get(incognitoThreadsAtom)
    .filter(({ id }) => Boolean(messagesByThread[id]?.length))
    .map(({ id }) => id)
    .join(',');
});

/**
 * True while an incognito chat holds messages that leaving the page would lose. A boolean, so
 * subscribers re-render only when it flips, not on every streamed token.
 */
export const hasIncognitoMessagesAtom = atom((get) => get(incognitoIdsWithMessagesAtom) !== '');

/**
 * Whether the open chat has any messages. A chat is kept, in storage or in the incognito list,
 * only from its first message: until then the open chat is its only copy.
 */
export const openThreadHasMessagesAtom = atom((get) => {
  const thread = get(threadAtom);
  return Boolean(thread && get(threadMessagesAtom)[thread.id]?.length);
});

/** The open chat's id while it is incognito. Changes to its settings don't change this. */
const openIncognitoIdAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread?.metadata.incognito ? thread.id : null;
});

export interface ChatJob {
  id: IMessage['id'];
  accountId: string;
  threadId: ThreadId;
  prompt: string;
  imageAttachments: ImageAttachment[];
  userMessageId: IMessage['id'];
  assistantMessageId: IMessage['id'];
  thread: IThread<enabledModelsType>;
  messages: IMessage[];
  config: IConfig;
  /** The saved assistant this was sent to, as it was then: later edits don't reach it. */
  assistant?: Pick<Assistant, 'name' | 'instructions'>;
  /** Of the chat's project, as they were then. */
  projectInstructions?: string;
  projectFiles?: ImageAttachment[];
  /** The project its model may search. Nothing the model writes can change which one that is. */
  searchedProjectId?: string;
  createdAt: number;
  /** The name the chat had before this prompt named it, so cancelling the prompt can undo it. */
  rename?: { from: string; to: string };
  /** The first prompt of a chat with nothing in it yet (not an edit or resend of one). */
  isFirstPrompt?: boolean;
  /** See the prompt's `metadata.videoKey`. */
  videoKey?: string;
  /** The prompt was sent before, and its files were left out of later questions. */
  isLeftOut?: true;
  /** Set when the last question is asked again: the answer it replaces. In memory only. */
  replaces?: ReplacedAnswer;
  /** Set on a retry that ended the chat's pause: why it was paused. In memory only. */
  endedPause?: ChatQueuePauseReason;
}

/**
 * How many chats reply at once, videos aside. The free models' server takes few requests at a time
 * from everyone together, and an own key has limits and costs of its own.
 */
export const MAX_ACTIVE_CHATS = 3;
/** The prompts being answered, oldest first: one per chat, up to `MAX_ACTIVE_CHATS` and videos. */
export const activeChatJobsAtom = atom<ChatJob[]>([]);
/** A video takes minutes, on the person's own key, so it holds no place and waits for none. */
const isVideoJob = (job: ChatJob) => job.thread.settings.modelType === 'video';
const arePlacesTaken = (activeJobs: ChatJob[]) =>
  activeJobs.filter((job) => !isVideoJob(job)).length >= MAX_ACTIVE_CHATS;
/** Replies waiting for the person to allow more Python runs, one per chat at most. */
export const moreRunsQuestionsAtom = atom<MoreRunsQuestion[]>([]);
/** Replies waiting for the person to say which picture to change, one per chat at most. */
export const pictureQuestionsAtom = atom<PictureQuestion[]>([]);
/** Chats whose reply ended while another chat or page was open, until they are opened. */
export const unseenRepliesAtom = atom<Partial<Record<ThreadId, 'ready' | 'failed'>>>({});
/** The page has brought back the prompts its tab had waiting (or found none to bring back). */
export const chatQueueRestoredAtom = atom(false);
/** Every chat's waiting prompts, oldest first. A chat can queue follow-ups behind its own reply. */
export const queuedChatJobsAtom = atom<ChatJob[]>([]);
/**
 * Chats whose queued prompts wait for the person: a reply was stopped or failed, and the prompts
 * after it were written expecting it. Other chats' prompts go ahead meanwhile.
 */
/**
 * Chats another tab is sending in. This tab leaves them alone (no sending, no saving over them)
 * until that tab is done, then loads them again from storage.
 */
export const chatsBusyElsewhereAtom = atom<Partial<Record<ThreadId, true>>>({});

/** Whether another tab is sending in the open chat. */
export const threadBusyElsewhereAtom = atom((get) => {
  const thread = get(threadAtom);
  return Boolean(thread && get(chatsBusyElsewhereAtom)[thread.id]);
});

export type ChatQueuePauseReason = 'stopped' | 'failed' | 'reloaded';
export const pausedChatQueuesAtom = atom<Partial<Record<ThreadId, ChatQueuePauseReason>>>({});
/** Why a chat's last reply failed. On the free shared server, the user's own key can help. */
export interface ChatFailure {
  message: string;
  sharedServer?: boolean;
}

export const threadChatErrorsAtom = atom<Record<ThreadId, ChatFailure>>({});
/** The first free reply, which shows a one-time hint about adding an own key until dismissed. */
export const byokHintAtom = atom<{ threadId: ThreadId; messageId: string } | null>(null);

/** A job's prompt as the chat keeps it. */
export const toPromptMessage = (
  job: ChatJob,
  metadata: Pick<IMessage['metadata'], 'requestState' | 'videoKey'>
): IMessage => ({
  id: job.userMessageId,
  role: 'user',
  content: job.prompt,
  imageAttachments: job.imageAttachments.length ? job.imageAttachments : undefined,
  isLeftOut: job.isLeftOut,
  type: 'text',
  metadata: {
    model: job.thread.settings.model,
    profile: null,
    timestamp: job.createdAt,
    requestId: job.id,
    ...metadata,
  },
});

/**
 * Queues a prompt. `ahead` puts it before the chat's waiting prompts, for a failed prompt sent
 * again while the ones written after it wait.
 */
export const enqueueChatJobAtom = atom(
  null,
  (
    get,
    set,
    job: ChatJob,
    {
      ahead = false,
      afterPrompt,
    }: {
      /** Before the chat's waiting prompts. */
      ahead?: boolean;
      /** Right after the waiting prompt with this message, when there is one. */
      afterPrompt?: IMessage['id'];
    } = {}
  ) => {
    const activeJobs = get(activeChatJobsAtom);
    const queuedJobs = get(queuedChatJobsAtom);
    const requestState =
      (!isVideoJob(job) && arePlacesTaken(activeJobs)) ||
      [...activeJobs, ...queuedJobs].some(({ threadId }) => threadId === job.threadId)
        ? 'queued'
        : 'streaming';

    // Sending another prompt is the go-ahead: a paused chat's waiting prompts go first, then this one.
    // A retry is one only once it goes out, so it keeps the pause it ended in case it's cancelled.
    const endedPause = ahead ? get(pausedChatQueuesAtom)[job.threadId] : undefined;
    const waitingJobs = ahead
      ? queuedJobs
      : queuedJobs.map((queued) =>
          queued.threadId === job.threadId && queued.endedPause
            ? { ...queued, endedPause: undefined }
            : queued
        );
    set(resumeChatQueueAtom, job.threadId);
    // Another tab may have removed it from the list (an unused fork, say): its text must be found.
    let open = get(threadAtom);
    if (open?.id === job.threadId && standIns.delete(open.settings)) {
      set(threadAtom, (open = { ...open }));
    }
    if (open?.id === job.threadId && !open.metadata.incognito) {
      workspace.storedIds.delete(open.id);
      if (!workspace.chats.has(open.id)) {
        workspace.chats.set(open.id, { chat: open, hasMessages: true, metadata: {} });
      }
      saveChats(() => set(refreshThreadsAtom));
    }
    set(upsertThreadMessageAtom, {
      threadId: job.threadId,
      message: toPromptMessage(job, {
        requestState,
        videoKey: job.videoKey,
      }),
    });
    if (isVideoJob(job)) {
      set(upsertThreadMessageAtom, {
        threadId: job.threadId,
        message: {
          id: job.assistantMessageId,
          role: 'assistant',
          content: '',
          type: 'video_url',
          video_url: {
            url: '',
            mediaType: 'video/mp4',
            size: 0,
            status: 'generating',
            ...getVideoShape(job.thread.settings.modelConfig.aspectRatio),
          },
          metadata: {
            model: job.thread.settings.model,
            profile: job.thread.settings.profile,
            timestamp: job.createdAt,
            requestId: job.id,
            requestState,
          },
        },
      });
    }
    const previous = afterPrompt
      ? queuedJobs.findIndex(({ userMessageId }) => userMessageId === afterPrompt)
      : -1;
    const at =
      previous !== -1
        ? previous + 1
        : ahead
          ? queuedJobs.findIndex(({ threadId }) => threadId === job.threadId)
          : -1;
    const added = endedPause ? { ...job, endedPause } : job;
    set(
      queuedChatJobsAtom,
      at === -1
        ? [...waitingJobs, added]
        : [...waitingJobs.slice(0, at), added, ...waitingJobs.slice(at)]
    );
    return true;
  }
);

/**
 * Moves a chat's prompts waiting for the model it just left to the one it moved to, so they don't
 * fail as the prompt before them did. Those for another model, or with files the new one can't
 * read, stay as they were sent.
 */
export const moveWaitingPromptsAtom = atom(
  null,
  (
    get,
    set,
    {
      threadId,
      from,
      option,
      settings,
      runsPython,
    }: {
      threadId: ThreadId;
      from: string;
      option: ModelOption;
      settings: IThreadSettings<enabledModelsType>;
      runsPython: boolean;
    }
  ) => {
    set(
      queuedChatJobsAtom,
      get(queuedChatJobsAtom).map((job) =>
        job.threadId === threadId &&
        job.thread.settings.model === from &&
        canModelReadFiles(option, job.imageAttachments, runsPython)
          ? {
              ...job,
              thread: {
                ...job.thread,
                // The model changes; who answers stays as it was sent.
                settings: {
                  ...settings,
                  profile: job.thread.settings.profile,
                  assistant: job.thread.settings.assistant,
                },
              },
            }
          : job
      )
    );
  }
);

export const resumeChatQueueAtom = atom(null, (get, set, threadId: ThreadId) => {
  const { [threadId]: wasPaused, ...paused } = get(pausedChatQueuesAtom);
  if (wasPaused) set(pausedChatQueuesAtom, paused);
});

/** Takes back a prompt that hasn't gone out yet, by its job id. Returns the job, or null. */
export const cancelQueuedChatJobAtom = atom(null, (get, set, jobId: ChatJob['id']) => {
  const queuedJobs = get(queuedChatJobsAtom);
  const job = queuedJobs.find((queuedJob) => queuedJob.id === jobId);
  if (!job) return null;
  const { threadId } = job;

  let remainingJobs = queuedJobs.filter((queuedJob) => queuedJob.id !== job.id);
  // Taken back, the first prompt passes its role to the next one waiting here, now the first thing
  // asked: it names the chat, and cancelling it too leaves the chat empty again.
  const next = remainingJobs.find((queuedJob) => queuedJob.threadId === threadId);
  const nextName = next && job.rename ? getPromptName(next.prompt) : null;
  if (next && (job.isFirstPrompt || job.rename)) {
    const handedOn: ChatJob = {
      ...next,
      isFirstPrompt: job.isFirstPrompt,
      ...(job.rename && nextName ? { rename: { from: job.rename.from, to: nextName } } : {}),
    };
    remainingJobs = remainingJobs.map((queuedJob) =>
      queuedJob.id === next.id ? handedOn : queuedJob
    );
  }
  set(queuedChatJobsAtom, remainingJobs);
  // Nothing left to wait, so nothing stays paused.
  if (!remainingJobs.some((queuedJob) => queuedJob.threadId === threadId)) {
    set(resumeChatQueueAtom, threadId);
  } else if (job.endedPause) {
    // The retry they were to follow never went out, so they wait for the go-ahead again.
    set(pauseChatQueueAtom, threadId, job.endedPause);
  }
  const waitingAt = (get(threadMessagesAtom)[threadId] || []).findIndex(
    ({ id }) => id === job.userMessageId
  );
  set(removeThreadMessageAtom, { threadId, id: job.userMessageId });
  // A video request also placed its reply's placeholder, which would otherwise stay "generating".
  set(removeThreadMessageAtom, { threadId, id: job.assistantMessageId });
  // A regeneration that never went out leaves the chat as it was before it.
  if (job.replaces && waitingAt !== -1) {
    const { messages: replaced, settings, previous } = job.replaces;
    const current = get(threadMessagesAtom)[threadId] || [];
    set(threadMessagesAtom, {
      ...get(threadMessagesAtom),
      [threadId]: [...current.slice(0, waitingAt), ...replaced, ...current.slice(waitingAt)],
    });
    set(previousRepliesAtom, { ...get(previousRepliesAtom), [threadId]: previous });
    const open = get(threadAtom);
    if (open?.id === threadId && isSameSettings(open.settings, job.thread.settings)) {
      set(threadAtom, { ...open, settings: restoreReplySettings(open.settings, settings) });
    }
  }
  // A prompt that never went out shouldn't keep naming the chat, unless it was renamed since.
  const thread = get(threadAtom);
  if (
    job.rename &&
    thread?.id === threadId &&
    thread.metadata.nameSource === 'prompt' &&
    thread.metadata.name === job.rename.to
  ) {
    set(threadAtom, {
      ...thread,
      metadata: nextName
        ? { ...thread.metadata, name: nextName, nameSource: 'prompt' }
        : { ...thread.metadata, name: job.rename.from, nameSource: 'default' },
    });
  }
  // The first prompt is what saved the chat. Taken back before it went out, the chat is empty
  // again, so it leaves the list like any new chat with nothing in it yet.
  if (job.isFirstPrompt && !get(threadMessagesAtom)[threadId]?.length) {
    // Sent again (Retry), it named the chat the first time; empty, the chat names itself anew.
    const open = get(threadAtom);
    if (!job.rename && open?.id === threadId && open.metadata.nameSource === 'prompt') {
      set(threadAtom, {
        ...open,
        metadata: { ...open.metadata, name: getDefaultThreadName(), nameSource: 'default' },
      });
    }
    set(incognitoThreadsAtom, (threads) =>
      threads.some(({ id }) => id === threadId)
        ? threads.filter(({ id }) => id !== threadId)
        : threads
    );
    forgetUnsavedChat(threadId);
    void enqueuePersistence(async () => {
      if (getActiveWorkspaceAccount() !== job.accountId) return;
      await updateThreads((threads) => {
        // A prompt sent in it since, while this waited its turn, keeps the chat.
        if (get(threadMessagesAtom)[threadId]?.length) return threads;
        // A chat that was named, pinned, is a fork or has forks stays regardless.
        const saved = threads.find(({ id }) => id === threadId);
        const hasForks = threads.some(
          ({ metadata }) =>
            metadata.fork?.rootId === threadId || metadata.fork?.sourceId === threadId
        );
        // The record may still carry the name this prompt gave it: the restored one is written next.
        const isKept =
          !saved ||
          saved.metadata.nameSource === 'custom' ||
          saved.metadata.pinned ||
          saved.metadata.fork ||
          hasForks;
        return isKept ? threads : threads.filter(({ id }) => id !== threadId);
      });
    }).then(
      () => set(refreshThreadsAtom),
      (error) => console.error('Failed to remove the empty chat', error)
    );
  }
  return job;
});

/** Starts the oldest prompt that can go out: one whose chat isn't replying, on hold or in use. */
export const dequeueNextChatJobAtom = atom(null, (get, set) => {
  const activeJobs = get(activeChatJobsAtom);
  const isFull = arePlacesTaken(activeJobs);
  // Chats passed over: replying, or with an earlier prompt that has to wait for a place.
  const passed = new Set(activeJobs.map(({ threadId }) => threadId));
  const paused = get(pausedChatQueuesAtom);
  const busyElsewhere = get(chatsBusyElsewhereAtom);
  const queuedJobs = get(queuedChatJobsAtom);
  const nextJob = queuedJobs.find((job) => {
    const { threadId } = job;
    if (passed.has(threadId) || paused[threadId] || busyElsewhere[threadId]) return false;
    passed.add(threadId);
    return !isFull || isVideoJob(job);
  });
  if (!nextJob) return;

  set(
    queuedChatJobsAtom,
    queuedJobs.filter(({ id }) => id !== nextJob.id)
  );
  // A new request for the chat: an earlier failure no longer describes it.
  set(clearThreadChatErrorAtom, nextJob.threadId);
  // The conversation as it is now: a follow-up queued behind a reply is sent with that reply.
  const threadMessages = get(threadMessagesAtom)[nextJob.threadId] || [];
  const index = threadMessages.findIndex(({ id }) => id === nextJob.userMessageId);
  set(activeChatJobsAtom, [
    ...activeJobs,
    index === -1
      ? nextJob
      : {
          ...nextJob,
          // Prompts never sent have no answers yet; they go to the model once they are sent.
          messages: threadMessages
            .slice(0, index)
            .filter(({ metadata }) => metadata.requestState !== 'unsent'),
        },
  ]);
});

/**
 * Ends a prompt's turn. The chat's follow-ups go behind the other chats' prompts, or a chat with
 * several would keep its place while others wait.
 */
export const endChatJobAtom = atom(null, (get, set, { id, threadId }: ChatJob) => {
  set(
    activeChatJobsAtom,
    get(activeChatJobsAtom).filter((job) => job.id !== id)
  );
  const queuedJobs = get(queuedChatJobsAtom);
  const isFollowUp = (job: ChatJob) => job.threadId === threadId;
  if (!queuedJobs.some(isFollowUp)) return;
  set(queuedChatJobsAtom, [
    ...queuedJobs.filter((job) => !isFollowUp(job)),
    ...queuedJobs.filter(isFollowUp),
  ]);
});

/** After a stopped or failed reply, the chat's queued prompts wait until the person says so. */
export const pauseChatQueueAtom = atom(
  null,
  (get, set, threadId: ThreadId, reason: ChatQueuePauseReason) => {
    if (!get(queuedChatJobsAtom).some((job) => job.threadId === threadId)) return;
    set(pausedChatQueuesAtom, { ...get(pausedChatQueuesAtom), [threadId]: reason });
  }
);

/**
 * Prompts this tab had waiting before a reload, back on hold: the reply they followed was cut
 * off, and nothing should go out unasked.
 */
export const restoreChatQueueAtom = atom(null, (get, set, jobs: ChatJob[]) => {
  // Once a page: the loader runs again on every chat switch, by when the saved queue is the live one.
  set(chatQueueRestoredAtom, true);
  const known = new Set<string>(
    [...get(queuedChatJobsAtom), ...get(activeChatJobsAtom)].map(({ id }) => id)
  );
  const restored = jobs.filter(({ id }) => !known.has(id));
  if (!restored.length) return;
  set(queuedChatJobsAtom, [...get(queuedChatJobsAtom), ...restored]);
  set(pausedChatQueuesAtom, {
    ...get(pausedChatQueuesAtom),
    ...Object.fromEntries(restored.map(({ threadId }) => [threadId, 'reloaded' as const])),
  });
});

/** What a request left pending becomes once its page is gone: cut off, or never sent. */
const endPendingRequest = (message: IMessage): IMessage => {
  const { requestState } = message.metadata;
  if (requestState !== 'queued' && requestState !== 'streaming') return message;
  return {
    ...message,
    ...(message.pythonRuns && { pythonRuns: endPythonRuns(message.pythonRuns) }),
    metadata: {
      ...message.metadata,
      requestState: requestState === 'queued' ? 'unsent' : 'interrupted',
    },
  };
};

/**
 * A video the provider accepted is checked again from its card, for free. Its prompt was sent and
 * is not offered as a Retry, which would start and bill another one.
 */
const settleVideoPrompts = (threadMessages: IMessage[]) => {
  const accepted = new Set(
    threadMessages.flatMap((message) =>
      message.type === 'video_url' && message.video_url.jobId && !message.video_url.terminal
        ? (message.metadata.requestId ?? [])
        : []
    )
  );
  if (!accepted.size) return threadMessages;
  return threadMessages.map((message) =>
    message.metadata.requestState && accepted.has(message.metadata.requestId ?? '')
      ? { ...message, metadata: { ...message.metadata, requestState: undefined } }
      : message
  );
};

/**
 * Saves what a video's card found. A video the provider gave up on fails its prompt, so Retry is
 * offered; any other result settles it.
 */
export const updateVideoReplyAtom = atom(
  null,
  (
    get,
    set,
    update: {
      threadId: ThreadId;
      id: string;
      video: IVideoMessage['video_url'];
      totalMs?: number;
    }
  ) => {
    const messages = get(threadMessagesAtom)[update.threadId] || [];
    const reply = messages.find(({ id }) => id === update.id);
    // The tab using the chat saves it, and this result would come back over its replies.
    if (reply?.type !== 'video_url' || get(chatsBusyElsewhereAtom)[update.threadId]) return;
    const { requestId } = reply.metadata;
    set(threadMessagesAtom, {
      ...get(threadMessagesAtom),
      [update.threadId]: messages.map((message) => {
        if (message === reply) {
          return {
            ...reply,
            video_url: update.video,
            metadata: {
              ...reply.metadata,
              requestState: undefined,
              ...(update.totalMs !== undefined && { timing: { totalMs: update.totalMs } }),
            },
          };
        }
        if (!requestId || message.role !== 'user' || message.metadata.requestId !== requestId) {
          return message;
        }
        const requestState = update.video.terminal ? ('failed' as const) : undefined;
        return {
          ...message,
          metadata: { ...message.metadata, requestState, videoKey: undefined },
        };
      }),
    });
  }
);

/** When `unsent` came in. Prompts sent since are marked as they really ended. */
const UNSENT_INTRODUCED_AT = Date.parse('2026-12-19T06:46:53Z');

/**
 * Chats saved before `unsent` existed marked every prompt a closed page left `interrupted`. In a
 * row of such prompts with no reply between them, only the first could have started: the rest
 * waited behind it, so they were never sent.
 */
const markOldUnsentPrompts = (threadMessages: IMessage[]) =>
  threadMessages.map((message, index) => {
    const previous = threadMessages[index - 1];
    return message.role === 'user' &&
      message.metadata.requestState === 'interrupted' &&
      message.metadata.timestamp < UNSENT_INTRODUCED_AT &&
      previous?.role === 'user' &&
      (previous.metadata.requestState === 'interrupted' ||
        previous.metadata.requestState === 'unsent')
      ? { ...message, metadata: { ...message.metadata, requestState: 'unsent' as const } }
      : message;
  });

/** Stored queued or streaming requests cannot resume after a reload, so they end here. */
export const interruptPendingRequests = (messagesByThread: Record<ThreadId, IMessage[]>) =>
  Object.fromEntries(
    Object.entries(messagesByThread).map(([id, threadMessages]) => [
      id,
      markOldUnsentPrompts(settleVideoPrompts(threadMessages.map(endPendingRequest))),
    ])
  ) as Record<ThreadId, IMessage[]>;

export const resetChatQueueAtom = atom(null, (get, set) => {
  const currentMessages = get(threadMessagesAtom);
  let didInterruptMessage = false;
  const interruptedMessages = Object.fromEntries(
    Object.entries(currentMessages).map(([threadId, messages]) => [
      threadId,
      settleVideoPrompts(
        messages.map((message) => {
          const ended = endPendingRequest(message);
          if (ended !== message) didInterruptMessage = true;
          return ended;
        })
      ),
    ])
  );

  if (didInterruptMessage) set(threadMessagesAtom, interruptedMessages);
  set(activeChatJobsAtom, []);
  set(queuedChatJobsAtom, []);
  set(pausedChatQueuesAtom, {});
  set(threadChatErrorsAtom, {});
  set(unseenRepliesAtom, {});
});

export const threadChatStateAtom = atom((get) => {
  const queued = get(queuedChatJobsAtom);
  const paused = get(pausedChatQueuesAtom);
  const result: Record<
    ThreadId,
    { state: 'streaming' | 'queued'; position?: number; paused?: boolean }
  > = {};

  get(activeChatJobsAtom).forEach(({ threadId }) => {
    result[threadId] = { state: 'streaming' };
  });
  // Only chats waiting for their turn count: a replying chat's follow-ups go behind them
  // (`endChatJobAtom`).
  let position = 0;
  queued.forEach((job) => {
    if (!result[job.threadId]) {
      result[job.threadId] = paused[job.threadId]
        ? { state: 'queued', paused: true }
        : { state: 'queued', position: ++position };
    }
  });

  return result;
});

/** The prompt being answered in the open chat. */
export const threadActiveJobAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? get(activeChatJobsAtom).find((job) => job.threadId === thread.id) : undefined;
});

export const threadLoadingAtom = atom((get) => Boolean(get(threadActiveJobAtom)));

export const threadQueuedJobAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? get(queuedChatJobsAtom).find((job) => job.threadId === thread.id) || null : null;
});

/** The open chat's waiting prompts, oldest first. */
export const threadQueuedJobsAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? get(queuedChatJobsAtom).filter((job) => job.threadId === thread.id) : [];
});

export const threadQueuePausedAtom = atom((get) => {
  const thread = get(threadAtom);
  return Boolean(thread && get(pausedChatQueuesAtom)[thread.id]);
});

/**
 * Where Retry (or Send, for prompts never sent) starts in the open chat, and the prompts that
 * follow it. `unsentRun` has those a closed page never sent, which a new prompt sends first: unlike
 * with Retry, a failed or cut-off prompt before them isn't sent again.
 */
export const retryRunAtom = atom((get) => {
  const { retryableMessage, unsentAfter } = get(threadBusyElsewhereAtom)
    ? { retryableMessage: undefined, unsentAfter: [] }
    : getRetryRun(
        get(messagesAtom),
        new Set<string>(get(threadQueuedJobsAtom).map(({ id }) => id))
      );
  return {
    retryableMessage,
    unsentAfter,
    unsentRun:
      retryableMessage?.metadata.requestState === 'unsent'
        ? [retryableMessage, ...unsentAfter]
        : unsentAfter,
  };
});

/** Why an edit or a regeneration in the open chat has to wait, for when it does. */
export const resendWaitHintAtom = atom((get) =>
  get(threadBusyElsewhereAtom)
    ? 'Wait for the other tab to finish'
    : get(threadQueuePausedAtom)
      ? 'Send or cancel the prompts on hold first'
      : 'Wait for the current reply to finish'
);

/** Why the open chat's queue paused: its reply was stopped, or failed. */
export const threadQueuePauseReasonAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? get(pausedChatQueuesAtom)[thread.id] : undefined;
});

/** How the chat's last reply ended no longer matters: a new one starts, or the chat is gone. */
export const clearThreadChatErrorAtom = atom(null, (get, set, threadId: ThreadId) => {
  const { [threadId]: _cleared, ...remaining } = get(threadChatErrorsAtom);
  set(threadChatErrorsAtom, remaining);
  const { [threadId]: _seen, ...unseen } = get(unseenRepliesAtom);
  set(unseenRepliesAtom, unseen);
});

export const threadsRefreshAtom = atom(0);
export const refreshThreadsAtom = atom(null, (_get, set) => {
  set(threadsRefreshAtom, (value) => value + 1);
});

export const updateThreadSettingsAtom = atom(
  null,
  (get, set, update: Partial<IThreadSettings<enabledModelsType>>) => {
    const thread = get(threadAtom);
    if (!thread) return;

    const settings = { ...thread.settings, ...update };
    const own = standIns.get(thread.settings);
    if (own) {
      const { modelConfig, ...rest } = update;
      standIns.set(settings, {
        ...own,
        ...rest,
        ...(modelConfig && {
          modelConfig: withNewChoices(own.modelConfig, thread.settings.modelConfig, modelConfig),
        }),
      });
    }
    set(threadAtom, { ...thread, settings });
  }
);

type SelectableModel = Pick<
  ModelOption,
  'provider' | 'type' | 'imageCapabilities' | 'videoCapabilities'
>;

/** A chat's settings on another model: that model's defaults, and the rest as it was. */
type ChatModelConfig = IThreadSettings<enabledModelsType>['modelConfig'];

/** What a chat keeps past a change of model: choices about the chat, not settings of the model. */
const getKeptChoices = (config: ChatModelConfig): Partial<ChatModelConfig> => ({
  // Kept as chosen, even past a model without it: getSentThinking fits it to each model.
  ...(config.reasoning && { reasoning: config.reasoning }),
  // As is the reply limit, where null is Max: a request never asks for more than its model's.
  ...(config.maxTokens !== undefined && { maxTokens: config.maxTokens }),
  // Turned off, these stay off.
  ...(config.pythonTool === false && { pythonTool: false }),
  ...(config.imageSearch === false && { imageSearch: false }),
  ...(config.webSearch === false && { webSearch: false }),
  // Who searches, too: the next model's own search would send the queries to someone else.
  ...(config.searchWith && { searchWith: config.searchWith }),
  ...(config.searchAllowedIn && { searchAllowedIn: config.searchAllowedIn }),
});

/** `own` with the choices that changed from `before` to `after`, beside a stand-in. */
const withNewChoices = (own: ChatModelConfig, before: ChatModelConfig, after: ChatModelConfig) => {
  const was = getKeptChoices(before);
  const is = getKeptChoices(after);
  const next = { ...own };
  for (const key of Object.keys({ ...was, ...is }) as (keyof ChatModelConfig)[]) {
    if (was[key] === is[key]) continue;
    delete next[key];
    if (key in is) Object.assign(next, { [key]: is[key] });
  }
  return next;
};

export const getSettingsForModel = (
  settings: IThreadSettings<enabledModelsType>,
  name: string,
  option?: SelectableModel
) =>
  ({
    ...settings,
    model: name,
    modelProvider: option?.provider,
    modelType: option?.type,
    modelConfig: {
      ...getDefaultModelConfig(name, option?.imageCapabilities, option?.videoCapabilities),
      ...getKeptChoices(settings.modelConfig),
    },
  }) as IThreadSettings<enabledModelsType>;

/** Switches the thread's model and resets its settings to that model's defaults. */
export const selectThreadModelAtom = atom(
  null,
  (get, set, { name, option }: { name: string; option?: SelectableModel }) => {
    const thread = get(threadAtom);
    if (!thread) return;
    set(threadAtom, { ...thread, settings: getSettingsForModel(thread.settings, name, option) });
  }
);

/**
 * Settings with a model that stands in for a chat's own, whose key is gone, and the chat's own.
 * Only those are saved until something is sent, so that opening a chat never changes it.
 */
const standIns = new WeakMap<
  IThreadSettings<enabledModelsType>,
  IThreadSettings<enabledModelsType>
>();

/** The chat with its own model, where another one stands in for it. */
export const withOwnModel = (chat: IThread<enabledModelsType>): IThread<enabledModelsType> => {
  const own = standIns.get(chat.settings);
  return own ? { ...chat, settings: own } : chat;
};

/** The chat with a model standing in for its own until something is sent. */
export const withStandIn = (
  chat: IThread<enabledModelsType>,
  option: ModelOption
): IThread<enabledModelsType> => {
  const { settings: own } = withOwnModel(chat);
  const settings = getSettingsForModel(own, option.name, option);
  standIns.set(settings, own);
  return { ...chat, settings };
};

export type IThreads = IThread<enabledModelsType>[];

// Offline storage (Threads & Messages)

// Serialize writes so a fast stream update cannot overwrite a newer snapshot
// with the result of an older async read.
let persistenceQueue: Promise<void> = Promise.resolve();

const queueWrite = <T,>(write: () => Promise<T>) => {
  let result!: T;
  const run = async () => {
    result = await write();
  };

  persistenceQueue = persistenceQueue.then(run, run);
  return persistenceQueue.then(() => result);
};

interface UnsavedChat {
  chat: IThread<enabledModelsType>;
  /** An empty chat isn't kept, so it is never added to the list. */
  hasMessages: boolean;
  /** What changed here. The rest is left as stored, where another tab may have changed it. */
  settings?: IThread<enabledModelsType>['settings'];
  metadata: Partial<IThread<enabledModelsType>['metadata']>;
}

/**
 * What changed here and isn't stored yet, always as it is now: a write takes the newest, so one
 * that failed or waited never brings back an older copy. Unsaved messages work the same way,
 * through `newestMessages`.
 */
const newWorkspace = () => ({
  chats: new Map<ThreadId, UnsavedChat>(),
  /** Chats known to be stored. One of them no longer listed was deleted, so it isn't added again. */
  storedIds: new Set<ThreadId>(),
  /** The open chat as `threadSaveEffect` last saw it. */
  open: null as Pick<UnsavedChat, 'chat' | 'hasMessages'> | null,
  /** Only the settings changed here: the others may not have been read. */
  config: null as Partial<IConfig> | null,
  /**
   * The messages loaded or saved here. A save removes what is in this and not in memory, so the two
   * have to be emptied together.
   */
  synced: new Map<ThreadId, SyncedChat>(),
  /** How many times records were saved, so a read knows it may lack one. */
  saves: 0,
});
let workspace = newWorkspace();

/**
 * For when what is open is dropped on purpose (another account, all deleted). Writes already
 * waiting still use the old one, and one of them failing is not reported.
 */
const startWorkspace = () => {
  workspace = newWorkspace();
  forgetFailedSaves();
  // After the saves still to come, or another tab would load a chat without them.
  void Promise.resolve()
    .then(waitForPersistence)
    .catch(() => undefined)
    .then(releaseSavedChats);
};

/** For a chat that is deleted or no longer kept. */
const forgetUnsavedChat = (threadId: ThreadId) => {
  workspace.storedIds.delete(threadId);
  if (workspace.chats.delete(threadId) && !workspace.chats.size) noteSaved('chats');
};

/** Whether a chat is stored, or will be: it may be again by the time a removal has its turn. */
export const isKeptChat = (threadId: ThreadId) =>
  workspace.storedIds.has(threadId) || Boolean(workspace.chats.get(threadId)?.hasMessages);

/** For a chat about to be opened as it is stored. */
export const noteStoredChat = (threadId: ThreadId) => {
  workspace.storedIds.add(threadId);
  if (workspace.open?.chat.id === threadId) workspace.open = null;
};

const noteChangedChat = (chat: IThread<enabledModelsType>, hasMessages: boolean) => {
  const { chats, storedIds, open } = workspace;
  const before = open?.chat.id === chat.id ? open : null;
  workspace.open = { chat, hasMessages };
  // Emptied, it may have left the list: with its first message it is a new chat again.
  if (hasMessages && before && !before.hasMessages) storedIds.delete(chat.id);

  const was = before?.chat ?? chat;
  // While it was incognito, changes were not noted.
  const isKeptAnew = Boolean(was.metadata.incognito);
  const keys = Object.keys({ ...was.metadata, ...chat.metadata }) as (keyof typeof chat.metadata)[];
  const metadata = Object.fromEntries(
    keys
      .filter((key) => isKeptAnew || was.metadata[key] !== chat.metadata[key])
      .map((key) => [key, chat.metadata[key]])
  );
  const settings = isKeptAnew || was.settings !== chat.settings ? chat.settings : undefined;
  let unsaved = chats.get(chat.id);
  if (!unsaved) {
    if (storedIds.has(chat.id) && !settings && !Object.keys(metadata).length) return;
    chats.set(chat.id, (unsaved = { chat, hasMessages, metadata }));
  }
  Object.assign(unsaved, {
    chat,
    hasMessages,
    settings: settings ?? unsaved.settings,
    metadata: { ...unsaved.metadata, ...metadata },
  });
};

/** The stored chats with what isn't saved yet, and the same list when that is nothing. */
const mergeUnsaved = (
  stored: IThreads,
  { chats, storedIds }: typeof workspace,
  isLeftOut: (threadId: ThreadId) => boolean = () => false
): IThreads => {
  const listedIds = new Set<ThreadId>(stored.map(({ id }) => id));
  const added = [...chats.values()]
    .filter(
      ({ chat: { id }, hasMessages }) =>
        hasMessages && !listedIds.has(id) && !storedIds.has(id) && !isLeftOut(id)
    )
    .map(({ chat }) => chat)
    .reverse();
  let isSame = !added.length;
  const merged = stored.map((thread) => {
    const unsaved = chats.get(thread.id);
    if (!unsaved || isLeftOut(thread.id)) return thread;
    if (!unsaved.settings && !Object.keys(unsaved.metadata).length) return thread;
    isSame = false;
    const { name, nameSource } = thread.metadata;
    // A name given by hand in another tab stays, unless one was given by hand here too.
    const unsavedSource = unsaved.metadata.nameSource ?? unsaved.chat.metadata.nameSource;
    const keepsName = nameSource === 'custom' && unsavedSource !== 'custom';
    return {
      ...thread,
      settings: unsaved.settings ?? thread.settings,
      metadata: {
        ...thread.metadata,
        ...unsaved.metadata,
        ...(keepsName && { name, nameSource }),
      },
    };
  });
  return isSame ? stored : [...added, ...merged];
};

export const withUnsavedChats = (stored: IThreads) => mergeUnsaved(stored, workspace);

export const withUnsavedConfig = (stored: IConfig | null): IConfig => ({
  ...defaultConfig,
  ...stored,
  ...workspace.config,
});

interface StoredRecords {
  chats: IThreads;
  config: IConfig;
  /** The chats storage has, without those only this tab has. */
  storedIds: ReadonlySet<ThreadId>;
}

/** The chats and settings as stored, with what isn't saved yet. */
export const readRecords = async (): Promise<StoredRecords> => {
  const current = workspace;
  const { saves } = current;
  const [threads, config] = await Promise.all([getThreads(), getConfig()]);
  // What was saved meanwhile may be missing here, and no longer counts as unsaved.
  if (current.saves !== saves) return readRecords();
  return {
    chats: withUnsavedChats(threads),
    config: withUnsavedConfig(config),
    storedIds: new Set<ThreadId>(threads.map(({ id }) => id)),
  };
};

/**
 * Loaded settings with what was changed here since the load began. Only the changed ones: on a first
 * load the rest are still the defaults, which would replace what is stored.
 */
export const withSettingsChangedSince = (
  before: IConfig,
  current: IConfig,
  loaded: IConfig
): IConfig => ({ ...loaded, ...getChangedSettings(before, current) });

const getChangedSettings = (before: IConfig, current: IConfig): Partial<IConfig> => {
  const keys = Object.keys(current) as (keyof IConfig)[];
  const changed = keys.filter((key) => current[key] !== before[key]);
  return Object.fromEntries(changed.map((key) => [key, current[key]]));
};

/** For settings a restore replaced: older ones that couldn't be saved would undo it. */
export const forgetUnsavedConfig = () => {
  workspace.config = null;
  noteSaved('settings');
};

/** Streams update messages every few ms, so message snapshots are written at most once per window. */
export const MESSAGE_PERSIST_DELAY_MS = 750;

interface IPendingMessageSave {
  messagesByThread: Record<ThreadId, IMessage[]>;
  accountId: string | null;
  workspace: typeof workspace;
  /** Chats another tab was using: it saves them, and they are loaded again once it is done. */
  busy: Partial<Record<ThreadId, true>>;
  /** How many loads from storage there had been: what came in later it knows nothing of. */
  loads: number;
}

/** Newest message snapshot that has not been queued for writing yet. */
let pendingMessageSave: IPendingMessageSave | null = null;
/** The newest snapshot there is, queued for writing or not. */
let newestMessages: IPendingMessageSave | null = null;
let messageSaveTimer: ReturnType<typeof setTimeout> | undefined;
/** Queued or running message writes. No new timer starts until these finish. */
let messageWritesInFlight = 0;

/** Not a video that no provider has taken yet: there would be nothing to look for after a reload. */
const isPersisted = (message: IMessage) =>
  !(
    message.type === 'video_url' &&
    message.video_url.status === 'generating' &&
    !message.video_url.jobId
  );

const toPersistedMessage = (message: IMessage): IMessage => {
  if (message.type !== 'video_url') return message;
  const { sourceUrl, ...video } = message.video_url;
  return { ...message, video_url: { ...video, ...(sourceUrl ? { url: sourceUrl } : {}) } };
};

/** What a save has to write of a chat whose messages were `stored`. */
const getChatChange = (messages: readonly IMessage[], stored: readonly IMessage[]): ChatChange => {
  const persisted = messages.filter(isPersisted);
  const ids = persisted.map(({ id }) => id);
  const isShown = new Set(ids);
  const isStored = new Set(stored);
  const storedIds = stored.map(({ id }) => id);
  const left = storedIds.filter((id) => isShown.has(id));
  return {
    changed: persisted.filter((message) => !isStored.has(message)),
    removedIds: storedIds.filter((id) => !isShown.has(id)),
    ids,
    isInPlace: left.length === ids.length && left.every((id, index) => id === ids[index]),
  };
};

let loadCount = 0;
/** Which load each chat's messages last came from storage in. */
const loadedIn = new Map<ThreadId, number>();
const noteLoaded = (threadId: ThreadId) => loadedIn.set(threadId, (loadCount += 1));

/**
 * Whether to leave the chat to another tab: nothing is written to it from here meanwhile. A tab
 * the chat was taken from asks for its lock once more, to save where its reply had got to.
 */
const isBusyElsewhere = (threadId: ThreadId) =>
  Boolean(newestMessages?.busy[threadId]) &&
  !hasChatLock(newestMessages?.accountId ?? '', threadId);

/** Whether storage has older messages of the chat than this tab. */
const hasUnsavedMessages = (threadId: ThreadId) => {
  if (!newestMessages) return false;
  const { messagesByThread, workspace: own } = newestMessages;
  const messages = messagesByThread[threadId];
  return Boolean(messages) && messages !== own.synced.get(threadId)?.list;
};

/** What a snapshot has to change in storage, looked at when its turn to write has come. */
const getMessageChanges = (pending: IPendingMessageSave) => {
  const { messagesByThread, busy, loads } = pending;
  const { synced } = pending.workspace;
  // Loaded since, a chat is as storage has it, such as one just restored: an older snapshot
  // would undo it, or remove it for not having it.
  const isKnown = (threadId: ThreadId) => (loadedIn.get(threadId) ?? 0) <= loads;
  const isBusy = (threadId: ThreadId) =>
    isBusyElsewhere(threadId) || (pending !== newestMessages && busy[threadId]);
  const changed = Object.entries(messagesByThread).filter(
    ([threadId, messages]) => isKnown(threadId) && synced.get(threadId)?.list !== messages
  );
  return {
    /** Never one that isn't loaded, as this tab has nothing of it. */
    changed: Object.fromEntries(
      changed
        .filter(([threadId]) => !isBusy(threadId))
        .map(([threadId, messages]) => [
          threadId,
          { messages, change: getChatChange(messages, synced.get(threadId)?.stored ?? []) },
        ])
    ),
    removed: [...synced.keys()].filter(
      (threadId) => isKnown(threadId) && !isBusy(threadId) && !(threadId in messagesByThread)
    ),
    /** Some wait for the other tab, so not everything is saved. */
    isHeldBack: changed.some(([threadId]) => isBusy(threadId)),
  };
};

/** The changed messages as they are stored, with their files saved first. */
const prepareMessages = async (changed: ReturnType<typeof getMessageChanges>['changed']) => {
  const persisted = Object.fromEntries(
    Object.entries(changed).map(([threadId, { change }]) => [
      threadId,
      change.changed.map(toPersistedMessage),
    ])
  );
  const { stored, fileIds, error } = fileStore.isWriting
    ? await storeFiles(persisted)
    : { stored: persisted, fileIds: {}, error: undefined };
  const byMessage = new Map(
    Object.entries(stored).flatMap(([threadId, messages]) =>
      messages.map((message, index) => [changed[threadId].change.changed[index], message] as const)
    )
  );
  return { byMessage, stored, fileIds: fileIds as Record<string, ReadonlySet<string>>, error };
};

/**
 * Writes what a snapshot changed. `error` is of a file that couldn't be saved: its chat waits, and the
 * others are written.
 */
const writeMessageChanges = async (pending: IPendingMessageSave) => {
  let changes = getMessageChanges(pending);
  if (!Object.keys(changes.changed).length && !changes.removed.length) return changes;
  const files = await prepareMessages(changes.changed);
  let written: string[] = [];
  const gone = await saveMessages(
    () => {
      // Again, now that the files are in: a chat may have been taken over or loaded meanwhile.
      changes = getMessageChanges(pending);
      const { changed, removed } = changes;
      written = Object.keys(changed).filter((threadId) => threadId in files.stored);
      changes.isHeldBack ||= written.length < Object.keys(changed).length;
      return {
        chats: Object.fromEntries(
          written.map((threadId) => {
            const { change } = changed[threadId];
            return [
              threadId,
              {
                ...change,
                changed: change.changed.map((message) => files.byMessage.get(message)!),
              },
            ];
          })
        ),
        removed,
      };
    },
    new Set(Object.values(files.fileIds).flatMap((ids) => [...ids]))
  );
  const { synced } = pending.workspace;
  written.forEach((threadId) => {
    const list = changes.changed[threadId].messages;
    synced.set(threadId, { list, stored: list });
  });
  changes.removed.forEach((threadId) => synced.delete(threadId));
  // Deleted in another tab, so all of what this one has goes in, with its files.
  if (gone.length) {
    gone.forEach((threadId) => synced.delete(threadId));
    return writeMessageChanges(pending);
  }
  written.forEach((threadId) => {
    if (unsharedChats.has(threadId)) void shareChat(threadId);
  });
  // The other chats are saved; this one is tried again like any save that failed.
  if (files.error) throw files.error;
  return changes;
};

/** Queue the newest pending message snapshot now. A no-op when nothing changed. */
const flushPendingMessageSave = () => {
  clearTimeout(messageSaveTimer);
  messageSaveTimer = undefined;

  const pending = pendingMessageSave;
  if (!pending) return;
  pendingMessageSave = null;

  // Writes always go to the active workspace, so never send a snapshot to another account.
  if (pending.accountId !== getActiveWorkspaceAccount()) {
    console.error('Dropped a message save from a previous workspace');
    return;
  }

  messageWritesInFlight += 1;
  void queueWrite(async () => {
    try {
      const changes = await writeMessageChanges(pending);
      if (pending.workspace === workspace) {
        if (!changes.isHeldBack) noteSaved('messages');
        releaseSavedChats();
        // There may be room again.
        retryRecords();
      }
    } catch (error) {
      if (pending.workspace === workspace) {
        // Tried again with the next write, but on no timer, which would write in a loop. A newer
        // snapshot has all of this one's changes.
        if (pending === newestMessages) pendingMessageSave = pending;
        noteFailedSave('messages', error);
      }
      throw error;
    } finally {
      messageWritesInFlight -= 1;
      if (pendingMessageSave && pendingMessageSave !== pending) scheduleMessageSave();
    }
  }).catch((err) => console.error('Failed to save messages', err));
};

const scheduleMessageSave = () => {
  if (messageSaveTimer !== undefined || messageWritesInFlight > 0) return;
  messageSaveTimer = setTimeout(flushPendingMessageSave, MESSAGE_PERSIST_DELAY_MS);
};

export const enqueuePersistence = <T,>(write: () => Promise<T>) => {
  // Queue the pending message snapshot first, so it is written before any write that
  // depends on stored messages (for example deleting a thread).
  flushPendingMessageSave();
  return queueWrite(write);
};

/** Writes every chat change that isn't stored yet. `onAdded` is told of one listed for the first time. */
const saveChats = (onAdded?: () => void) => {
  const current = workspace;
  const { chats, storedIds } = current;
  if (!chats.size) return;
  void queueWrite(async () => {
    try {
      let written: (Pick<UnsavedChat, 'chat' | 'hasMessages'> & { entry: UnsavedChat })[] = [];
      let isAdded = false;
      const listed = await updateThreads((stored) => {
        written = [...chats.values()]
          .filter(({ chat }) => !isBusyElsewhere(chat.id))
          .map((entry) => ({ entry, chat: entry.chat, hasMessages: entry.hasMessages }));
        const next = mergeUnsaved(stored, current, isBusyElsewhere);
        isAdded = next.length > stored.length;
        return next;
      });
      current.saves += 1;
      const listedIds = new Set<ThreadId>(listed.map(({ id }) => id));
      written.forEach(({ chat, hasMessages, entry }) => {
        // Forgotten meanwhile, such as a chat whose first prompt was cancelled.
        if (chats.get(chat.id) !== entry) return;
        if (listedIds.has(chat.id)) storedIds.add(chat.id);
        // Changed again meanwhile, it is written again.
        if (entry.chat === chat && entry.hasMessages === hasMessages) chats.delete(chat.id);
      });
      if (current === workspace && !chats.size) noteSaved('chats');
      // The list only re-reads storage when asked.
      if (isAdded) onAdded?.();
    } catch (error) {
      // An empty chat isn't kept, so there is nothing to lose.
      const hasUnsaved = [...chats.values()].some(
        ({ chat, hasMessages }) => hasMessages || storedIds.has(chat.id)
      );
      if (current === workspace && hasUnsaved) noteFailedSave('chats', error);
      throw error;
    }
  }).catch((err) => console.error('Failed to save thread', err));
};

const saveConfig = () => {
  const current = workspace;
  void queueWrite(async () => {
    const { config } = current;
    if (!config) return;
    try {
      // Fails when they can't be read, and is tried again like any save that failed.
      await setConfig({ ...defaultConfig, ...(await getConfig()), ...config });
      current.saves += 1;
      if (current.config !== config) return;
      current.config = null;
      if (current === workspace) noteSaved('settings');
    } catch (error) {
      if (current === workspace) noteFailedSave('settings', error);
      throw error;
    }
  }).catch((err) => console.error('Failed to save config', err));
};

const retryRecords = () => {
  if (getFailedSaves().chats) saveChats();
  if (workspace.config) saveConfig();
};

/** Tries again what couldn't be stored, and resolves once it has. `save-status.ts` says how it went. */
export const retryUnsaved = () => {
  flushPendingMessageSave();
  retryRecords();
  return persistenceQueue.catch(() => undefined);
};

type MetadataChanges = Partial<IThread<enabledModelsType>['metadata']>;

/** Stores new names, pins or projects of chats, along with what couldn't be saved before. */
export const saveChatsMetadata = async (
  getChanges: (chats: IThreads) => ReadonlyMap<ThreadId, MetadataChanges>
) => {
  await enqueuePersistence(async () => {
    let changed: ReadonlyMap<ThreadId, MetadataChanges> = new Map();
    await updateThreads((stored) => {
      const chats = withUnsavedChats(stored);
      changed = getChanges(chats);
      return chats.map((chat) =>
        changed.has(chat.id)
          ? { ...chat, metadata: { ...chat.metadata, ...changed.get(chat.id) } }
          : chat
      );
    });
    // An older name still unsaved would undo this one.
    changed.forEach((changes, id) => {
      const unsaved = workspace.chats.get(id);
      if (!unsaved) return;
      unsaved.metadata = Object.fromEntries(
        Object.entries(unsaved.metadata).filter(([key]) => !(key in changes))
      );
    });
  });
  void retryUnsaved();
};

export const saveChatMetadata = (threadId: ThreadId, changes: MetadataChanges) =>
  saveChatsMetadata(() => new Map([[threadId, changes]]));

const MAX_QUEUE_WAIT_MS = 10_000;

/**
 * Resolves once the writes already queued are done, without flushing the pending message save: for
 * opening a chat, which needs the latest records but not the messages being streamed. It waits no
 * longer than `MAX_QUEUE_WAIT_MS`, since a tab that hangs in the middle of a write holds up the ones
 * here: `withUnsavedChats` has what they hold.
 */
export const waitForQueuedWrites = () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, MAX_QUEUE_WAIT_MS);
  });
  return Promise.race([persistenceQueue.catch(() => undefined), limit]).finally(() =>
    clearTimeout(timer)
  );
};

/** Resolves once every change so far is on disk. Flushes a pending message save first. */
export const waitForPersistence = () => {
  flushPendingMessageSave();
  return persistenceQueue;
};

// Best effort: a write started while the page unloads may not finish, but hiding the tab
// gives the pending snapshot its earliest chance to be written.
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingMessageSave();
  });
  window.addEventListener('pagehide', () => flushPendingMessageSave());
}
onStorageOutdated(waitForPersistence);

// Threads are written immediately. The sidebar re-reads storage on every thread change,
// so a delayed write would show stale names.
export const threadSaveEffect = atomEffect((get, set) => {
  const open = get(threadAtom);
  const thread = open && withOwnModel(open);
  const workspaceReady = get(workspaceReadyAtom);
  // A new chat is kept from its first message, so empty chats never pile up in the list.
  const hasMessages = get(openThreadHasMessagesAtom);
  if (!thread || !workspaceReady) {
    workspace.open = null;
    return;
  }

  // Incognito chats are kept in memory only. Keeping one clears the flag, which moves it to storage.
  if (thread.metadata.incognito) {
    forgetUnsavedChat(thread.id);
    workspace.open = { chat: thread, hasMessages };
    set(incognitoThreadsAtom, (threads) =>
      threads.some(({ id }) => id === thread.id)
        ? threads.map((item) => (item.id === thread.id ? thread : item))
        : hasMessages
          ? [thread, ...threads]
          : threads
    );
    return;
  }
  set(incognitoThreadsAtom, (threads) =>
    threads.some(({ id }) => id === thread.id)
      ? threads.filter(({ id }) => id !== thread.id)
      : threads
  );

  noteChangedChat(thread, hasMessages);
  flushPendingMessageSave();
  saveChats(() => set(refreshThreadsAtom));
});

// An empty new chat is in memory only, so its record is kept for the tab: a reload then keeps
// the model and settings picked for it. From its first message on, storage has it instead.
export const newChatSessionEffect = atomEffect((get) => {
  const thread = get(threadAtom);
  const hasMessages = get(openThreadHasMessagesAtom);
  if (!thread || !get(workspaceReadyAtom)) return;

  noteOpenChat(getActiveWorkspaceAccount(), thread.id, !hasMessages);
  const { incognito, isDemo, fork } = thread.metadata;
  if (hasMessages || incognito || isDemo || fork || wasRemovedHere(thread.id)) {
    forgetNewChat(thread.id);
  } else rememberNewChat(getActiveWorkspaceAccount(), thread);
});

// The tab keeps its waiting prompts so a reload can restore them. Incognito chats end on reload
// and are never written anywhere, so theirs are left out. Not until the chat loader has restored
// what the last page left: until then, writing would wipe it (a page opened on Compare included).
interface LockedChat {
  accountId: string;
  threadId: ThreadId;
  /** Only for a last save: another tab took the chat over. */
  isGivenUp: boolean;
}
/** Chats this tab holds the lock for, as `accountId:threadId`. */
const lockedChats = new Map<string, LockedChat>();
/** Prompts stopped for another tab. */
const givenUpJobs = new WeakSet<ChatJob>();
/** Counts each chat's lets-go, so an older one can't free a lock a newer job still needs. */
const lockReleases = new Map<string, number>();
/** Lets-go of chats whose messages couldn't be saved: another tab would go on from older ones. */
const heldUntilSaved = new Set<() => void>();
const releaseSavedChats = () => {
  const releases = [...heldUntilSaved];
  heldUntilSaved.clear();
  releases.forEach((release) => release());
};

// A chat this tab is sending in (or has prompts waiting in) is locked against other tabs, and
// let go once its prompts have gone and been saved, so the others load a finished chat.
// Incognito chats exist only in this tab and need no lock.
export const chatTabLocksEffect = atomEffect((get) => {
  const busy = new Map<string, LockedChat>();
  [...get(activeChatJobsAtom), ...get(queuedChatJobsAtom)].forEach((job) => {
    if (!job.thread.metadata.incognito) {
      const { accountId, threadId } = job;
      const key = `${accountId}:${threadId}`;
      const isGivenUp = givenUpJobs.has(job) && (busy.get(key)?.isGivenUp ?? true);
      busy.set(key, { accountId, threadId, isGivenUp });
    }
  });
  busy.forEach((chat, key) => {
    const isLocked = lockedChats.has(key);
    lockedChats.set(key, chat);
    if (!isLocked) holdChatLock(chat.accountId, chat.threadId);
  });
  lockedChats.forEach((chat, key) => {
    if (busy.has(key)) return;
    lockedChats.delete(key);
    const release = (lockReleases.get(key) ?? 0) + 1;
    lockReleases.set(key, release);
    const letGo = () => {
      if (lockedChats.has(key) || lockReleases.get(key) !== release) return;
      const isUnsaved = Boolean(getFailedSaves().messages) && hasUnsavedMessages(chat.threadId);
      // The tab that took one over goes on, and what is unsaved here joins it after.
      if (isUnsaved && !chat.isGivenUp) {
        heldUntilSaved.add(letGo);
        return;
      }
      lockReleases.delete(key);
      releaseChatLock(chat.accountId, chat.threadId);
    };
    // After the writes queued so far, including the newest messages.
    void waitForChatLock(chat.accountId, chat.threadId)
      .then(() => enqueuePersistence(async () => undefined))
      .catch(() => undefined)
      .then(letGo);
  });
});

/** Chats that got this tab's messages after another one used them, which it may not know of. */
const unsharedChats = new Set<ThreadId>();

/** Saves such a chat under its lock, which has the tabs that show it load it again. */
const shareChat = async (threadId: ThreadId) => {
  const accountId = getActiveWorkspaceAccount();
  if (!accountId || hasChatLock(accountId, threadId)) return;
  holdChatLock(accountId, threadId);
  await waitForChatLock(accountId, threadId);
  await enqueuePersistence(async () => undefined).catch(() => undefined);
  if (hasChatLock(accountId, threadId) && !hasUnsavedMessages(threadId)) {
    unsharedChats.delete(threadId);
  }
  if (!lockedChats.has(`${accountId}:${threadId}`)) releaseChatLock(accountId, threadId);
};

/**
 * Another tab uses the chat now (it took it over, or was sending in it first): this one stops
 * its reply there and drops the prompts still waiting, which stay as Not sent for the tab using
 * the chat to send. Says whether anything stopped.
 */
export const giveUpChatAtom = atom(null, (get, set, threadId: ThreadId) => {
  // Lets-go still waiting for a save are for the lock this tab lost, not one it takes later.
  lockReleases.forEach((release, key) => {
    if (key.endsWith(`:${threadId}`)) lockReleases.set(key, release + 1);
  });
  lockedChats.forEach((chat, key) => {
    if (chat.threadId !== threadId) return;
    lockedChats.delete(key);
    releaseChatLock(chat.accountId, chat.threadId);
  });
  const stopped = [...get(activeChatJobsAtom), ...get(queuedChatJobsAtom)].filter(
    (job) => job.threadId === threadId
  );
  if (!stopped.length) return false;
  stopped.forEach((job) => givenUpJobs.add(job));
  discardThreadStream(threadId);
  set(
    queuedChatJobsAtom,
    get(queuedChatJobsAtom).filter((job) => job.threadId !== threadId)
  );
  set(resumeChatQueueAtom, threadId);
  const stoppedIds = new Set<string>(
    stopped.flatMap(({ userMessageId, assistantMessageId }) => [userMessageId, assistantMessageId])
  );
  // The other tab saves its own copy of the chat, which may not have them: the reload keeps them.
  set(threadMessagesAtom, {
    ...get(threadMessagesAtom),
    [threadId]: (get(threadMessagesAtom)[threadId] || []).map((message) =>
      stoppedIds.has(message.id)
        ? { ...message, metadata: { ...message.metadata, requestState: 'unsent' as const } }
        : message
    ),
  });
  return true;
});

/** To compare copies: a file never changes, but one copy may hold it and the other its id. */
const describeMessage = (message: IMessage) => {
  const { image_url: picture, ...rest } = message as IMessage & Partial<IImageMessage>;
  return JSON.stringify(
    {
      ...rest,
      picture: picture && [picture.alt, picture.size, Boolean(picture.url || picture.fileId)],
    },
    (key, value: unknown) =>
      ['dataUrl', 'fileId', 'width', 'height'].includes(key) ? undefined : value
  );
};

/**
 * Loads a chat again from storage once another tab is done with it, and lets this tab use it.
 * What that tab left pending ends as it would on a reload: cut off, or not sent.
 */
export const reloadChatFromStorageAtom = atom(null, async (get, set, threadId: ThreadId) => {
  const accountId = getActiveWorkspaceAccount();
  const wasBusy = Boolean(get(chatsBusyElsewhereAtom)[threadId]);
  try {
    const [stored, { chats, storedIds: storedChatIds }] = await Promise.all([
      getMessages([threadId]),
      readRecords(),
    ]);
    // Another account may be loading: its chats are not this one's to change.
    if (getActiveWorkspaceAccount() !== accountId || !get(workspaceReadyAtom)) {
      return { wasOpen: false };
    }
    const messages = stored[threadId];
    // The other tab saved its own copy, which lacks prompts this one never sent (stopped for it,
    // or left Not sent before): they stay, last, so their text isn't lost.
    const storedIds = new Set<string>((messages || []).map(({ id }) => id));
    const { synced } = workspace;
    const current = get(threadMessagesAtom)[threadId] || [];
    const loadAs = (list: IMessage[]) => interruptPendingRequests({ [threadId]: list })[threadId];
    // Messages this tab couldn't save stay too, unless the other tab has changed or removed the
    // copy this one saved before: then that is the newer one.
    const lastSaved = synced.get(threadId)?.list ?? [];
    const savedCopies = new Map<string, string>(
      hasUnsavedMessages(threadId)
        ? loadAs(lastSaved.filter(isPersisted).map(toPersistedMessage)).map((message) => [
            message.id,
            describeMessage(message),
          ])
        : []
    );
    const unsaved = new Map<string, IMessage>(
      (hasUnsavedMessages(threadId) ? current : [])
        .filter((message) => !lastSaved.includes(message))
        .map((message) => [message.id, message])
    );
    const kept = current.filter(({ id, role, type, content, metadata }) => {
      if (storedIds.has(id)) return false;
      const isUnsent = metadata.requestState === 'unsent';
      if (role === 'user' && isUnsent) return true;
      // A reply given up on before its first word is nothing to keep.
      const isEmpty = isUnsent && type === 'text' && !content;
      return unsaved.has(id) && !savedCopies.has(id) && !isEmpty;
    });
    if (messages || kept.length) {
      const loaded = loadAs(messages || []);
      // As stored: the next save leaves it be unless it changes here (the prompts put back do).
      if (messages) {
        synced.set(threadId, { list: loaded, stored: messages });
        chatLoad.waiting.delete(threadId);
        noteLoaded(threadId);
      }
      // It was the other version of messages this replaces, which may hold it already.
      set(forgetPreviousReplyAtom, threadId);
      const withState = (
        message: IMessage,
        requestState: IMessage['metadata']['requestState']
      ): IMessage => ({
        ...message,
        metadata: { ...message.metadata, requestState },
      });
      // Given up on for the other tab, a prompt whose reply had begun was still sent: it is cut off.
      const isBegun = (message?: IMessage) =>
        message?.role === 'assistant' && message.metadata.requestState === 'unsent';
      const next = [
        ...loaded.map((message) => {
          const mine = unsaved.get(message.id);
          if (!mine || savedCopies.get(message.id) !== describeMessage(message)) return message;
          const { requestState } = mine.metadata;
          return requestState === 'unsent' ? withState(mine, message.metadata.requestState) : mine;
        }),
        ...kept.map((message, at) =>
          isBegun(message) || (message.role === 'user' && isBegun(kept[at + 1]))
            ? withState(message, 'interrupted')
            : message
        ),
      ];
      // The same list the save compares with, or an unchanged chat would count as changed here.
      const isAsStored = next.every((message, at) => message === loaded[at]);
      set(threadMessagesAtom, {
        ...get(threadMessagesAtom),
        [threadId]: isAsStored ? loaded : next,
      });
      // Prompts not sent are put back here alone: the tab that has the chat would send them.
      const isNews = ({ id, metadata }: IMessage) =>
        unsaved.has(id) && metadata.requestState !== 'unsent';
      if (next.some((message, at) => message !== loaded[at] && isNews(message))) {
        unsharedChats.add(threadId);
      }
    }
    // Settings changed here while the other tab had it are kept, and saved once it is free.
    const record = chats.find(({ id }) => id === threadId);
    const open = get(threadAtom);
    if (record && open?.id === threadId) {
      if (storedChatIds.has(threadId)) noteStoredChat(threadId);
      set(threadAtom, record);
    }
    set(refreshThreadsAtom);
    return { wasOpen: wasBusy && open?.id === threadId };
  } catch (error) {
    console.error('Failed to load a chat another tab finished', error);
  } finally {
    const { [threadId]: _done, ...rest } = get(chatsBusyElsewhereAtom);
    set(chatsBusyElsewhereAtom, rest);
    saveChats();
    if (unsharedChats.has(threadId)) void shareChat(threadId);
  }
  return { wasOpen: false };
});

export const queuedPromptsSessionEffect = atomEffect((get) => {
  const jobs = get(queuedChatJobsAtom);
  if (!get(workspaceReadyAtom) || !get(chatQueueRestoredAtom)) return;
  const incognitoIds = new Set<string>(get(incognitoThreadsAtom).map(({ id }) => id));
  saveQueuedPrompts(
    getActiveWorkspaceAccount(),
    jobs.filter((job) => !job.thread.metadata.incognito && !incognitoIds.has(job.threadId))
  );
});

/** Files being stored for the draft, or that couldn't be: each is tried once. */
const triedDraftFiles = new WeakSet<ImageAttachment>();

const keepDraftFileAtom = atom(null, async (get, set, file: ImageAttachment) => {
  triedDraftFiles.add(file);
  const accountId = getActiveWorkspaceAccount();
  // In the save queue, so a sweep can't come between the file and the pointer that holds it.
  await enqueuePersistence(async () => {
    if (
      getActiveWorkspaceAccount() !== accountId ||
      get(openIncognitoIdAtom) ||
      !get(composerAttachmentsAtom).includes(file)
    ) {
      triedDraftFiles.delete(file);
      return;
    }
    try {
      const pointer = await storeAttachment(file);
      if (pointer && getActiveWorkspaceAccount() === accountId) {
        set(keptDraftFilesAtom, (kept) => ({ ...kept, [file.id]: pointer }));
        // Put back in the composer after it was sent, it is stored again.
        triedDraftFiles.delete(file);
      }
    } catch (error) {
      // It can still be sent, and a reload says that it is gone.
      console.error('Failed to keep a file of the draft', error);
    }
  }).catch(() => undefined);
});

/** Lets go of draft files, so that they go with the chat they were sent in. */
const releaseDraftFilesAtom = atom(
  null,
  (get, set, { ids, isIncognito }: { ids: string[]; isIncognito: boolean }) => {
    const kept = get(keptDraftFilesAtom);
    set(
      keptDraftFilesAtom,
      Object.fromEntries(Object.entries(kept).filter(([id]) => !ids.includes(id)))
    );
    // One taken out of the composer waits for the next sweep, but incognito leaves no trace.
    if (!isIncognito) return;
    const fileIds = collectFileIds(ids.map((id) => kept[id]));
    void enqueuePersistence(() => removeUnusedFiles(() => get(fileHoldersAtom), fileIds)).catch(
      (error) => console.error('Failed to remove the files of an incognito draft', error)
    );
  }
);

/**
 * Keeps what the composer holds for a reload. Nothing while an incognito chat is open, which must
 * leave no trace.
 */
export const composerDraftSessionEffect = atomEffect((get, set) => {
  const html = get(editorAtom);
  const attachments = get(composerAttachmentsAtom);
  const reading = get(readingFilesAtom);
  const kept = get(keptDraftFilesAtom);
  const isIncognito = get(openIncognitoIdAtom) !== null;
  const waitingIds = new Set(get(waitingFilesAtom).map(({ id }) => id));
  if (!get(workspaceReadyAtom)) return;
  const draftIds = new Set(attachments.map(({ id }) => id));
  const ids = Object.keys(kept).filter(
    (id) => isIncognito || !(draftIds.has(id) || waitingIds.has(id))
  );
  if (ids.length) set(releaseDraftFilesAtom, { ids, isIncognito });
  if (isIncognito) {
    saveComposerDraft(getActiveWorkspaceAccount(), null);
    return;
  }
  const files = attachments.flatMap((file) => (isPointer(file) ? file : (kept[file.id] ?? [])));
  const notStored = attachments.filter((file) => !isPointer(file) && !kept[file.id]);
  saveComposerDraft(getActiveWorkspaceAccount(), {
    html,
    files,
    notKept: [...notStored, ...reading].map(({ name }) => name),
  });
  notStored
    .filter((file) => !triedDraftFiles.has(file))
    .forEach((file) => void set(keepDraftFileAtom, file));
});

/**
 * Clears the composer's text as an account is left, or it would be saved again for whoever comes
 * next. Text typed before signing in stays: it is the same person's. Call it once the workspace is
 * no longer ready.
 */
export const leaveAccountDraftAtom = atom(null, (_get, set, previousAccountId: string | null) => {
  if (previousAccountId === null || previousAccountId === getAnonymousWorkspaceAccount()) return;
  set(editorAtom, '');
});

/**
 * Puts back what this tab's composer held before a reload. Call it as a workspace loads, before it is
 * ready: the draft is saved from then on, and a sweep removes files that nothing holds. Gives what to
 * tell the person when some files are gone.
 */
export const restoreComposerDraftAtom = atom(null, async (get, set) => {
  if (get(workspaceReadyAtom)) return undefined;
  // What is there already is newer.
  if (
    !isEmptyDraft(get(editorAtom)) ||
    get(composerAttachmentsAtom).length ||
    get(readingFilesAtom).length
  ) {
    return undefined;
  }
  const accountId = getActiveWorkspaceAccount();
  const draft = readComposerDraft(accountId);
  if (!draft) return undefined;
  set(editorAtom, draft.html);
  set(composerAttachmentsAtom, draft.files);

  const areHere = await Promise.all(
    draft.files.map(
      ({ fileId = '' }) => isDemoFile(fileId) || hasChatFile(fileId).catch(() => true)
    )
  );
  if (getActiveWorkspaceAccount() !== accountId) return undefined;
  const gone = draft.files.filter((_, at) => !areHere[at]);
  if (gone.length) {
    set(composerAttachmentsAtom, (files) => files.filter((file) => !gone.includes(file)));
  }
  return describeLostFiles([...draft.notKept, ...gone.map(({ name }) => name)]);
});

export const messageSaveEffect = atomEffect((get) => {
  const messagesByThread = get(threadMessagesAtom);
  const workspaceReady = get(workspaceReadyAtom);
  if (!workspaceReady) return;

  // Incognito messages never reach storage. The open chat is checked too, in case its record has
  // not reached incognitoThreadsAtom yet.
  const incognitoIds = new Set<string>(get(incognitoThreadsAtom).map(({ id }) => id));
  const openIncognitoId = get(openIncognitoIdAtom);
  if (openIncognitoId) incognitoIds.add(openIncognitoId);
  // An empty list is left out too, unless its messages were deleted here: an unsaved new chat has
  // nothing to keep.
  const { synced } = workspace;
  const savedMessages = Object.fromEntries(
    Object.entries(messagesByThread).filter(
      ([id, messages]) => (messages.length > 0 || synced.has(id)) && !incognitoIds.has(id)
    )
  );

  // Only record the newest snapshot. The write happens on the timer, a flush, or the next queued write.
  newestMessages = {
    messagesByThread: savedMessages,
    accountId: getActiveWorkspaceAccount(),
    workspace,
    busy: get(chatsBusyElsewhereAtom),
    loads: loadCount,
  };
  pendingMessageSave = newestMessages;
  scheduleMessageSave();
});

// Flags

// export const configCatClientAtom = atom(
//   configcat.getClient(import.meta.env.NEXT_PUBLIC_CONFIGCAT_API_KEY)
// );

// export const identifierAtom = atom('');

// export const flagsAtom = atom(async (get) => {
//   const identifier = get(identifierAtom);

//   if (identifier) {
//     const userObject = new configcat.User(identifier);
//     const client = get(configCatClientAtom);

//     const gpt4Enabled = await client.getValueAsync('enable-GPT-4', false, userObject);

//     const dallE3Enabled = await client.getValueAsync('enable-DALL-E-3', false, userObject);

//     return {
//       gpt4Enabled,
//       dallE3Enabled,
//     };
//   }

//   return null;
// });

// Config

export interface IConfig {
  language: supportedLanguagesType;
  imageSize: ImageSizeType;
  quality: 'standard' | 'hd';
  style: 'vivid' | 'natural';
  /** From before assistants could be saved. Only prompts queued back then still use it. */
  customInstructions: string;
  usesMemories: boolean;
  /** Free models get them only with this on as well. */
  sharesMemoriesWithFreeModels: boolean;
  /** One of the app's languages, `AUTOMATIC` or `DETECT`. Read it through getVoiceInputTag. */
  voiceInputLanguage: string;
  /** A BCP 47 tag, or `AUTOMATIC` for the response language. */
  readAloudLanguage: string;
  /** The id of a voice of this browser, or `AUTOMATIC`. Read it through findVoice: it may be gone. */
  readAloudVoice: string;
  readAloudSpeed: number;
  readAloudPitch: number;
}

export const defaultConfig: IConfig = {
  language: 'en',
  imageSize: '1024x1024',
  quality: 'standard',
  style: 'vivid',
  customInstructions: '',
  usesMemories: true,
  sharesMemoriesWithFreeModels: false,
  voiceInputLanguage: AUTOMATIC,
  readAloudLanguage: AUTOMATIC,
  readAloudVoice: AUTOMATIC,
  readAloudSpeed: 1,
  readAloudPitch: 1,
};

export const configAtom = atom<IConfig>(defaultConfig);

/** The settings as they were loaded, or as `configSaveEffect` last saw them. */
let seenConfig = defaultConfig;

/** Shows loaded settings, with what was changed here since the load began. Only that is saved. */
export const showLoadedConfigAtom = atom(
  null,
  (get, set, { before, loaded }: { before: IConfig; loaded: IConfig }) => {
    seenConfig = loaded;
    set(configAtom, withSettingsChangedSince(before, get(configAtom), loaded));
  }
);

export const configSaveEffect = atomEffect((get) => {
  const config = get(configAtom);
  const workspaceReady = get(workspaceReadyAtom);
  // Not loaded, which a failed read leaves it: saved, it would replace the settings still stored.
  // Seen even while an account is being left, or its settings would count as the next one's.
  if (config === defaultConfig) {
    seenConfig = config;
    return;
  }
  if (!workspaceReady) return;

  const changed = getChangedSettings(seenConfig, config);
  seenConfig = config;
  if (!Object.keys(changed).length) return;
  workspace.config = { ...workspace.config, ...changed };
  flushPendingMessageSave();
  saveConfig();
});

// Assistants

export const assistantsAtom = atom<Assistant[]>([]);

/** The saved assistant the open chat uses. */
export const threadAssistantAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? findAssistant(get(assistantsAtom), thread.settings) : undefined;
});

const ASSISTANTS_CHANNEL = 'polychat-assistants';

/** Has the account's other tabs load its assistants again. */
export const announceAssistants = (accountId = getActiveWorkspaceAccount()) => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(ASSISTANTS_CHANNEL);
  channel.postMessage(accountId);
  channel.close();
};

const changeAssistantsAtom = atom(
  null,
  async (_get, set, change?: (assistants: Assistant[]) => Assistant[]) => {
    const accountId = getActiveWorkspaceAccount();
    const assistants = await updateAssistants(change);
    if (getActiveWorkspaceAccount() === accountId) set(assistantsAtom, assistants);
    if (change) announceAssistants(accountId);
  }
);

/** Never rejects: chats must open even when the assistants can't be read. */
export const loadAssistantsAtom = atom(null, async (get, set) => {
  // As an account's workspace loads, the text this tab had unsaved comes back.
  if (!get(workspaceReadyAtom))
    set(assistantDraftsAtom, readAssistantDrafts(getActiveWorkspaceAccount()));
  try {
    await set(changeAssistantsAtom);
  } catch (error) {
    console.error('Failed to load assistants', error);
  }
});

/** Saves a draft over `id`, or as a new assistant. Rejects when it can't be stored. */
export const saveAssistantAtom = atom(
  null,
  async (_get, set, { draft, id }: { draft: UnsavedAssistant; id?: string }) => {
    const newId = crypto.randomUUID();
    let saved!: Assistant;
    await set(changeAssistantsAtom, (assistants) => {
      const result = saveAssistantDraft(assistants, draft, { id, newId, now: Date.now() });
      saved = result.saved;
      return result.assistants;
    });
    return saved;
  }
);

export const deleteAssistantAtom = atom(null, async (_get, set, id: Assistant['id']) => {
  await set(changeAssistantsAtom, (assistants) => assistants.filter((other) => other.id !== id));
  // The text it was made from goes with it.
  if (id === LEGACY_ASSISTANT_ID)
    set(configAtom, (config) => ({ ...config, customInstructions: '' }));
});

/** Puts a deleted assistant back, under the id its chats still refer to. */
export const restoreAssistantAtom = atom(null, async (_get, set, assistant: Assistant) => {
  let restored!: Assistant;
  await set(changeAssistantsAtom, (assistants) => {
    const result = restoreAssistant(assistants, assistant);
    restored = result.restored;
    return result.assistants;
  });
  return restored;
});

/** Loads the assistants again when another tab changes them. */
export const assistantsSyncEffect = atomEffect((get, set) => {
  if (!get(workspaceReadyAtom) || typeof BroadcastChannel === 'undefined') return;
  const accountId = getActiveWorkspaceAccount();
  const channel = new BroadcastChannel(ASSISTANTS_CHANNEL);
  channel.onmessage = ({ data }) => {
    if (data === accountId && data === getActiveWorkspaceAccount()) {
      void set(loadAssistantsAtom);
    }
  };
  return () => channel.close();
});

// Restored backups

/** Goes up when a backup was restored, for lists that read storage themselves. */
export const restoredCountAtom = atom(0);

/**
 * Loads what a restore put in storage. Chats this tab has loaded stay as they are, since a restore
 * only adds chats; settings and assistants are read again, or a later save would undo them.
 */
export const loadRestoredAtom = atom(null, async (get, set) => {
  const accountId = getActiveWorkspaceAccount();
  const [threads, config] = await enqueuePersistence(() =>
    Promise.all([getThreads(), getConfig()])
  );
  if (getActiveWorkspaceAccount() !== accountId || !get(workspaceReadyAtom)) return;
  // At once, or settings saved meanwhile would be undone.
  if (config) set(configAtom, withUnsavedConfig(config));
  await set(
    loadOtherChatsAtom,
    threads.map(({ id }) => id)
  );
  if (getActiveWorkspaceAccount() !== accountId || !get(workspaceReadyAtom)) return;
  await set(loadAssistantsAtom);
  set(refreshThreadsAtom);
  set(restoredCountAtom, (count) => count + 1);
});

const RESTORE_CHANNEL = 'polychat-restore';
/** A tab hears its own message, having loaded the restore already. */
const tabId = `${Math.random()}`;

/** Has the account's other tabs load what this one restored. */
export const announceRestore = (accountId = getActiveWorkspaceAccount()) => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(RESTORE_CHANNEL);
  channel.postMessage({ accountId, tabId });
  channel.close();
};

export const restoreSyncEffect = atomEffect((get, set) => {
  if (!get(workspaceReadyAtom) || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(RESTORE_CHANNEL);
  channel.onmessage = ({ data }) => {
    if (data?.tabId === tabId || data?.accountId !== getActiveWorkspaceAccount()) return;
    set(loadRestoredAtom).catch((error) => console.error('Failed to load a restore', error));
  };
  return () => channel.close();
});

/** The assistant being written: a new one, or `id`. From a chat, saving a new one uses it there. */
export interface AssistantForm {
  id?: Assistant['id'];
  threadId?: ThreadId;
  /** Set when a press asked for the form, which then takes focus. */
  focus?: boolean;
}

export const assistantFormAtom = atom<AssistantForm | null>(null);
/** Unsaved text per assistant ('' for a new one). Kept in the tab, so a reload doesn't lose it. */
export const assistantDraftsAtom = atom<AssistantDrafts>({});

export const assistantDraftsSessionEffect = atomEffect((get) => {
  const drafts = get(assistantDraftsAtom);
  if (get(workspaceReadyAtom)) saveAssistantDrafts(getActiveWorkspaceAccount(), drafts);
});

/** What happened to a chat's model when its assistant was picked. */
export interface AssistantNotice {
  text: string;
  /** Offers to add this provider's key. */
  provider?: modelProviderType;
}

export const assistantNoticeAtom = atom<
  (AssistantNotice & { threadId: ThreadId; assistantId?: string; model: string }) | null
>(null);

/** The notice about the open chat, while it still has the assistant and model it is about. */
export const threadAssistantNoticeAtom = atom((get) => {
  const notice = get(assistantNoticeAtom);
  const thread = get(threadAtom);
  return notice &&
    notice.threadId === thread?.id &&
    notice.assistantId === thread.settings.assistant?.id &&
    notice.model === thread.settings.model
    ? notice
    : null;
});

/** Forgets one account's assistants before another's load, or once everything is deleted. */
export const resetAssistantsAtom = atom(null, (_get, set) => {
  set(assistantsAtom, []);
  set(assistantFormAtom, null);
  set(assistantDraftsAtom, {});
  set(assistantNoticeAtom, null);
});
