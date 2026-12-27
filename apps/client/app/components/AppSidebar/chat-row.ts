export const getMoreButton = (threadId: string | undefined) =>
  threadId
    ? document.querySelector<HTMLElement>(
        `[data-thread-id="${CSS.escape(threadId)}"] [data-more-button]`
      )
    : null;

const getProjectLink = (projectId: string | undefined) =>
  projectId
    ? document.querySelector<HTMLElement>(`[data-project-id="${CSS.escape(projectId)}"] a`)
    : null;

/** For a window opened from a project's menu, which took focus with it. */
export const focusProjectRow = (projectId: string | undefined) => {
  if (document.activeElement === document.body) {
    getProjectLink(projectId)?.focus({ preventScroll: true });
  }
};

/**
 * Focuses a chat that moved, or else what it is folded away in, if its old row took focus with it.
 * What is left with focus then is the page, or on phones the sidebar.
 */
export const focusMovedChat = (threadId: string, projectId: string | undefined) => {
  const target =
    getMoreButton(threadId) ??
    getProjectLink(projectId) ??
    document.querySelector<HTMLElement>('[data-projects-toggle]');
  if (document.activeElement?.contains(target)) target?.focus({ preventScroll: true });
};
