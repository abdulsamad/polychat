import {
  MAX_CHAT_CONTENT_CHARS,
  MAX_CHAT_MESSAGE_CHARS,
  type ImageAttachment,
  type PythonRun,
} from 'utils';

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
  role: 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
  /** Pictures an image search showed. Only the search is carried, never an address. */
  foundImages?: { query: string }[];
  pythonRuns?: PythonRun[];
  fileAttachments?: Pick<ImageAttachment, 'name'>[];
  earlierDataFiles?: { name: string; pythonName: string }[];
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

const cutShortNote = '\n\n[Cut short to fit the request limit]';

/**
 * An earlier message as context carries it, naming what it had attached, since only the new
 * message sends its files. On hosted models it also stays within the server's per-message limit:
 * a long reply from a model with a higher output limit is cut short.
 */
const toContextContent = (
  message: ContextMessage,
  hosted: boolean,
  pythonFileNames?: ReadonlyMap<string, string>
) => {
  const { imageAttachments = [] } = message;
  const content = getContextText(message);
  const others = imageAttachments.filter(({ id }) => !pythonFileNames?.has(id));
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
}

/**
 * The messages a new prompt is sent with when context is on, bounded so cost and request size
 * stay in check:
 * - the newest earlier messages, up to the chat's count (and, on hosted models, within the
 *   server's limits). Over the count, own-key chats drop the oldest in batches ({@link
 *   getDropBatch}), so they send a few less than it at times;
 * - starting from a user message, since some providers reject a history that opens with a reply;
 * - files only on the new message: earlier ones become a note naming them, so a few photos never
 *   push every later request past the hosted upload limit or get paid for again each turn.
 */
export const buildContextMessages = (
  history: ContextMessage[],
  prompt: string,
  imageAttachments?: ImageAttachment[],
  { maxMessages = DEFAULT_CONTEXT_MESSAGES, hosted = true, pythonFileNames }: ContextOptions = {}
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

  for (let index = usable.length - 1; index >= dropped; index -= 1) {
    const message = usable[index];
    const content = toContextContent(message, hosted, pythonFileNames);
    if (content.length > budget) break;
    budget -= content.length;
    const earlierDataFiles = (message.imageAttachments ?? []).flatMap(({ id, name }) => {
      const pythonName = pythonFileNames?.get(id);
      return pythonName ? [{ name, pythonName }] : [];
    });
    recent.unshift({
      role: message.role,
      content,
      ...(earlierDataFiles.length && { earlierDataFiles }),
    });
  }

  while (recent[0] && recent[0].role !== 'user') recent.shift();

  // Not the new prompt: its files and notes go out only once, so a cached copy would go unread.
  const latest = recent.at(-1);
  if (latest && !hosted) latest.isCacheable = true;

  return [...recent, { role: 'user', content: prompt, imageAttachments }];
};
