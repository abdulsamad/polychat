import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'motion/react';

import { STREAM_FADE_MS, createFadeTracker, type FadeEntry } from '@/utils/stream-fade';

/** Text already longer than this when it first shows appears at once; only what follows fades. */
const MOUNT_FADE_MAX_CHARS = 600;

/** What `text` still has fading as it streams in, or null when nothing ever does. */
const useStreamFade = (
  text: string,
  isStreaming: boolean
): { entries: FadeEntry[]; now: number } | null => {
  const [fadeTracker] = useState(() =>
    createFadeTracker(isStreaming && text.length <= MOUNT_FADE_MAX_CHARS ? 0 : text.length)
  );
  // Kept once streaming ends: the last text lands in the same update, and still has to fade.
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) setHasStreamed(true);
  // One more render after the last fade, so the last words go back to plain text.
  const [settledRender, setSettledRender] = useState(0);
  useEffect(() => {
    if (isStreaming || !hasStreamed) return;
    const timeout = setTimeout(() => setSettledRender((count) => count + 1), STREAM_FADE_MS);
    return () => clearTimeout(timeout);
  }, [isStreaming, hasStreamed]);
  // Read once, on mount; app.css also stops the animation if it is turned on later.
  const reduceMotion = useReducedMotion();
  // Recorded once the text is on screen, so a render React drops records nothing.
  useLayoutEffect(() => {
    if (hasStreamed) fadeTracker.record(text.length, performance.now());
  }, [hasStreamed, text, fadeTracker]);

  return useMemo(() => {
    if (!hasStreamed || reduceMotion) return null;
    void settledRender;
    const now = performance.now();
    return { entries: fadeTracker.read(text.length, now), now };
  }, [hasStreamed, reduceMotion, text, fadeTracker, settledRender]);
};

export default useStreamFade;
