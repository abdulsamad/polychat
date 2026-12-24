import type { enabledModelsType } from 'utils';

import type { IThread } from '@/store';
import { THREAD_VERSION } from './lforage';

/**
 * The open new chat's record, kept for this tab until its first message, so a reload doesn't
 * lose the model and settings picked for it. A new chat has no messages, so nothing else is kept.
 */
const KEY = 'polychat-new-chat';

type Thread = IThread<enabledModelsType>;
interface SavedNewChat {
  accountId: string | null;
  thread: Thread;
}

const read = (): SavedNewChat | null => {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) || 'null') as SavedNewChat | null;
    return value && typeof value.thread?.id === 'string' ? value : null;
  } catch {
    return null;
  }
};

export const rememberNewChat = (accountId: string | null, thread: Thread) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ accountId, thread }));
  } catch {
    // Without sessionStorage a reload just opens a fresh new chat.
  }
};

export const forgetNewChat = (threadId: string) => {
  if (read()?.thread.id !== threadId) return;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
};

/** The new chat this tab kept for `threadId`, if it belongs to the account. */
export const getRememberedNewChat = (accountId: string, threadId: string) => {
  const saved = read();
  if (!saved || saved.accountId !== accountId || saved.thread.id !== threadId) return null;
  // Nothing was sent in it, so it is as new as one made now, even across an update of the app.
  const { metadata } = saved.thread;
  return { ...saved.thread, metadata: { ...metadata, version: THREAD_VERSION } };
};
