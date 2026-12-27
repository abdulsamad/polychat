import {
  MAX_CHAT_CONTENT_CHARS,
  MAX_CHAT_MESSAGE_CHARS,
  type ImageAttachment,
  type PythonRun,
} from 'utils';

import { isDocument, isPdf, isTextFile } from '@/utils/python/chat-files';

/**
 * How many earlier messages a reply can see with context on, chosen per chat. 'all' sends the
 * whole chat (stored as a string, since Infinity does not survive JSON storage).
 */
export const CONTEXT_MESSAGE_LIMITS = [10, 20, 50, 100, 'all'] as const;
export type ContextMessageLimit = (typeof CONTEXT_MESSAGE_LIMITS)[number];

/** For own-key models, ten exchanges: enough for follow-ups without paying for the whole thread. */
export const DEFAULT_CONTEXT_MESSAGES: ContextMessageLimit = 20;

/**
 * Free models run on the server's keys, so their history stops here whatever the setting: five
 * exchanges, enough for follow-ups at half the default's cost.
 */
export const HOSTED_CONTEXT_MESSAGES = 10;

/**
 * How many of the oldest messages an own-key chat drops at a time once it is over its limit. The
 * history then starts at the same message for several turns, so providers can reuse their cached
 * copy of it; dropping one exchange per turn would change its start every time.
 */
const getDropBatch = (limit: number) => Math.min(10, 2 * Math.floor(limit / 4));

/** A chat's setting, or the default for chats saved before the setting existed. */
export const getContextMessageLimit = (value: unknown): ContextMessageLimit =>
  CONTEXT_MESSAGE_LIMITS.find((limit) => limit === value) ?? DEFAULT_CONTEXT_MESSAGES;

export interface ContextMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
  /** Pictures an image search showed. Only the search is carried, never an address. */
  foundImages?: { query: string }[];
  pythonRuns?: PythonRun[];
  fileAttachments?: Pick<ImageAttachment, 'name'>[];
  earlierDataFiles?: { name: string; pythonName: string }[];
  isLeftOut?: true;
  metadata?: { requestState?: string; firstInputTokens?: number; hadProjectFiles?: true };
  /** The chat up to here is sent the same way next time, so a provider can cache it. */
  isCacheable?: boolean;
}

export const getContextText = ({
  content,
  foundImages,
  pythonRuns,
  fileAttachments,
}: Pick<ContextMessage, 'content' | 'foundImages' | 'pythonRuns' | 'fileAttachments'>) => {
  if (content.trim()) return content;
  const charts = (pythonRuns ?? []).flatMap((run) => run.charts ?? []);
  return [
    foundImages?.length &&
      `[Showed pictures found for: ${[...new Set(foundImages.map(({ query }) => query))].join(', ')}]`,
    charts.length &&
      `[Showed charts made with Python: ${charts.map(({ kind, title }) => title || kind).join(', ')}]`,
    fileAttachments?.length &&
      `[Made files: ${fileAttachments.map(({ name }) => name).join(', ')}]`,
  ]
    .filter(Boolean)
    .join('\n');
};

/** The same on every turn, or providers couldn't reuse their copy of the chat. */
export const describeFilesNotSent = (names: readonly string[]) =>
  `[Attached earlier, not sent again: ${names.join(', ')}. You can't open ${names.length === 1 ? 'it' : 'them'} now. If the user asks for something that the chat so far doesn't say, tell them to attach the file again. Never guess what it says.]`;

/** Files that people ask about for a while. Python opens data files, and pictures go once. */
export const isReadingFile = (file: Pick<ImageAttachment, 'mediaType'>) =>
  isDocument(file) || isTextFile(file) || isPdf(file);

/**
 * The latest message with a document, which own-key chats send again with its files. Not one that
 * failed without an answer: a file the provider refuses would fail every later prompt too.
 */
export const findDocumentMessage = <
  T extends Pick<ContextMessage, 'role' | 'content' | 'imageAttachments' | 'metadata'>,
>(
  messages: readonly T[]
): T | undefined =>
  messages.findLast(({ role, imageAttachments, metadata }, at) => {
    if (role !== 'user' || !imageAttachments?.some(isReadingFile)) return false;
    const next = messages[at + 1];
    return (
      metadata?.requestState !== 'failed' ||
      (next?.role === 'assistant' && Boolean(getContextText(next).trim()))
    );
  });

/** From here on, the composer says that a document makes each message cost more. */
const LONG_DOCUMENT_TOKENS = 50_000;

/**
 * Whether a document's message is long, by the tokens the provider counted when it first read it.
 * That count holds the chat before it too, taken off here at about 4 characters a token, and what
 * the provider's own search read, so a reply that searched says nothing about the document. Nor
 * does one that had a project's files with it.
 */
export const isDocumentLong = (
  messages: readonly (Pick<ContextMessage, 'role' | 'content' | 'metadata'> & {
    searchQueries?: string[];
    sources?: unknown[];
    searchService?: string;
  })[],
  document: { id: string } | undefined
) => {
  const at = messages.findIndex((message) => 'id' in message && message.id === document?.id);
  const reply = messages[at + 1];
  if (at === -1 || reply?.role !== 'assistant') return false;
  if (!reply.searchService && (reply.searchQueries?.length || reply.sources?.length)) return false;
  if (reply.metadata?.hadProjectFiles) return false;
  const charsBefore = messages.slice(0, at).reduce((sum, { content }) => sum + content.length, 0);
  return (reply.metadata?.firstInputTokens ?? 0) - charsBefore / 4 >= LONG_DOCUMENT_TOKENS;
};

const cutShortNote = '\n\n[Cut short to fit the request limit]';

/**
 * An earlier message as context carries it, naming the files it had that aren't sent. On hosted
 * models it also stays within the server's per-message limit: a long reply from a model with a
 * higher output limit is cut short.
 */
const toContextContent = (
  message: ContextMessage,
  hosted: boolean,
  filesNotSent: readonly ImageAttachment[],
  pythonFileNames?: ReadonlyMap<string, string>
) => {
  const content = getContextText(message);
  const others = filesNotSent.filter(({ id }) => !pythonFileNames?.has(id));
  const attachmentNote = others.length
    ? `\n\n${describeFilesNotSent(others.map(({ name }) => name))}`
    : '';
  const room = MAX_CHAT_MESSAGE_CHARS - attachmentNote.length;
  const text =
    hosted && content.length > room
      ? content.slice(0, room - cutShortNote.length) + cutShortNote
      : content;
  return text + attachmentNote;
};

interface ContextOptions {
  /** The chat's setting. */
  maxMessages?: ContextMessageLimit;
  /**
   * Whether the request goes through the app's server (a free model). The server's limits then
   * apply: at most {@link HOSTED_CONTEXT_MESSAGES} messages and its character limits. Requests made
   * with the user's own key go straight to the provider, so only the chosen count applies.
   */
  hosted?: boolean;
  pythonFileNames?: ReadonlyMap<string, string>;
  /** Which files of the document's message go again. Without it, none do. */
  pickFilesToSend?: (files: ImageAttachment[], message: ContextMessage) => ImageAttachment[];
}

/**
 * The messages a new prompt is sent with when context is on, bounded so cost and request size
 * stay in check:
 * - the newest earlier messages, up to the chat's count (and, on hosted models, within the
 *   server's limits). Over the count, own-key chats drop the oldest in batches ({@link
 *   getDropBatch}), so they send a few less than it at times;
 * - starting from a user message, since some providers reject a history that opens with a reply;
 * - files only on the new message, and on own keys the latest document's ({@link
 *   findDocumentMessage}), until the new message brings another. Its message is the same each
 *   time, so providers can cache it, and it stays when older messages are dropped. Other files
 *   become a note naming them.
 */
export const buildContextMessages = (
  history: ContextMessage[],
  prompt: string,
  imageAttachments?: ImageAttachment[],
  {
    maxMessages = DEFAULT_CONTEXT_MESSAGES,
    hosted = true,
    pythonFileNames,
    pickFilesToSend,
  }: ContextOptions = {}
): ContextMessage[] => {
  const chosen = maxMessages === 'all' ? Infinity : maxMessages;
  const messageLimit = hosted ? Math.min(chosen, HOSTED_CONTEXT_MESSAGES) : chosen;
  const recent: ContextMessage[] = [];
  let budget = hosted ? MAX_CHAT_CONTENT_CHARS - prompt.length : Infinity;
  // A failed or cancelled reply leaves nothing to carry forward.
  const usable = history.filter(
    (message) => getContextText(message).trim() || message.imageAttachments?.length
  );
  const batch = hosted ? 1 : getDropBatch(messageLimit);
  const dropped = Math.max(0, Math.ceil((usable.length - messageLimit) / batch) * batch);

  const hasNewDocument = Boolean(imageAttachments?.some(isReadingFile));
  const found = hosted || hasNewDocument ? undefined : findDocumentMessage(usable);
  const withDocument = found?.isLeftOut ? undefined : found;

  const toContextMessage = (message: ContextMessage): ContextMessage => {
    const files = message.imageAttachments ?? [];
    const sent = (message === withDocument && pickFilesToSend?.(files, message)) || [];
    const notSent = files.filter((file) => !sent.includes(file));
    const earlierDataFiles = notSent.flatMap(({ id, name }) => {
      const pythonName = pythonFileNames?.get(id);
      return pythonName ? [{ name, pythonName }] : [];
    });
    return {
      ...(message.id && { id: message.id }),
      role: message.role,
      content: toContextContent(message, hosted, notSent, pythonFileNames),
      ...(earlierDataFiles.length && { earlierDataFiles }),
      ...(sent.length && { imageAttachments: sent, isCacheable: true }),
    };
  };

  let index = usable.length - 1;
  for (; index >= dropped; index -= 1) {
    const message = toContextMessage(usable[index]);
    if (message.content.length > budget) break;
    budget -= message.content.length;
    recent.unshift(message);
  }

  while (recent[0] && recent[0].role !== 'user') recent.shift();

  const documentAt = withDocument ? usable.indexOf(withDocument) : -1;
  if (documentAt !== -1 && documentAt <= index) {
    const kept = toContextMessage(usable[documentAt]);
    const answer = usable[documentAt + 1];
    if (kept.imageAttachments) {
      recent.unshift(kept, ...(answer?.role === 'assistant' ? [toContextMessage(answer)] : []));
    }
  }

  const latest = recent.at(-1);
  if (latest && !hosted) latest.isCacheable = true;

  return [
    ...recent,
    {
      role: 'user',
      content: prompt,
      imageAttachments,
      // Only with a document, which follow-ups send again. Other prompts' files go out once, so a
      // cached copy would go unread.
      ...(!hosted && hasNewDocument && { isCacheable: true }),
    },
  ];
};
