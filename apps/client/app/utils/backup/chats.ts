import { z } from 'zod';
import { getDefaultModelConfig, type enabledModelsType } from 'utils';

import {
  enqueuePersistence,
  getDefaultThread,
  incognitoThreadsAtom,
  interruptPendingRequests,
  leftEmptyChatsAtom,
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
  getMessages,
  getThreads,
  THREAD_VERSION,
  updateMessages,
  updateThreads,
} from '@/utils/lforage';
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
  exact,
  idSchema,
  oneOf,
  plural,
  timeSchema,
  withoutUndefined,
  type Loss,
} from './section';

type Thread = IThread<enabledModelsType>;
type Metadata = Thread['metadata'];

interface ChatItem {
  thread: Thread;
  messages: IMessage[];
  /** What of it could not be used. */
  lost: Loss[];
}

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
    .object({ thread: threadSchema, messages: z.array(z.unknown()) })
    .safeParse(value);
  if (!parsed.success) return null;
  const { thread, messages } = parsed.data;
  const lost: Loss[] = [];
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
export const chatsSection = defineSection<ChatItem>({
  label: 'Chats',
  version: 1,
  describe: plural('chat'),
  marksCopies: true,
  read: async function* () {
    const [threads, messages] = await enqueuePersistence(() =>
      Promise.all([getThreads(), getMessages()])
    );
    for (const thread of threads ?? []) {
      const { isDemo, incognito } = thread.metadata;
      const own = messages?.[thread.id];
      if (!isDemo && !incognito && own?.length) yield { thread, messages: own };
    }
  },
  parse: parseChat,
  getLost: ({ lost }) => lost,
  createRestorer: ({ store, write }) => ({
    add: (items) =>
      write(async () => {
        const added = new Map<string, ChatItem>();
        const listed: string[] = [];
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

        const choose = async (storedIds: ReadonlySet<string>) => {
          const messages = await getMessages();
          const unstoredIds = new Set<string>(
            inMemory.map(({ id }) => id).filter((id) => !storedIds.has(id))
          );
          const messagesHere = (id: string) => added.get(id)?.messages ?? messages?.[id];
          const isFree = (id: string) => !storedIds.has(id) && !added.has(id);
          for (const item of items) {
            const { thread } = item;
            const here = messagesHere(thread.id);
            // Messages without a chat are what a restore that was cut short left: it goes on here.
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
            const copyId = await deriveId(
              thread.id,
              ...item.messages.flatMap(({ id, content }) => [id, content])
            );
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

        // The list's lock is held throughout, so no tab can save a chat or remove one in between.
        const change = async (stored: IThreads) => {
          await choose(new Set<string>(stored.map(({ id }) => id)));
          if (!added.size) return stored;
          // Messages first: a chat listed without them would look emptied.
          await updateMessages((current) => {
            const next = { ...current };
            for (const [id, chat] of added) {
              if (next[id]?.length) continue;
              next[id] = chat.messages;
              listed.push(id);
            }
            return next;
          });
          return mergeByDate(
            stored,
            [...added.values()].map(({ thread }) => thread)
          );
        };
        await updateThreads(change, async () => {
          if (!listed.length) return;
          const undone = new Set(listed);
          await updateMessages((current) =>
            Object.fromEntries(Object.entries(current).filter(([id]) => !undone.has(id)))
          ).catch((undoError) => console.error('Failed to undo restored chats', undoError));
        });
        return {
          added: added.size,
          copied,
          kept,
          different,
          lost: [...added.values()].flatMap(({ lost }) => lost),
        };
      }),
  }),
});
