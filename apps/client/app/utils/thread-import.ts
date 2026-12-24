import { z } from 'zod';
import { defaultModel, modelProviders, supportedModels, webProblems } from 'utils';

import type { IMessage, IThreadSettings } from '@/store';
import { MAX_ASSISTANT_NAME } from '@/utils/assistants';
import { CONTEXT_MESSAGE_LIMITS } from '@/utils/chat-context';
import { pythonRunSchema } from '@/utils/python/results';

/**
 * Reads a chat exported as JSON (`exportThreadJson`: `{ thread, messages }`) back in as a new,
 * standalone chat. The file comes from anywhere, so it is checked like any outside input: links
 * that could run script are refused, and settings this version doesn't know fall back to defaults.
 * Run `utils/thread-import.test.ts` (see its header) after changing it.
 */

export const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024;

/** The most a reply can find itself: 3 searches of 10. They load as the chat opens. */
const MAX_FOUND_IMAGES = 30;

const MAX_PYTHON_RUNS = 20;

/** The chat a file holds, before it gets an id and a record of its own. */
export interface ThreadImport {
  name: string;
  settings: Partial<IThreadSettings<string>>;
  /** The export's record version, so reading it migrates old settings like any stored chat. */
  version?: number;
  messages: IMessage[];
}

export type ThreadImportResult = { ok: true; chat: ThreadImport } | { ok: false; reason: string };

const isWebUrl = (url: string) => /^https?:\/\//i.test(url.trim());
// The app's own files, as the example chats use (/demo/...), but not another site's (//host).
const isSitePath = (url: string) => /^\/(?!\/)/.test(url);
// Media is shown and downloaded from these: a javascript: link would run when clicked.
const isMediaUrl = (url: string) =>
  url === '' ||
  isSitePath(url) ||
  /^(https?:\/\/|data:(image\/(?!svg)|video\/)|blob:)/i.test(url.trim());

const mediaUrl = z.string().refine(isMediaUrl);
/** A field the chat can do without: one that doesn't fit is dropped, not the whole file. */
const optional = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

// Plain objects, which keep only the fields listed: anything else in the file never reaches the
// components that render a message, so a crafted field can't break the chat when it opens.
const attachment = z.object({
  id: z.string(),
  name: z.string(),
  mediaType: z.string(),
  size: z.number(),
  dataUrl: z
    .string()
    .refine((url) => isSitePath(url) || /^data:[\w.+-]+\/[\w.+-]+;base64,/i.test(url)),
});

const count = optional(z.number().finite().nonnegative());

const message = z
  .object({
    role: z.enum(['user', 'assistant']),
    type: z.enum(['text', 'image_url', 'video_url']).default('text'),
    content: z.string(),
    reasoning: optional(z.string()),
    imageAttachments: optional(z.array(attachment)),
    fileAttachments: optional(z.array(attachment)),
    sources: optional(z.array(z.object({ url: z.string(), title: optional(z.string()) }))),
    foundImages: optional(
      z.array(
        z.object({
          url: z.string(),
          pageUrl: z.string(),
          title: optional(z.string()),
          query: z.string().catch(''),
        })
      )
    ),
    pythonRuns: optional(z.array(pythonRunSchema).max(MAX_PYTHON_RUNS)),
    searchQueries: optional(z.array(z.string())),
    citations: optional(z.array(z.object({ url: z.string(), start: z.number(), end: z.number() }))),
    unreadLinks: optional(z.array(z.string())),
    searchService: optional(z.literal('firecrawl')),
    webProblem: optional(z.enum(webProblems)),
    image_url: z
      .object({ url: mediaUrl, alt: z.string().catch(''), size: z.string().catch('') })
      .optional(),
    video_url: z
      .object({
        url: mediaUrl,
        mediaType: z.string().catch('video/mp4'),
        size: z.number().catch(0),
        sourceUrl: optional(mediaUrl),
        thumbnail: optional(mediaUrl),
        width: optional(z.number().positive()),
        height: optional(z.number().positive()),
        status: optional(z.enum(['generating', 'ready', 'expired', 'failed'])),
        expiresAt: optional(z.number()),
        jobId: optional(z.string()),
        jobStatus: optional(z.enum(['pending', 'in_progress', 'completed'])),
        startedAt: optional(z.number()),
        error: optional(z.string()),
        terminal: optional(z.boolean()),
        cost: optional(z.number()),
      })
      .optional(),
    metadata: z.object({
      timestamp: z.number(),
      model: z.string().min(1),
      profile: z.string().nullable().catch(null),
      assistantName: optional(z.string().max(MAX_ASSISTANT_NAME)),
      usage: optional(
        z.object({
          inputTokens: count,
          outputTokens: count,
          totalTokens: count,
          reasoningTokens: count,
          cachedInputTokens: count,
        })
      ),
      imageUsageUnreported: optional(z.boolean()),
      firecrawlCredits: count,
      finishReason: optional(z.string()),
      cancelled: optional(z.boolean()),
      responseId: optional(z.string()),
      responseModelId: optional(z.string()),
      responseTimestamp: optional(z.string()),
      requestId: optional(z.string()),
      requestState: optional(z.enum(['queued', 'streaming', 'failed', 'interrupted', 'unsent'])),
      emptyResponse: optional(z.boolean()),
      reasoningComplete: optional(z.boolean()),
      timing: optional(z.object({ ttftMs: count, totalMs: z.number().finite().nonnegative() })),
    }),
  })
  // A picture or video message is nothing without its media.
  .refine(({ type, image_url, video_url }) =>
    type === 'image_url' ? Boolean(image_url) : type === 'video_url' ? Boolean(video_url) : true
  );

/** Drops the fields left undefined, so the stored message has only what the file gave. */
const compact = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

const settings = z.looseObject({
  model: z.string().catch(''),
  modelProvider: optional(z.enum(modelProviders)),
  modelType: optional(z.enum(['text', 'image', 'video'])),
  profile: optional(z.string()),
  assistant: optional(z.object({ id: z.string(), name: z.string().max(MAX_ASSISTANT_NAME) })),
  conversationContextMode: optional(z.enum(['single-turn', 'multi-turn'])),
  contextMessageLimit: optional(z.union(CONTEXT_MESSAGE_LIMITS.map((limit) => z.literal(limit)))),
  isTextToSpeechEnabled: optional(z.boolean()),
  showDetailedUsage: optional(z.boolean()),
  modelConfig: optional(
    z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()]))
  ),
});

const chatExport = z.object({
  thread: z.looseObject({
    settings,
    metadata: z.looseObject({ name: z.string(), version: optional(z.number()) }),
  }),
  messages: z.array(message),
});

const hostedModelNames = new Set<string>(supportedModels.map(({ name }) => name));

/**
 * The chat's own settings where this version can use them. A model from a provider this app
 * knows is kept, even one whose key isn't added here yet, as with any saved chat; anything else
 * starts on the default model.
 */
const readSettings = (exported: z.infer<typeof settings>): ThreadImport['settings'] => {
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

const readMessage = (exported: z.infer<typeof message>, newId: () => string): IMessage => {
  const { image_url, video_url, metadata, ...rest } = exported;
  const sources = rest.sources?.filter(({ url }) => isWebUrl(url)).map(compact);
  const sourceUrls = new Set(sources?.map(({ url }) => url));
  const { requestState } = metadata;
  return compact({
    ...rest,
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

/** The chat in an exported file's text, or why it can't be imported. */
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
  const parsed = chatExport.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "isn't a PolyChat chat export" };
  const { thread, messages } = parsed.data;
  if (!messages.length) return { ok: false, reason: 'has no messages' };

  return {
    ok: true,
    chat: {
      // Importing an imported chat again doesn't stack the suffix.
      name: thread.metadata.name.replace(/\s*\(imported\)$/, '').trim() || 'Chat',
      settings: readSettings(thread.settings),
      version: thread.metadata.version,
      messages: messages.map((item) => readMessage(item, newId)),
    },
  };
};

/** Whether a file looks like a JSON export by its type or name, before reading it. */
export const isJsonFile = ({ name, type }: Pick<File, 'name' | 'type'>) =>
  type === 'application/json' || /\.json$/i.test(name);
