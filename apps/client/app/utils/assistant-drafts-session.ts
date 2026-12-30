import type { UnsavedAssistant } from '@/utils/assistants';

/** Unsaved text of one kind, kept for this tab per account. */
const draftsKey = (kind: string, accountId: string) => `polychat-${kind}-drafts:${accountId}`;

export const saveTabDrafts = (kind: string, accountId: string | null, drafts: object) => {
  if (!accountId) return;
  try {
    if (Object.keys(drafts).length) {
      sessionStorage.setItem(draftsKey(kind, accountId), JSON.stringify(drafts));
    } else sessionStorage.removeItem(draftsKey(kind, accountId));
  } catch {
    // Without sessionStorage a reload loses the text, as it would anywhere.
  }
};

export const readTabDrafts = <T extends object>(
  kind: string,
  accountId: string | null
): Partial<T> => {
  if (!accountId) return {};
  try {
    return JSON.parse(sessionStorage.getItem(draftsKey(kind, accountId)) || 'null') ?? {};
  } catch {
    return {};
  }
};

/** By assistant id ('' for a new one). */
export type AssistantDrafts = Record<string, UnsavedAssistant>;

export const saveAssistantDrafts = (accountId: string | null, drafts: AssistantDrafts) =>
  saveTabDrafts('assistant', accountId, drafts);

export const readAssistantDrafts = (accountId: string | null) =>
  readTabDrafts<AssistantDrafts>('assistant', accountId) as AssistantDrafts;
