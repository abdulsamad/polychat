import { useLayoutEffect, useState } from 'react';
import { useAtomValue } from 'jotai';

import { liveReplyAtom, type LiveReply } from '@/store/chat-usage';
import type { LiveFigures } from '@/utils/live-usage';

/** Often enough to look live, and slow enough to read. */
const READ_EVERY_MS = 500;

/** What the reply being written in the open chat used up to now. Undefined without one. */
const useLiveFigures = () => {
  const reply = useAtomValue(liveReplyAtom);
  const [last, setLast] = useState<{ reply: LiveReply; figures: LiveFigures }>();

  useLayoutEffect(() => {
    if (!reply) return;
    const read = () => setLast({ reply, figures: reply.read() });
    read();
    const timer = setInterval(read, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [reply]);

  return reply && last?.reply === reply ? last.figures : undefined;
};

export default useLiveFigures;
