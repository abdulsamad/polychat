import type { ImageAttachment } from 'utils';

import { isEmptyDraft } from '@/utils/editor-html';
import { isPointer } from '@/utils/stored-files';

/**
 * What the chat composer holds, kept for this tab so a reload doesn't lose it. Per tab, or two tabs
 * would write over each other. Files are pointers here: their content is in the database.
 */
const KEY = 'polychat-composer-draft';

export interface ComposerDraft {
  html: string;
  files: ImageAttachment[];
  /** Names of files that aren't stored (yet), so a reload can say which are gone. */
  notKept: string[];
}

export const saveComposerDraft = (accountId: string | null, draft: ComposerDraft | null) => {
  try {
    if (
      !accountId ||
      !draft ||
      (isEmptyDraft(draft.html) && !draft.files.length && !draft.notKept.length)
    ) {
      sessionStorage.removeItem(KEY);
    } else sessionStorage.setItem(KEY, JSON.stringify({ accountId, ...draft }));
  } catch {
    // It didn't fit, or there is no sessionStorage. An older draft must not come back in its place.
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing to clear.
    }
  }
};

const isSavedFile = (value: unknown): value is ImageAttachment => {
  const file = value as Partial<ImageAttachment> | null;
  return (
    typeof file?.id === 'string' &&
    typeof file.name === 'string' &&
    typeof file.mediaType === 'string' &&
    typeof file.size === 'number' &&
    isPointer(file as ImageAttachment)
  );
};

export const readComposerDraft = (accountId: string | null): ComposerDraft | null => {
  if (!accountId) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved?.accountId !== accountId || typeof saved.html !== 'string') return null;
    const { html, files, notKept } = saved;
    return {
      html,
      files: Array.isArray(files) ? files.filter(isSavedFile) : [],
      notKept: Array.isArray(notKept) ? notKept.filter((name) => typeof name === 'string') : [],
    };
  } catch {
    return null;
  }
};

export const describeLostFiles = (names: readonly string[], when = ' in the reload') =>
  names.length
    ? `${names.join(', ')} ${names.length === 1 ? "wasn't" : "weren't"} kept${when}. Attach ${names.length === 1 ? 'it' : 'them'} again.`
    : undefined;
