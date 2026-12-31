/** AbortSignal.any, which Safari before 17.4 lacks. */
export const anySignal = (signals: AbortSignal[]) => {
  if ('any' in AbortSignal) return AbortSignal.any(signals);
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) controller.abort(signal.reason);
    else {
      signal.addEventListener('abort', () => controller.abort(signal.reason), {
        once: true,
        signal: controller.signal,
      });
    }
  }
  return controller.signal;
};
