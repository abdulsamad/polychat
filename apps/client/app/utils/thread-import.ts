import { z } from 'zod';
import {
  defaultModel,
  MAX_PICTURE_RATIO,
  modelProviders,
  requestActions,
  projectSearchProblems,
  supportedModels,
  webProblems,
  type ChatCitation,
  type ChatSource,
  type FoundImage,
  type ImageAttachment,
  type ProjectCitation,
  type ProjectSource,
  type ReplyProjectSearch,
} from 'utils';

import type {
  IImageMessage,
  IMessage,
  IMessageCommons,
  IMessageUsage,
  IThreadFork,
  IThreadSettings,
  IThreads,
  IVideoMessage,
} from '@/store';
import { MAX_ASSISTANT_NAME, type AssistantRef } from '@/utils/assistants';
import { exact, oneOf, text } from '@/utils/backup/section';
import { CONTEXT_MESSAGE_LIMITS } from '@/utils/chat-context';
import { MAX_EDITED_PICTURES, MAX_PICTURE_DESCRIPTION } from '@/utils/chat-pictures';
import { pythonRunSchema } from '@/utils/python/results';
import { decodeDataUrl, isBase64Url } from '@/utils/data-url';
import type { ReplyCost } from '@/utils/reply-cost';
import type { SavedReplyRequest } from '@/utils/reply-requests';
import { isFileId } from '@/utils/stored-files';
import { relinkForks } from '@/utils/thread-forks';

/**
 * Reads a chat exported as JSON (`makeThreadJson`: `{ thread, messages, forks? }`) back in as a new,
 * standalone chat, with the forks that came along under it. The file comes from anywhere, so it is checked like any outside input: links
 * that could run script are refused, and settings this version doesn't know fall back to defaults.
 * Run `utils/thread-import.test.ts` (see its header) after changing it.
 */

/** In MB. On a computer it holds a chat with one file at the size limit, a third larger as text. */
export const MAX_IMPORT_MB = 150;
export const MAX_TOUCH_IMPORT_MB = 50;

/** Far more than anyone makes of one chat. A small file could otherwise fill the sidebar for good. */
export const MAX_IMPORT_FORKS = 500;

/**
 * How much forks may copy in all, files aside, since those are stored once. A message is only named
 * where it is copied, so without this a small file could unpack into more than a browser can hold.
 */
export const MAX_COPIED_CHARS = MAX_IMPORT_MB * 1024 * 1024;

/** One that is no file after all stays in each message, as `storeFiles` leaves it. */
const withoutFile = (url: string) => {
  if (!isBase64Url(url)) return url;
  try {
    decodeDataUrl(url);
    return '';
  } catch {
    return url;
  }
};

interface WithFiles {
  image_url?: { url: string };
  imageAttachments?: { dataUrl: string }[];
  fileAttachments?: { dataUrl: string }[];
}

/** What one more copy of a message adds: all but the files that are stored once. */
export const getCopiedChars = (message: WithFiles) => {
  const withoutFiles = (files?: { dataUrl: string }[]) =>
    files?.map((file) => ({ ...file, dataUrl: withoutFile(file.dataUrl) }));
  const { image_url, imageAttachments, fileAttachments } = message;
  return JSON.stringify({
    ...message,
    image_url: image_url && { ...image_url, url: withoutFile(image_url.url) },
    imageAttachments: withoutFiles(imageAttachments),
    fileAttachments: withoutFiles(fileAttachments),
  }).length;
};

/** The most a reply can find itself: 3 searches of 10. They load as the chat opens. */
const MAX_FOUND_IMAGES = 30;

/** Far more than anyone allows a reply, which asks again after every ten. */
const MAX_PYTHON_RUNS = 500;

/** Far more than a reply makes: each run of Python is one, and so is each picture. */
const MAX_REQUESTS = 1000;

/** A chat a file holds, before it gets a record of its own. */
export interface ThreadImport {
  /** New, as are its messages' ids: the file may be imported twice. */
  id: IThreads[number]['id'];
  name: string;
  settings: Partial<IThreadSettings<string>>;
  /** The export's record version, so reading it migrates old settings like any stored chat. */
  version?: number;
  messages: IMessage[];
}

export interface ForkImport extends ThreadImport {
  fork: IThreadFork;
}

export type ThreadImportResult =
  { ok: true; chat: ThreadImport; forks: ForkImport[] } | { ok: false; reason: string };

const isWebUrl = (url: string) => /^https?:\/\//i.test(url.trim());
// The app's own files, as the example chats use (/demo/...), but not another site's (//host).
const isSitePath = (url: string) => /^\/(?!\/)/.test(url);
// Media is shown and downloaded from these: a javascript: link would run when clicked.
export const isMediaUrl = (url: string) =>
  url === '' ||
  isSitePath(url) ||
  /^(https?:\/\/|data:(image\/(?!svg)|video\/)|blob:)/i.test(url.trim());

const mediaUrl = z.string().refine(isMediaUrl);
/** A field the chat can do without: one that doesn't fit is dropped, not the whole file. */
export const optional = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/** A list the chat can do without. Items that don't fit are dropped one by one. */
export const each = <T>(item: z.ZodType<T>, max = Infinity) =>
  optional(
    z.array(z.unknown()).transform((values) => {
      const read = values.flatMap((value) => {
        const result = item.safeParse(value);
        return result.success ? [result.data] : [];
      });
      return values.length && !read.length ? undefined : read.slice(0, max);
    })
  );

/** Drops the fields left undefined, so the stored message has only what the file gave. */
const compact = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** Up to what browsers can draw. */
const side = optional(z.number().int().min(1).max(32_767));
const getSize = (width?: number, height?: number) =>
  width && height && Math.max(width / height, height / width) <= MAX_PICTURE_RATIO
    ? { width, height }
    : {};

type Metadata = IMessageCommons['metadata'];
type Video = IVideoMessage['video_url'];

// Only the fields listed are kept: anything else in the file never reaches the components that
// render a message, so a crafted field can't break the chat when it opens. With `exact`, a field
// added to one of these types and not here fails the typecheck, or imports and backups would drop it.
const attachment = exact<ImageAttachment>({
  id: z.string(),
  name: z.string(),
  mediaType: text<ImageAttachment['mediaType']>(),
  size: z.number(),
  dataUrl: z
    .string()
    .refine(
      (url) =>
        !url ||
        isSitePath(url) ||
        /^data:[\w.+-]+\/[\w.+-]+(?:;[\w.+-]+=[\w.+-]+)*;base64,/i.test(url)
    ),
  fileId: optional(z.string().refine(isFileId)),
  width: side,
  height: side,
  description: optional(z.string().transform((text) => text.slice(0, MAX_PICTURE_DESCRIPTION))),
  madeFrom: each(z.string().min(1).max(200), MAX_EDITED_PICTURES),
  editOf: optional(z.string().min(1).max(200)),
})
  // A backup has the file beside the chat. An export has it in the chat, unless it was gone.
  .refine((file) => file.dataUrl || file.fileId)
  .transform(({ fileId, width, height, ...file }) =>
    file.dataUrl ? file : { ...file, fileId, ...getSize(width, height) }
  );

const count = optional(z.number().finite().nonnegative());

export const imageSchema = exact<IImageMessage['image_url']>({
  url: mediaUrl,
  alt: z.string().catch(''),
  size: z.string().catch(''),
  fileId: optional(z.string().refine(isFileId)),
  // It is drawn as this type, so never as an SVG.
  mediaType: optional(z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])),
  bytes: count,
  width: side,
  height: side,
}).transform(
  ({ fileId, mediaType, bytes, width, height, ...picture }): IImageMessage['image_url'] =>
    !picture.url && fileId
      ? compact({ ...picture, fileId, mediaType, bytes, ...getSize(width, height) })
      : picture
);

export const videoSchema = exact<Video>({
  url: mediaUrl,
  mediaType: z.string().catch('video/mp4'),
  size: z.number().catch(0),
  sourceUrl: optional(mediaUrl),
  thumbnail: optional(mediaUrl),
  width: optional(z.number().positive()),
  height: optional(z.number().positive()),
  status: optional(
    oneOf<NonNullable<Video['status']>>({
      generating: true,
      ready: true,
      expired: true,
      failed: true,
    })
  ),
  expiresAt: optional(z.number()),
  jobId: optional(z.string()),
  jobStatus: optional(
    oneOf<NonNullable<Video['jobStatus']>>({ pending: true, in_progress: true, completed: true })
  ),
  startedAt: optional(z.number()),
  error: optional(z.string()),
  terminal: optional(z.boolean()),
  cost: optional(z.number()),
});

const costSchema = exact<ReplyCost>({
  usd: z.number().finite().nonnegative(),
  isEstimate: optional(z.literal(true)),
});

const requestSchema = exact<SavedReplyRequest>({
  actions: z.array(z.enum(requestActions)).max(requestActions.length),
  model: optional(z.string().max(300)),
  id: optional(z.string().max(300)),
  inputTokens: count,
  outputTokens: count,
  cachedInputTokens: count,
  reasoningTokens: count,
  cost: optional(costSchema),
  answerMs: count,
});

/** An id in this browser. It only ever finds something by being equal to one. */
const localId = z.string().min(1).max(200);

const projectSearchSchema = exact<ReplyProjectSearch>({
  queries: z.array(z.string()),
  sources: each(
    exact<ProjectSource>({
      mark: z.string().regex(/^S\d{1,3}$/),
      title: z.string(),
      chatId: optional(localId),
      messageId: optional(localId),
      date: optional(z.number().min(0).max(8.64e15)),
      fileKey: optional(z.string().refine(isFileId)),
      page: optional(z.number().int().positive()),
      quote: optional(z.object({ before: z.string(), match: z.string(), after: z.string() })),
    })
  ),
  citations: each(exact<ProjectCitation>({ mark: z.string(), at: z.number().int().nonnegative() })),
  problem: optional(z.enum(projectSearchProblems)),
});

export const messageSchema = z
  .object({
    role: oneOf<IMessage['role']>({ user: true, assistant: true }),
    type: oneOf<IMessage['type']>({ text: true, image_url: true, video_url: true }).default('text'),
    content: z.string(),
    reasoning: optional(z.string()),
    imageAttachments: each(attachment),
    fileAttachments: each(attachment),
    sources: each(exact<ChatSource>({ url: z.string(), title: optional(z.string()) })),
    foundImages: each(
      exact<FoundImage>({
        url: z.string(),
        pageUrl: z.string(),
        title: optional(z.string()),
        query: z.string().catch(''),
      })
    ),
    pythonRuns: each(pythonRunSchema, MAX_PYTHON_RUNS),
    searchQueries: each(z.string()),
    firecrawlQueries: each(z.string()),
    citations: each(exact<ChatCitation>({ url: z.string(), start: z.number(), end: z.number() })),
    unreadLinks: each(z.string()),
    searchService: optional(
      oneOf<NonNullable<IMessageCommons['searchService']>>({ firecrawl: true })
    ),
    webProblem: optional(z.enum(webProblems)),
    arePicturesLeftOut: optional(z.literal(true)),
    wereRefused: optional(z.literal(true)),
    isLeftOut: optional(z.literal(true)),
    projectSearch: optional(projectSearchSchema),
    image_url: imageSchema.optional(),
    video_url: videoSchema.optional(),
    metadata: z.object({
      timestamp: z.number(),
      model: z.string().min(1),
      profile: z.string().nullable().catch(null),
      assistantName: optional(z.string().max(MAX_ASSISTANT_NAME)),
      hadProjectInstructions: optional(z.literal(true)),
      hadProjectFiles: optional(z.literal(true)),
      hadProjectSearch: optional(z.literal(true)),
      hadMemories: optional(z.literal(true)),
      usage: optional(
        exact<IMessageUsage>({
          inputTokens: count,
          outputTokens: count,
          totalTokens: count,
          reasoningTokens: count,
          cachedInputTokens: count,
        })
      ),
      firstInputTokens: count,
      imageUsageUnreported: optional(z.boolean()),
      cost: optional(costSchema),
      requests: each(requestSchema, MAX_REQUESTS),
      firecrawlCredits: count,
      finishReason: optional(z.string()),
      cancelled: optional(z.boolean()),
      responseId: optional(z.string()),
      responseModelId: optional(z.string()),
      responseTimestamp: optional(z.string()),
      requestId: optional(z.string()),
      requestState: optional(
        oneOf<NonNullable<Metadata['requestState']>>({
          queued: true,
          streaming: true,
          failed: true,
          interrupted: true,
          unsent: true,
        })
      ),
      emptyResponse: optional(z.boolean()),
      reasoningComplete: optional(z.boolean()),
      timing: optional(
        exact<NonNullable<Metadata['timing']>>({
          ttftMs: count,
          totalMs: z.number().finite().nonnegative(),
          thinkingMs: count,
          toolsMs: count,
          writingMs: count,
        })
      ),
    }),
  })
  // A picture or video message is nothing without its media.
  .refine(({ type, image_url, video_url }) =>
    type === 'image_url' ? Boolean(image_url) : type === 'video_url' ? Boolean(video_url) : true
  );

export const settingsSchema = z.looseObject({
  model: z.string().catch(''),
  modelProvider: optional(z.enum(modelProviders)),
  modelType: optional(
    oneOf<NonNullable<IThreadSettings<string>['modelType']>>({
      text: true,
      image: true,
      video: true,
    })
  ),
  profile: optional(z.string()),
  assistant: optional(
    exact<AssistantRef>({ id: z.string(), name: z.string().max(MAX_ASSISTANT_NAME) })
  ),
  conversationContextMode: optional(
    oneOf<NonNullable<IThreadSettings<string>['conversationContextMode']>>({
      'single-turn': true,
      'multi-turn': true,
    })
  ),
  contextMessageLimit: optional(z.union(CONTEXT_MESSAGE_LIMITS.map((limit) => z.literal(limit)))),
  isTextToSpeechEnabled: optional(z.boolean()),
  showDetailedUsage: optional(z.boolean()),
  modelConfig: optional(
    z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()]))
  ),
});

const chatExport = z.object({
  thread: z.looseObject({
    id: optional(z.string()),
    settings: settingsSchema,
    metadata: z.looseObject({
      name: z.string(),
      version: optional(z.number()),
      fork: optional(
        z.object({ parentId: z.string(), sourceId: z.string(), messageId: z.string() })
      ),
    }),
  }),
  messages: z.array(messageSchema),
});
// A message the file has already is only its id.
const forkExport = chatExport.extend({ messages: z.array(z.union([z.string(), messageSchema])) });
const fileSchema = chatExport.extend({ forks: z.array(forkExport).optional() });

const hostedModelNames = new Set<string>(supportedModels.map(({ name }) => name));

/**
 * The chat's own settings where this version can use them. A model from a provider this app
 * knows is kept, even one whose key isn't added here yet, as with any saved chat; anything else
 * starts on the default model.
 */
export const readSettings = (
  exported: z.infer<typeof settingsSchema>
): ThreadImport['settings'] => {
  const { model, modelProvider, modelType, modelConfig, ...rest } = exported;
  const kept = Object.fromEntries(
    Object.entries({
      profile: rest.profile,
      assistant: rest.assistant,
      conversationContextMode: rest.conversationContextMode,
      contextMessageLimit: rest.contextMessageLimit,
      isTextToSpeechEnabled: rest.isTextToSpeechEnabled,
      showDetailedUsage: rest.showDetailedUsage,
    }).filter(([, value]) => value !== undefined)
  );
  // A file can't answer for the person that search may run beside a project's files.
  delete modelConfig?.searchAllowedIn;
  if (model && (hostedModelNames.has(model) || modelProvider)) {
    return {
      ...kept,
      model,
      ...(modelProvider && { modelProvider }),
      ...(modelType && { modelType }),
      ...(modelConfig && { modelConfig }),
    } as ThreadImport['settings'];
  }
  return { ...kept, model: defaultModel };
};

export const readMessage = (
  exported: z.infer<typeof messageSchema>,
  newId: () => string
): IMessage => {
  const { image_url, video_url, metadata, ...rest } = exported;
  const sources = rest.sources?.filter(({ url }) => isWebUrl(url)).map(compact);
  const sourceUrls = new Set(sources?.map(({ url }) => url));
  const { requestState } = metadata;
  const { projectSearch } = rest;
  return compact({
    ...rest,
    projectSearch:
      projectSearch && compact({ ...projectSearch, sources: projectSearch.sources?.map(compact) }),
    // New ids: the file may be imported twice, or next to the chat it came from.
    id: newId(),
    ...(image_url && rest.type === 'image_url' && { image_url }),
    ...(video_url && rest.type === 'video_url' && { video_url: compact(video_url) }),
    sources,
    citations: rest.citations?.filter(({ url }) => sourceUrls.has(url)),
    unreadLinks: rest.unreadLinks?.filter(isWebUrl),
    foundImages: rest.foundImages
      ?.filter(
        ({ url, pageUrl }, index, images) =>
          (/^https:\/\//i.test(url) || isSitePath(url)) &&
          isWebUrl(pageUrl) &&
          images.findIndex((image) => image.url === url) === index
      )
      .slice(0, MAX_FOUND_IMAGES)
      .map(compact),
    // Ids key the runs on the page, so a file that repeats one still shows them all.
    pythonRuns: rest.pythonRuns?.map((run, index) =>
      compact({
        ...run,
        id: `${index}`,
        status: run.status === 'running' ? 'stopped' : run.status,
        charts: run.charts?.length ? run.charts : undefined,
      })
    ),
    metadata: compact({
      ...metadata,
      usage: metadata.usage && compact(metadata.usage),
      cost: metadata.cost && compact(metadata.cost),
      requests: metadata.requests?.map(({ cost, ...request }) =>
        compact({ ...request, cost: cost && compact(cost) })
      ),
      timing: metadata.timing && compact(metadata.timing),
      // A prompt waiting or a reply streaming when the chat was exported never finished there.
      requestState:
        requestState === 'queued'
          ? 'unsent'
          : requestState === 'streaming'
            ? 'interrupted'
            : requestState,
    }),
  }) as IMessage;
};

/** They are of another browser: nothing here has their ids, and a file could name any title. */
const withoutProjectSources = (message: IMessage): IMessage => {
  if (!message.projectSearch) return message;
  const { sources: _sources, citations: _citations, ...projectSearch } = message.projectSearch;
  return { ...message, projectSearch };
};

/** A picture an image model answered with goes by its message's id, which is new here. */
const withNewPictureIds = (message: IMessage, newIds: ReadonlyMap<unknown, string>): IMessage => {
  const change = (file: ImageAttachment): ImageAttachment =>
    file.editOf || file.madeFrom
      ? {
          ...file,
          ...(file.editOf && { editOf: newIds.get(file.editOf) ?? file.editOf }),
          ...(file.madeFrom && { madeFrom: file.madeFrom.map((id) => newIds.get(id) ?? id) }),
        }
      : file;
  const { imageAttachments, fileAttachments } = message;
  return {
    ...message,
    ...(imageAttachments && { imageAttachments: imageAttachments.map(change) }),
    ...(fileAttachments && { fileAttachments: fileAttachments.map(change) }),
  };
};

/** The chat in an exported file's text, and its forks, or why it can't be imported. */
export const parseThreadExport = (
  text: string,
  newId: () => string = () => crypto.randomUUID()
): ThreadImportResult => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: "isn't valid JSON" };
  }
  type Exported = { messages: { id?: unknown }[]; forks?: Exported[] };
  const raw = json as Exported;
  if (Array.isArray(raw?.forks) && raw.forks.length > MAX_IMPORT_FORKS) {
    return { ok: false, reason: `has more than ${MAX_IMPORT_FORKS} forks` };
  }
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "isn't a PolyChat chat export" };
  const { forks: exportedForks = [], ...main } = parsed.data;
  if (!main.messages.length) return { ok: false, reason: 'has no messages' };

  type Message = z.infer<typeof messageSchema>;
  const written = new Map<unknown, Message>();
  const rawChats = [raw, ...(raw.forks ?? [])];
  const listed = [main, ...exportedForks].map(({ messages }, chatAt) =>
    messages.map((message, at) => {
      if (typeof message === 'string') return { exportedId: message };
      const exportedId = rawChats[chatAt].messages[at].id;
      if (!written.has(exportedId)) written.set(exportedId, message);
      return { exportedId, message };
    })
  );

  const copiedChars = new Map<string, number>();
  let copied = 0;
  for (const { messages } of exportedForks) {
    const named = new Set<string>();
    for (const message of messages) {
      if (typeof message !== 'string') continue;
      const original = written.get(message);
      if (!original) return { ok: false, reason: 'is missing some of its messages' };
      if (named.has(message)) return { ok: false, reason: 'has a fork that repeats a message' };
      named.add(message);
      const chars = copiedChars.get(message) ?? getCopiedChars(original);
      copiedChars.set(message, chars);
      copied += chars;
      if (copied > MAX_COPIED_CHARS) return { ok: false, reason: 'has forks that are too large' };
    }
  }

  // One for the whole file: a fork's copied messages share their ids with the chat they are from.
  const newIds = new Map<unknown, string>();
  const readChat = (
    { thread }: Pick<z.infer<typeof chatExport>, 'thread'>,
    messages: { exportedId: unknown; message: Message }[]
  ): ThreadImport => {
    const used = new Set<string>();
    const read = messages.map(({ exportedId, message }) => {
      const known = newIds.get(exportedId);
      const id = known && !used.has(known) ? known : newId();
      used.add(id);
      if (!known && typeof exportedId === 'string') newIds.set(exportedId, id);
      return withoutProjectSources(readMessage(message, () => id));
    });
    return {
      id: newId() as ThreadImport['id'],
      // Importing an imported chat again doesn't stack the suffix.
      name: thread.metadata.name.replace(/\s*\(imported\)$/, '').trim() || 'Chat',
      settings: readSettings(thread.settings),
      version: thread.metadata.version,
      messages: read.map((message) => withNewPictureIds(message, newIds)),
    };
  };

  const [mainMessages, ...forkMessages] = listed.map((messages) =>
    messages.flatMap(({ exportedId, message = written.get(exportedId) }) =>
      message ? [{ exportedId, message }] : []
    )
  );
  const chat = readChat(main, mainMessages);
  const forks = exportedForks.flatMap((item, at) =>
    forkMessages[at].length
      ? [
          {
            chat: readChat(item, forkMessages[at]),
            exportedId: item.thread.id,
            link: item.thread.metadata.fork,
          },
        ]
      : []
  );
  const links = relinkForks(
    { id: chat.id, exportedId: main.thread.id },
    forks.map(({ chat: { id }, exportedId, link }) => ({ id, exportedId, link })),
    newId
  );

  return {
    ok: true,
    chat,
    forks: forks.map(({ chat: fork, link }, at) => ({
      ...fork,
      fork: { ...links[at], messageId: newIds.get(link?.messageId) ?? newId() },
    })),
  };
};

/** By its name, as downloaded: a browser may unpack it or number a second copy. */
export const isBackupFile = ({ name }: Pick<File, 'name'>) =>
  /\.jsonl(?: ?\(\d+\))?(?:\.gz)?$/i.test(name);

/** Whether a file looks like a JSON export by its type or name, before reading it. */
export const isJsonFile = ({ name, type }: Pick<File, 'name' | 'type'>) =>
  type === 'application/json' || /\.json$/i.test(name);
