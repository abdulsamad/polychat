import { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  PlayIcon,
  RotateCcwIcon,
  XIcon,
} from 'lucide-react';

import type { MovieAsset, MovieScene, MovieTake } from 'utils';
import { cn } from '@/utils';
import { useMovieBlobUrls } from '@/hooks/useMovieBlobUrl';
import { Button } from '@/components/ui/button';
import { useBackDismissRef } from '@/hooks/useBackDismiss';
import InsertCanvas from './InsertCanvas';
import { TakeMedia, modelShortName, tierLabels } from './TakeCard';

export interface StoryPlayerItem {
  scene: MovieScene;
  number: number;
  take?: MovieTake;
  /** Insert scenes play their image the way export draws it. */
  insert?: { imageBlobKey: string; soundBlobKey?: string };
}

/** A story's scenes in order, each with its approved take, or its picture when it is an insert. */
export const storyPlayerItems = (
  scenes: readonly MovieScene[],
  takes: readonly MovieTake[],
  assets: ReadonlyMap<string, MovieAsset>
): StoryPlayerItem[] =>
  scenes.map((scene, index) => {
    const take = takes.find(({ id }) => id === scene.approvedTakeId);
    const image = assets.get(scene.insert?.assetId ?? '');
    const sound = assets.get(scene.insert?.soundAssetId ?? '');
    return {
      scene,
      number: index + 1,
      take: take && !take.deletedAt ? take : undefined,
      ...(scene.type === 'insert' && image?.blobKey
        ? { insert: { imageBlobKey: image.blobKey, soundBlobKey: sound?.blobKey } }
        : {}),
    };
  });

/**
 * Plays the approved takes in story order without exporting anything. Scenes without an approved
 * video are listed so the gaps are obvious.
 *
 * Every clip plays in the same video element: a phone allows sound only after a tap, and swapping
 * the source of an element it already allowed keeps that permission, so the story plays through.
 */
export const StoryPlayer = ({
  open,
  onOpenChange,
  items,
  aspectRatio,
  onExport,
  mediaUrls,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly StoryPlayerItem[];
  aspectRatio: string;
  /** Offered when the story has played to the end and is ready to export. */
  onExport?: () => void;
  /** URLs of served media by blob key, for a story that is not stored, like the showcase. */
  mediaUrls?: ReadonlyMap<string, string>;
}) => {
  const playable = useMemo(
    () =>
      items.filter(
        ({ take, insert }) =>
          Boolean(insert) ||
          (take?.status === 'ready' && take.mediaBlobKey && take.tier !== 'preview')
      ),
    [items]
  );
  const [index, setIndex] = useState(0);
  const [ended, setEnded] = useState(false);
  const current = playable[index];
  // Every stored clip is loaded once the player opens, so the next scene starts without a wait.
  const storedUrls = useMovieBlobUrls(
    open && !mediaUrls
      ? playable.flatMap(({ take, insert }) =>
          !insert && take?.mediaBlobKey ? [take.mediaBlobKey] : []
        )
      : []
  );
  const urls = mediaUrls ?? storedUrls;
  const url = current?.take?.mediaBlobKey ? urls.get(current.take.mediaBlobKey) : undefined;
  const videoRef = useRef<HTMLVideoElement>(null);
  const contentRef = useBackDismissRef<HTMLDivElement>();
  const fillRef = useRef<HTMLSpanElement>(null);
  const missing = items.filter((item) => !playable.includes(item));
  const showsVideo = Boolean(current && !current.insert && url);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setEnded(false);
  }, [open]);

  const jump = (next: number) => {
    setEnded(false);
    setIndex(next);
  };
  const advance = () => (index < playable.length - 1 ? setIndex(index + 1) : setEnded(true));

  // A new source plays at once. If the browser refuses sound without a tap, the controls stay up.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!showsVideo || ended) {
      video.pause();
      return;
    }
    void video.play().catch(() => undefined);
  }, [url, index, showsVideo, ended]);

  // The current segment fills with the clip, drawn straight to the bar so it never re-renders.
  useEffect(() => {
    if (!open || !current || ended) return;
    const startedAt = performance.now();
    let frame = 0;
    const tick = () => {
      const fill = fillRef.current;
      const video = videoRef.current;
      const share = current.insert
        ? (performance.now() - startedAt) / Math.max(current.scene.durationSec * 1000, 1)
        : video?.duration
          ? video.currentTime / video.duration
          : 0;
      if (fill) fill.style.transform = `scaleX(${Math.min(1, share)})`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [open, current, ended]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          ref={contentRef}
          className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 motion-reduce:animate-none"
          onOpenAutoFocus={(event) => event.preventDefault()}>
          <header className="flex items-center gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-sm font-semibold">
                {current
                  ? `${current.number}. ${current.scene.title || 'Untitled scene'}`
                  : 'Nothing to play yet'}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-xs text-white/60 tabular-nums">
                {current
                  ? `Scene ${current.number} of ${items.length}`
                  : 'Approve a take in each scene to play the story.'}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-10 text-white hover:bg-white/10 hover:text-white"
                aria-label="Close player">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>

          {playable.length > 1 && (
            <ol className="flex gap-1 px-4" aria-label="Scenes">
              {playable.map((item, position) => (
                <li
                  key={item.scene.id}
                  className="min-w-0 basis-0"
                  style={{ flexGrow: item.scene.durationSec || 1 }}>
                  <button
                    type="button"
                    className="flex h-6 w-full items-center focus-visible:outline-none pointer-coarse:h-9 [&:focus-visible>span]:ring-2 [&:focus-visible>span]:ring-white"
                    aria-label={`Play scene ${item.number}: ${item.scene.title || 'Untitled scene'}`}
                    aria-current={position === index ? 'step' : undefined}
                    onClick={() => jump(position)}>
                    <span className="relative h-1 w-full overflow-hidden rounded-full bg-white/25">
                      <span
                        ref={position === index ? fillRef : undefined}
                        className="absolute inset-0 origin-left rounded-full bg-white"
                        style={{
                          transform: `scaleX(${position < index || (ended && position === index) ? 1 : 0})`,
                        }}
                      />
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
            <video
              ref={videoRef}
              src={url}
              className={cn('size-full rounded-lg object-contain', !showsVideo && 'hidden')}
              controls
              autoPlay
              playsInline
              preload="auto"
              onEnded={advance}
            />
            {current?.insert ? (
              <InsertCanvas
                key={`${current.scene.id}-${index}`}
                imageBlobKey={current.insert.imageBlobKey}
                soundBlobKey={current.insert.soundBlobKey}
                imageUrl={mediaUrls?.get(current.insert.imageBlobKey)}
                soundUrl={
                  current.insert.soundBlobKey
                    ? mediaUrls?.get(current.insert.soundBlobKey)
                    : undefined
                }
                layout={current.scene.insert?.layout ?? 'phone-screen'}
                durationSec={current.scene.durationSec}
                aspectRatio={aspectRatio}
                playing={!ended}
                onEnded={advance}
                className="max-h-full max-w-full"
              />
            ) : current && !url ? (
              <span
                className="size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
                aria-label="Loading"
              />
            ) : !current ? (
              <p className="max-w-xs text-center text-sm text-white/70">
                No scene has an approved video take yet.
              </p>
            ) : null}
            {ended && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 animate-in fade-in-0 motion-reduce:animate-none">
                <p className="text-sm text-white/70">That's the story so far.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-11"
                    onClick={() => jump(0)}>
                    <RotateCcwIcon />
                    Play again
                  </Button>
                  {onExport && (
                    <Button type="button" className="h-11" onClick={onExport}>
                      <DownloadIcon />
                      Export
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          <footer className="flex flex-col gap-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
            {missing.length > 0 && (
              <p className="text-center text-xs text-white/60">
                Skipped, nothing approved yet: {missing.map(({ number }) => number).join(', ')}
              </p>
            )}
            <div className="flex items-center justify-center gap-3">
              <Button
                type="button"
                variant="ghost"
                className="h-11 text-white hover:bg-white/10 hover:text-white"
                disabled={index === 0}
                onClick={() => jump(index - 1)}>
                <ChevronLeftIcon />
                Previous
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-11 text-white hover:bg-white/10 hover:text-white"
                disabled={index >= playable.length - 1}
                onClick={() => jump(index + 1)}>
                Next
                <ChevronRightIcon />
              </Button>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

/** Two takes of a scene together: stacked on phones, side by side on wider screens. */
export const TakeComparison = ({
  takes,
  onOpenChange,
}: {
  takes: [MovieTake, MovieTake] | null;
  onOpenChange: (open: boolean) => void;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useBackDismissRef<HTMLDivElement>();
  return (
    <DialogPrimitive.Root open={Boolean(takes)} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          ref={contentRef}
          className="fixed inset-0 z-50 flex flex-col outline-none">
          <header className="flex items-center gap-3 border-b border-border px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3">
            <DialogPrimitive.Title className="flex-1 text-sm font-semibold">
              Compare takes
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Two takes of the same scene.
            </DialogPrimitive.Description>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                containerRef.current?.querySelectorAll('video').forEach((video) => {
                  video.currentTime = 0;
                  void video.play();
                })
              }>
              <PlayIcon />
              Play both
            </Button>
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-10"
                aria-label="Close comparison">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div
            ref={containerRef}
            className="grid min-h-0 flex-1 auto-rows-min gap-4 overflow-y-auto p-4 md:grid-cols-2 md:auto-rows-auto">
            {takes?.map((take, index) => (
              <section
                key={take.id}
                className="flex flex-col gap-2"
                aria-label={`Take ${index + 1}`}>
                <p className="text-sm font-medium">
                  {String.fromCharCode(65 + index)}. {tierLabels[take.tier]}{' '}
                  <span className="font-normal text-muted-foreground">
                    {modelShortName(take.model)}
                  </span>
                </p>
                <TakeMedia take={take} autoLoad />
              </section>
            ))}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
