import { SavedReportsError } from '@/utils/saved-reports/list';

/**
 * The scrolling part under the heading, the same in every view. `relative` keeps its screen reader
 * text inside it, or the whole dialog could scroll and hide the heading.
 */
export const bodyClassName =
  'relative flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto overscroll-contain p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-5';

/** "Monthly sales is saved", which offers to open it. */
export const SAVED_TOAST_ID = 'saved-report';

export const describeSaveError = (problem: string, error: unknown) => {
  if (error instanceof SavedReportsError) return error.message;
  console.error(problem, error);
  const isFull = error instanceof DOMException && error.name === 'QuotaExceededError';
  return `${problem} ${isFull ? 'Your browser is out of space. Delete chats with large files or videos, then try again.' : 'Try again.'}`;
};
