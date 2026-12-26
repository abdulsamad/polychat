import { z } from 'zod';
import { getDefaultModelConfig, type enabledModelsType } from 'utils';

import {
  enqueuePersistence,
  fileHoldersAtom,
  getDefaultThread,
  incognitoThreadsAtom,
  interruptPendingRequests,
  leftEmptyChatsAtom,
  restoringFileIdsAtom,
  threadAtom,
  withUnsavedChats,
  type IThreads,
  type IMessage,
  type IMessageCommons,
  type IThread,
  type IThreadFork,
  type IThreadSettings,
} from '@/store';
import {
  collectFileIds,
  getMessages,
  getThreads,
  hashFile,
  readChatFile,
  removeUnusedFiles,
  saveChatFile,
  THREAD_VERSION,
  updateThreadsWithMessages,
} from '@/utils/lforage';
import { isFileId, storeFiles } from '@/utils/stored-files';
import { MAX_FORK_DEPTH } from '@/utils/thread-forks';
import {
  messageSchema,
  optional,
  readMessage,
  readSettings,
  settingsSchema,
} from '@/utils/thread-import';

import {
  defineSection,
  deriveId,
  describeFailure,
  exact,
  idSchema,
  isStoredMedia,
  oneOf,
  plural,
  timeSchema,
  withoutUndefined,
  type Loss,
  type StoredMedia,
} from './section';

type Thread = IThread<enabledModelsType>;
type Metadata = Thread['metadata'];

interface ChatItem {
  thread: Thread;
  messages: IMessage[];
  /** What of it could not be used. */
  lost: Loss[];
}

/** A chat comes after its files, so it is only ever added with them stored. */
type Item = StoredMedia | ChatItem;
const isChat = (item: object): item is ChatItem => !isStoredMedia(item);

/** Decided on restore, or about the example chats, which a backup leaves out. */
type ResetMetadata = 'status' | 'isDemo' | 'demoVersion' | 'demoKeyModel' | 'incognito';

const threadSchema = z.object({
  id: idSchema,
  settings: settingsSchema,
  metadata: exact<Omit<Metadata, ResetMetadata>>({
    name: z.string(),
    nameSource: oneOf<Metadata['nameSource']>({ default: true, prompt: true, custom: true }).catch(
      'custom'
    ),
    timestamp: timeSchema,
    version: z.number().int().catch(THREAD_VERSION),
    fork: optional(
      exact<IThreadFork>({
        rootId: idSchema,
        parentId: idSchema,
        sourceId: idSchema,
        messageId: idSchema,
        depth: z.number().int().min(1).max(MAX_FORK_DEPTH),
      })
    ),
    pinned: optional(z.boolean()),
  }),
});

/** What an imported message is given anew and a restored one keeps. */
const keptSchema = z.object({
  id: idSchema,
  metadata: z.object({
    timestamp: timeSchema,
    // Sent again with it, a prompt gets the video it may already have paid for.
    videoKey: optional(z.string().max(200)),
  }),
});

// Fails the typecheck when a chat or message gains a field the schemas above and in
// `thread-import.ts` don't read, which a restore would otherwise drop without a word.
type KeysOfAny<T> = T extends unknown ? keyof T : never;
type Unread<Stored, Read> = Exclude<KeysOfAny<Stored>, Read>;
type OnlyWhileStreaming = 'pendingImages' | 'webActivity' | 'pythonProgress';
const everyFieldIsRead: [
  Unread<IMessage, keyof z.infer<typeof messageSchema> | 'id' | OnlyWhileStreaming>,
  Unread<IMessageCommons['metadata'], keyof z.infer<typeof messageSchema>['metadata'] | 'videoKey'>,
  Unread<IThreadSettings<enabledModelsType>, KnownKeys<z.infer<typeof settingsSchema>>>,
  // The queue is always stored empty.
  Unread<Thread, keyof z.infer<typeof threadSchema> | 'queue'>,
  // `settingsSchema` takes any model setting by name, but only these kinds of value.
  Exclude<
    NonNullable<IThreadSettings<enabledModelsType>['modelConfig']>[keyof NonNullable<
      IThreadSettings<enabledModelsType>['modelConfig']
    >],
    string | number | boolean | null | undefined
  >,
] extends [never, never, never, never, never]
  ? true
  : false = true;
void everyFieldIsRead;
/** The named keys of an object type that also takes any other. */
type KnownKeys<T> = keyof { [K in keyof T as string extends K ? never : K]: T[K] };

/** The parts of a message that are dropped one by one when they don't fit, and what one is. */
const messageParts = [
  ['imageAttachments', 'file'],
  ['fileAttachments', 'file'],
  ['pythonRuns', 'Python run'],
] as const;

const parseChat = (value: unknown): ChatItem | null => {
  const parsed = z
    .object({
      thread: threadSchema,
      messages: z.array(z.unknown()),
      /** How many of its files this browser didn't have when it was backed up. */
      missingFiles: optional(z.number().int().positive()),
    })
    .safeParse(value);
  if (!parsed.success) return null;
  const { thread, messages, missingFiles } = parsed.data;
  const lost: Loss[] = missingFiles ? [{ count: missingFiles, what: 'file' }] : [];
  const ids = new Set<string>();
  const readable = messages.flatMap((message): IMessage[] => {
    const kept = keptSchema.safeParse(message);
    const rest = messageSchema.safeParse(message);
    if (!kept.success || !rest.success || ids.has(kept.data.id)) {
      lost.push({ count: 1, what: 'message' });
      return [];
    }
    const { id, metadata } = kept.data;
    ids.add(id);
    for (const [part, what] of messageParts) {
      const given = (message as Record<string, unknown>)[part];
      const count = (Array.isArray(given) ? given.length : 0) - (rest.data[part]?.length ?? 0);
      if (count) lost.push({ count, what });
    }
    const read = readMessage(rest.data, () => id);
    return [{ ...read, metadata: { ...read.metadata, videoKey: metadata.videoKey } }];
  });
  if (!readable.length) return null;

  const base = getDefaultThread();
  const settings = { ...base.settings, ...readSettings(thread.settings) };
  return withoutUndefined({
    thread: {
      ...base,
      id: thread.id as Thread['id'],
      settings: {
        ...settings,
        modelConfig: { ...getDefaultModelConfig(settings.model), ...settings.modelConfig },
      } as Thread['settings'],
      metadata: {
        ...thread.metadata,
        version: Math.min(thread.metadata.version, THREAD_VERSION),
        status: 'idle' as const,
      },
    },
    messages: interruptPendingRequests({ chat: readable }).chat,
    lost,
  });
};

/**
 * Whether the chat here has everything the one in the file does, such as when it went on since. A
 * reply that was still arriving when the backup was made is all in the finished one here.
 */
const hasAllOf = (here: readonly IMessage[] = [], messages: readonly IMessage[]) => {
  const contents = new Map<string, string>(here.map(({ id, content }) => [id, content]));
  return messages.every(({ id, content }) => contents.get(id)?.startsWith(content));
};

/** Puts each chat before the first older one, leaving the others in the order they are in. */
const mergeByDate = (stored: readonly Thread[], added: readonly Thread[]) => {
  const merged = [...stored];
  for (const thread of added) {
    const at = merged.findIndex(
      ({ metadata }) => metadata.isDemo || metadata.timestamp < thread.metadata.timestamp
    );
    merged.splice(at === -1 ? merged.length : at, 0, thread);
  }
  return merged;
};

/**
 * A chat here is never changed. One that has everything in the file's copy stays as it is;
 * otherwise the file's comes in beside it as "<name> (restored)".
 */
export const chatsSection = defineSection<Item>({
  label: 'Chats',
  // 2: pictures and text files come apart from their messages. The app before can't show those, and
  // messages of version 1 have them inside, as `storeFiles` takes them.
  version: 2,
  describe: plural('chat'),
  marksCopies: true,
  read: async function* () {
    const [threads, messages] = await enqueuePersistence(() =>
      Promise.all([getThreads(), getMessages()])
    );
    const written = new Set<string>();
    for (const thread of threads) {
      const { isDemo, incognito } = thread.metadata;
      const own = messages[thread.id];
      if (isDemo || incognito || !own?.length) continue;
      let missingFiles = 0;
      for (const fileId of collectFileIds(own)) {
        if (written.has(fileId)) continue;
        const blob = await readChatFile(fileId);
        if (blob) {
          written.add(fileId);
          yield { key: fileId, blob };
        } else missingFiles += 1;
      }
      yield { thread, messages: own, ...(missingFiles && { missingFiles }) };
    }
  },
  isCounted: isChat,
  parse: (value) => {
    if (!isStoredMedia(value)) return parseChat(value);
    return isFileId(value.key) ? value : null;
  },
  getLost: (item) => (isChat(item) ? item.lost : []),
  createRestorer: ({ store, write }) => {
    /** Files that are in the backup and couldn't be stored: their chats stay out. */
    const unsaved = new Set<string>();
    let fileNote: string | undefined;

    /** False when it is damaged. */
    const addFile = async ({ key, blob }: StoredMedia) => {
      if ((await hashFile(blob)) !== key) return false;
      // Also one that is here: the only chat with it may be deleted meanwhile.
      store.set(restoringFileIdsAtom, (ids) => [...ids, key]);
      try {
        let result = 'failed';
        await write(async () => {
          result = await saveChatFile(key, blob);
        });
        if (result === 'full') throw new DOMException('No room', 'QuotaExceededError');
        if (result !== 'saved') throw new Error("A file couldn't be saved");
      } catch (error) {
        console.error('Failed to restore a file', error);
        unsaved.add(key);
        fileNote = describeFailure(error);
      }
      return true;
    };

    const addChats = (items: ChatItem[]) =>
      write(async () => {
        const added = new Map<string, ChatItem>();
        let kept = 0;
        let copied = 0;
        let different = 0;
        // Chats of this tab that storage doesn't have, whose ids are taken all the same.
        const open = store.get(threadAtom);
        const inMemory = [
          ...store.get(incognitoThreadsAtom),
          ...store.get(leftEmptyChatsAtom),
          ...withUnsavedChats([]),
          ...(open ? [open] : []),
        ];
        // Before the transaction, which nothing else may be awaited in.
        const copyIds = new Map<ChatItem, string>();
        for (const item of items) {
          const contents = item.messages.flatMap(({ id, content }) => [id, content]);
          copyIds.set(item, await deriveId(item.thread.id, ...contents));
        }
        const files = await storeFiles(
          Object.fromEntries(items.map(({ messages }, index) => [index, messages]))
        );
        if (files.error) throw files.error;

        const choose = (storedIds: ReadonlySet<string>, stored: Record<string, IMessage[]>) => {
          const unstoredIds = new Set<string>(
            inMemory.map(({ id }) => id).filter((id) => !storedIds.has(id))
          );
          const messagesHere = (id: string) => added.get(id)?.messages ?? stored[id];
          const isFree = (id: string) => !storedIds.has(id) && !added.has(id);
          for (const item of items) {
            const { thread } = item;
            const here = messagesHere(thread.id);
            // Messages may be stored without their chat, and then have to be of the same one.
            const canTakeId =
              isFree(thread.id) &&
              !unstoredIds.has(thread.id) &&
              (!here?.length || hasAllOf(here, item.messages));
            if (canTakeId) {
              added.set(thread.id, item);
              continue;
            }
            if (!isFree(thread.id) && hasAllOf(here, item.messages)) {
              kept += 1;
              continue;
            }
            const copyId = copyIds.get(item)!;
            if (!isFree(copyId)) {
              kept += 1;
              if (!hasAllOf(messagesHere(copyId), item.messages)) different += 1;
              continue;
            }
            const { pinned: _pinned, ...metadata } = thread.metadata;
            added.set(copyId, {
              ...item,
              thread: {
                ...thread,
                id: copyId as Thread['id'],
                metadata: {
                  ...metadata,
                  name: `${metadata.name} (restored)`,
                  nameSource: 'custom',
                },
              },
            });
            copied += 1;
          }
        };

        const stored = new Map(items.map(({ messages }, index) => [messages, files.stored[index]]));
        await updateThreadsWithMessages(
          (here) => {
            choose(new Set<string>(here.chats.map(({ id }) => id)), here.messages);
            const isKept = (id: string) => Boolean(here.messages[id]?.length);
            return {
              chats: added.size
                ? mergeByDate(
                    here.chats,
                    [...added.values()].map(({ thread }) => thread)
                  )
                : here.chats,
              messages: Object.fromEntries(
                [...added]
                  .filter(([id]) => !isKept(id))
                  .map(([id, { messages }]) => [id, stored.get(messages)!])
              ),
            };
          },
          {
            read: [...new Set([...items.map(({ thread }) => thread.id), ...copyIds.values()])],
            fileIds: new Set(Object.values(files.fileIds).flatMap((ids) => [...ids])),
          }
        );
        return {
          added: added.size,
          copied,
          kept,
          different,
          lost: [...added.values()].flatMap(({ lost }) => lost),
        };
      });

    return {
      add: async (items) => {
        const damaged: Loss[] = [];
        for (const item of items) {
          if (isChat(item)) continue;
          if (!(await addFile(item))) damaged.push({ count: 1, what: 'file' });
        }
        const chats = items.filter(isChat);
        const fitting = chats.filter(({ messages }) =>
          [...collectFileIds(messages)].every((fileId) => !unsaved.has(fileId))
        );
        const outcome = fitting.length ? await addChats(fitting) : { added: 0, kept: 0, lost: [] };
        const failed = chats.length - fitting.length;
        return {
          ...outcome,
          failed,
          lost: [...damaged, ...outcome.lost],
          ...(failed && { note: fileNote }),
        };
      },
      // Files whose chat didn't make it in go again.
      finish: async () => {
        const files = new Set(store.get(restoringFileIdsAtom));
        store.set(restoringFileIdsAtom, []);
        await write(() => removeUnusedFiles(() => store.get(fileHoldersAtom), files));
      },
    };
  },
});
