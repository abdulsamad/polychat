import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';

import type { MovieInsertLayout } from 'utils';
import { cn } from '@/utils';
import useMovieBlobUrl from '@/hooks/useMovieBlobUrl';
import { drawInsertFrame, outputSize } from '@/utils/movie-insert';

/**
 * Plays an insert scene the way export will render it: the same drawing, at the story's shape.
 * Calls `onEnded` after the scene's duration while playing.
 */
const InsertCanvas = ({
  imageBlobKey,
  soundBlobKey,
  imageUrl: servedImageUrl,
  soundUrl: servedSoundUrl,
  layout,
  durationSec,
  aspectRatio,
  playing,
  onEnded,
  className,
}: {
  imageBlobKey?: string;
  soundBlobKey?: string;
  /** Served media used instead of the stored blobs, for a story that is not stored. */
  imageUrl?: string;
  soundUrl?: string;
  layout: MovieInsertLayout;
  durationSec: number;
  aspectRatio: string;
  playing: boolean;
  onEnded?: () => void;
  className?: string;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const storedImageUrl = useMovieBlobUrl(servedImageUrl ? undefined : imageBlobKey);
  const storedSoundUrl = useMovieBlobUrl(playing && !servedSoundUrl ? soundBlobKey : undefined);
  const imageUrl = servedImageUrl ?? storedImageUrl;
  const soundUrl = playing ? (servedSoundUrl ?? storedSoundUrl) : undefined;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const reduceMotion = useReducedMotion();
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const { width, height } = outputSize(aspectRatio, '540p');

  useEffect(() => {
    setImage(null);
    if (!imageUrl) return;
    const element = new Image();
    element.onload = () => setImage(element);
    element.src = imageUrl;
  }, [imageUrl]);

  useEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (!context || !image) return;
    if (!playing) {
      drawInsertFrame(context, image, layout, 0, width, height);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = (now - start) / (durationSec * 1000);
      drawInsertFrame(context, image, layout, reduceMotion ? 0 : progress, width, height);
      if (progress >= 1) {
        endedRef.current?.();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [durationSec, height, image, layout, playing, reduceMotion, width]);

  return (
    <>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        role="img"
        aria-label="Insert preview"
        className={cn('rounded-lg bg-black', className)}
        style={{ aspectRatio: `${width} / ${height}` }}
      />
      {playing && soundUrl && <audio src={soundUrl} autoPlay />}
    </>
  );
};

export default InsertCanvas;
