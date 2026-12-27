/*
 * Where each source that led to another chat was pressed, so going back returns to it. By the
 * history entry it was pressed on, for as long as the page is open.
 */
interface OpenedSource {
  messageId: string;
  mark: string;
  /** Which of the message's buttons for it. */
  at: number;
}

const opened = new Map<string, OpenedSource>();

const findButtons = (message: Element, mark: string) => [
  ...message.querySelectorAll<HTMLElement>(`[data-source-mark="${CSS.escape(mark)}"]`),
];

/** Call it before leaving the chat. */
export const rememberOpenedSource = (button: HTMLElement) => {
  const message = button.closest<HTMLElement>('[data-message-id]');
  const { sourceMark: mark } = button.dataset;
  const messageId = message?.dataset.messageId;
  if (!message || !messageId || !mark) return;
  // As React Router names the entry the page was opened on.
  const entry: string = window.history.state?.key ?? 'default';
  opened.set(entry, { messageId, mark, at: findButtons(message, mark).indexOf(button) });
};

export const getOpenedSource = (entry: string) => opened.get(entry);
export const forgetOpenedSource = (entry: string) => opened.delete(entry);

/** The button, or what shows it again: lists of sources are closed when a chat opens. */
export const findOpenedSource = (content: HTMLElement, { messageId, mark, at }: OpenedSource) => {
  const message = content.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`
  );
  if (!message) return null;
  const button =
    findButtons(message, mark)[at] ??
    message.querySelector('[data-sources-toggle]')?.closest<HTMLElement>('button') ??
    message;
  return { message, button };
};
