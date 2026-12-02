import { MAX_CHAT_CONTENT_CHARS, type ImageAttachment } from 'utils';

/** The most earlier messages a reply sees with context on: ten exchanges. */
export const MAX_CONTEXT_MESSAGES = 20;

export interface ContextMessage {
  role: 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}

/** Names what an earlier message had attached, since only the new message sends its files. */
const describeEarlierAttachments = ({ content, imageAttachments = [] }: ContextMessage) =>
  imageAttachments.length
    ? `${content}\n\n[Attached earlier, not sent again: ${imageAttachments.map(({ name }) => name).join(', ')}]`
    : content;

/**
 * The messages a new prompt is sent with when context is on, bounded so cost and request size
 * stay in check:
 * - the newest earlier messages, at most {@link MAX_CONTEXT_MESSAGES}, that fit with the prompt in
 *   the server's content limit;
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
    const content = describeEarlierAttachments(message);
    // A failed or cancelled reply leaves nothing to carry forward.
    if (!content.trim()) continue;
    if (content.length > budget) break;
    budget -= content.length;
    recent.unshift({ role: message.role, content });
  }

  while (recent[0] && recent[0].role !== 'user') recent.shift();

  return [...recent, { role: 'user', content: prompt, imageAttachments }];
};
