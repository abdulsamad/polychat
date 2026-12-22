import type { ChatJob, IMessage, ThreadId } from '@/store';

/**
 * Prompts waiting in this tab's chat queue, kept so a reload brings them back on hold. Per tab:
 * another tab can't pick them up and send them a second time. The conversation each one follows
 * is left out, since a job takes it from the chat when it starts.
 */
const KEY = 'polychat-queued-prompts';
const TAB_KEY = 'polychat-tab';
const MAX_SAVED_FILES_SIZE = 1_000_000;

let ownsSavedQueue: Promise<boolean> | undefined;

/**
 * Whether this page may restore the tab's saved queue. Duplicating a tab copies its
 * sessionStorage, so the copy would bring back prompts the original is still sending. Each tab
 * holds a lock named for it while it is open; a reload frees it as the old page goes, while the
 * original of a duplicate keeps it, so the copy takes a new name and restores nothing.
 */
export const claimSavedQueue = () =>
  (ownsSavedQueue ??= (async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.locks ||
      typeof AbortSignal.timeout !== 'function' ||
      typeof crypto.randomUUID !== 'function'
    ) {
      return true;
    }
    const hold = (id: string, timeoutMs: number) =>
      new Promise<boolean>((resolve) => {
        try {
          navigator.locks
            .request(`polychat-tab-${id}`, { signal: AbortSignal.timeout(timeoutMs) }, () => {
              resolve(true);
              // Held until the page goes.
              return new Promise<never>(() => {});
            })
            .catch(() => resolve(false));
        } catch {
          resolve(false);
        }
      });
    try {
      const saved = sessionStorage.getItem(TAB_KEY);
      // The page being reloaded may take a moment to let go of its lock.
      if (saved && (await hold(saved, 1500))) return true;
      const id = crypto.randomUUID();
      sessionStorage.setItem(TAB_KEY, id);
      void hold(id, 1500);
      return !saved;
    } catch {
      return true;
    }
  })());

type SavedJob = Omit<ChatJob, 'messages' | 'replaces' | 'endedPause'> & {
  /** Its attachments didn't fit in the tab's storage; the saved message may still have them. */
  attachmentsLeftOut?: boolean;
};

interface SavedQueue {
  accountId: string;
  jobs: SavedJob[];
}

const write = (queue: SavedQueue) => sessionStorage.setItem(KEY, JSON.stringify(queue));

export const saveQueuedPrompts = (accountId: string | null, jobs: readonly ChatJob[]) => {
  try {
    if (!accountId || !jobs.length) {
      sessionStorage.removeItem(KEY);
      return;
    }
    const saved = jobs.map(
      ({ messages: _history, replaces: _replaced, endedPause: _paused, ...job }): SavedJob => job
    );
    const withoutFiles = () =>
      saved.map((job) =>
        job.imageAttachments.length
          ? { ...job, imageAttachments: [], attachmentsLeftOut: true }
          : job
      );
    // Files are kept with the saved messages too, so the tab keeps them only while they are small:
    // the few megabytes it has are shared with other things kept for the tab.
    const fileSize = saved.reduce(
      (size, job) =>
        size + job.imageAttachments.reduce((sum, { dataUrl }) => sum + dataUrl.length, 0),
      0
    );
    try {
      write({ accountId, jobs: fileSize > MAX_SAVED_FILES_SIZE ? withoutFiles() : saved });
    } catch {
      // Too big all the same; the text always fits.
      write({ accountId, jobs: withoutFiles() });
    }
  } catch {
    // Without sessionStorage, a reload loses the queue, as it did before. An older copy must not
    // bring back prompts that have gone out since.
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing to clear.
    }
  }
};

const isSavedJob = (value: unknown): value is SavedJob => {
  const job = value as Partial<SavedJob> | null;
  return (
    typeof job?.id === 'string' &&
    typeof job.threadId === 'string' &&
    typeof job.userMessageId === 'string' &&
    typeof job.prompt === 'string' &&
    Array.isArray(job.imageAttachments) &&
    typeof job.thread?.settings === 'object'
  );
};

/** The prompts this tab had waiting for `accountId`, oldest first. */
export const readQueuedPrompts = (accountId: string): SavedJob[] => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null') as SavedQueue | null;
    if (saved?.accountId !== accountId || !Array.isArray(saved.jobs)) return [];
    return saved.jobs.filter(isSavedJob);
  } catch {
    return [];
  }
};

/**
 * Puts restored prompts back as waiting in the loaded messages, which the load marked not sent,
 * and adds back any the last message save didn't reach. Attachments left out of the tab's copy
 * come from the saved message; `missingAttachments` says some couldn't.
 */
export const restoreQueuedMessages = (
  messagesByThread: Record<ThreadId, IMessage[]>,
  savedJobs: readonly SavedJob[]
) => {
  const messages = { ...messagesByThread };
  let missingAttachments = false;

  const jobs = savedJobs.flatMap(({ attachmentsLeftOut, ...saved }): ChatJob[] => {
    const threadMessages = [...(messages[saved.threadId] || [])];
    const index = threadMessages.findIndex(({ id }) => id === saved.userMessageId);
    const stored = threadMessages[index];
    // A saved message that isn't pending any more went out after the tab last saved its queue.
    if (stored && stored.metadata.requestState !== 'unsent') return [];
    const imageAttachments = attachmentsLeftOut
      ? stored?.imageAttachments || []
      : saved.imageAttachments;
    if (attachmentsLeftOut && !imageAttachments.length) missingAttachments = true;

    const waiting: IMessage = stored
      ? { ...stored, metadata: { ...stored.metadata, requestId: saved.id, requestState: 'queued' } }
      : {
          id: saved.userMessageId,
          role: 'user',
          content: saved.prompt,
          imageAttachments: imageAttachments.length ? imageAttachments : undefined,
          type: 'text',
          metadata: {
            model: saved.thread.settings.model,
            profile: null,
            timestamp: saved.createdAt,
            requestId: saved.id,
            requestState: 'queued',
          },
        };
    if (index === -1) threadMessages.push(waiting);
    else threadMessages[index] = waiting;

    // A video request's placeholder reply waits with it.
    const placeholder = threadMessages.findIndex(({ id }) => id === saved.assistantMessageId);
    if (placeholder !== -1) {
      const reply = threadMessages[placeholder];
      threadMessages[placeholder] = {
        ...reply,
        metadata: { ...reply.metadata, requestState: 'queued' },
      };
    }

    messages[saved.threadId] = threadMessages;
    return [{ ...saved, imageAttachments, messages: [] }];
  });

  return { messages, jobs, missingAttachments };
};
