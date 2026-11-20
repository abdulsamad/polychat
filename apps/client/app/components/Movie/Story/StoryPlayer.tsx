import { useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeftIcon, ChevronRightIcon, PlayIcon, XIcon } from 'lucide-react';

import type { MovieScene, MovieTake } from 'utils';
import useMovieBlobUrl from '@/hooks/useMovieBlobUrl';
import { Button } from '@/components/ui/button';
import InsertCanvas from './InsertCanvas';
import { TakeMedia, modelShortName, tierLabels } from './TakeCard';

export interface StoryPlayerItem {
  scene: MovieScene;
  number: number;
  take?: MovieTake;
  /** Insert scenes play their image the way export draws it. */
  insert?: { imageBlobKey: string; soundBlobKey?: string };
}

/**
 * Plays the approved takes in story order without exporting anything. Scenes without an approved
 * video are listed so the gaps are obvious.
 */
export const StoryPlayer = ({
  open,
  onOpenChange,
  items,
  aspectRatio,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly StoryPlayerItem[];
  aspectRatio: string;
}) => {
  const playable = items.filter(
    ({ take, insert }) =>
      Boolean(insert) || (take?.status === 'ready' && take.mediaBlobKey && take.tier !== 'preview')
  );
  const [index, setIndex] = useState(0);
  const current = playable[index];
  const url = useMovieBlobUrl(open ? current?.take?.mediaBlobKey : undefined);
  const videoRef = useRef<HTMLVideoElement>(null);
  const missing = items.filter((item) => !playable.includes(item));

  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none"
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
                  ? `${index + 1} of ${playable.length} ready to play`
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

          <div className="flex min-h-0 flex-1 items-center justify-center px-2">
            {current?.insert ? (
              <InsertCanvas
                key={`${current.scene.id}-${index}`}
                imageBlobKey={current.insert.imageBlobKey}
                soundBlobKey={current.insert.soundBlobKey}
                layout={current.scene.insert?.layout ?? 'phone-screen'}
                durationSec={current.scene.durationSec}
                aspectRatio={aspectRatio}
                playing
                onEnded={() => index < playable.length - 1 && setIndex(index + 1)}
                className="max-h-full max-w-full"
              />
            ) : current && url ? (
              <video
                key={current.take?.id}
                ref={videoRef}
                src={url}
                className="size-full rounded-lg object-contain"
                controls
                autoPlay
                playsInline
                onEnded={() => index < playable.length - 1 && setIndex(index + 1)}
              />
            ) : current ? (
              <span
                className="size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
                aria-label="Loading"
              />
            ) : (
              <p className="max-w-xs text-center text-sm text-white/70">
                No scene has an approved video take yet.
              </p>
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
                onClick={() => setIndex(index - 1)}>
                <ChevronLeftIcon />
                Previous
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-11 text-white hover:bg-white/10 hover:text-white"
                disabled={index >= playable.length - 1}
                onClick={() => setIndex(index + 1)}>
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
  return (
    <DialogPrimitive.Root open={Boolean(takes)} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content className="fixed inset-0 z-50 flex flex-col outline-none">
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
