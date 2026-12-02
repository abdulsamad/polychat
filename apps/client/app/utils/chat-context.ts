import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS, type ImageAttachment } from 'utils';

/** The most earlier messages a reply sees with context on: ten exchanges. */
export const MAX_CONTEXT_MESSAGES = 20;

export interface ContextMessage {
  role: 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}

const cutShortNote = '\n\n[Cut short to fit the request limit]';

/**
 * An earlier message as context carries it: within the per-message limit (a long reply from a
 * model with a higher output limit is cut short), and naming what it had attached, since only the
 * new message sends its files.
 */
const toContextContent = ({ content, imageAttachments = [] }: ContextMessage) => {
  const attachmentNote = imageAttachments.length
    ? `\n\n[Attached earlier, not sent again: ${imageAttachments.map(({ name }) => name).join(', ')}]`
    : '';
  const room = MAX_CHAT_MESSAGE_CHARS - attachmentNote.length;
  const text =
    content.length > room ? content.slice(0, room - cutShortNote.length) + cutShortNote : content;
  return text + attachmentNote;
};

/**
 * The messages a new prompt is sent with when context is on, bounded so cost and request size
 * stay in check:
 * - the newest earlier messages, at most {@link MAX_CONTEXT_MESSAGES}, that fit with the prompt in
 *   the server's content limit, each within its per-message limit;
 * - starting from a user message, since some providers reject a history that opens with a reply;
 * - files only on the new message: earlier ones become a note naming them, so a few photos never
 *   push every later request past the hosted upload limit or get paid for again each turn.
 */
export const buildContextMessages = (
  history: ContextMessage[],
  prompt: string,
  imageAttachments?: ImageAttachment[]
): ContextMessage[] => {
  const recent: ContextMessage[] = [];
  let budget = MAX_CHAT_CONTENT_CHARS - prompt.length;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (recent.length === MAX_CONTEXT_MESSAGES) break;
    const message = history[index];
    // A failed or cancelled reply leaves nothing to carry forward.
    if (!message.content.trim() && !message.imageAttachments?.length) continue;
    const content = toContextContent(message);
    if (content.length > budget) break;
    budget -= content.length;
    recent.unshift({ role: message.role, content });
  }

  while (recent[0] && recent[0].role !== 'user') recent.shift();

  return [...recent, { role: 'user', content: prompt, imageAttachments }];
};
