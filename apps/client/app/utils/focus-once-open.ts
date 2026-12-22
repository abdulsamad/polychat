/**
 * Focuses a field once the dialog or drawer it is in has finished opening. A phone keyboard that
 * opens while a drawer slides up makes vaul size the drawer from its mid-slide position, so it
 * stops short. Returns a function that calls the focus off.
 */
export const focusOnceOpen = (field: HTMLElement | null | undefined, options?: FocusOptions) => {
  const surface = field?.closest<HTMLElement>('[role="dialog"]');
  const opening = surface?.getAnimations().map(({ finished }) => finished) ?? [];
  let cancelled = false;
  void Promise.allSettled(opening).then(() => {
    if (cancelled || !field?.isConnected || surface?.dataset.state === 'closed') return;
    field.focus(options);
  });
  return () => {
    cancelled = true;
  };
};
