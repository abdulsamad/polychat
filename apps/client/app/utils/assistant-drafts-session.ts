import type { UnsavedAssistant } from '@/utils/assistants';

/** Unsaved assistant text, by assistant id ('' for a new one), kept for this tab per account. */
const draftsKey = (accountId: string) => `polychat-assistant-drafts:${accountId}`;

export type AssistantDrafts = Record<string, UnsavedAssistant>;

export const saveAssistantDrafts = (accountId: string | null, drafts: AssistantDrafts) => {
  if (!accountId) return;
  try {
    if (Object.keys(drafts).length) {
      sessionStorage.setItem(draftsKey(accountId), JSON.stringify(drafts));
    } else sessionStorage.removeItem(draftsKey(accountId));
  } catch {
    // Without sessionStorage a reload loses the text, as it would anywhere.
  }
};

export const readAssistantDrafts = (accountId: string | null): AssistantDrafts => {
  if (!accountId) return {};
  try {
    return JSON.parse(sessionStorage.getItem(draftsKey(accountId)) || 'null') ?? {};
  } catch {
    return {};
  }
};
