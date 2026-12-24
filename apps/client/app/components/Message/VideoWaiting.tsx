import { useEffect, useState, type ReactNode } from 'react';

import { getPlayerStyle } from '@/utils/video-settings';
import { Card, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

const formatClock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

interface VideoWaitingProps {
  title: string;
  /** After the time so far. */
  note?: string;
  /** Unset before the provider has the job: the time counts from now. */
  startedAt?: number;
  /** The clip's shape, so it lands in the space its card held. */
  ratio: number;
  children?: ReactNode;
}

/** A video being made, from the moment it is asked for until it can be played. */
const VideoWaiting = ({ title, note, startedAt, ratio, children }: VideoWaitingProps) => {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(mountedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Card className="flex min-h-48 min-w-0 bg-muted shadow-none" style={getPlayerStyle(ratio)}>
      <CardContent className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-5 text-center">
        <Spinner className="size-7 text-primary" aria-hidden="true" />
        <p className="text-sm font-medium">{title}</p>
        {/* Never in a live region: it would be read out every second. */}
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatClock(now - (startedAt ?? mountedAt))} so far.{note && ` ${note}`}
        </p>
        {children}
      </CardContent>
    </Card>
  );
};

export default VideoWaiting;
