import { useEffect, useMemo, useState } from 'react';
import { PlayIcon } from 'lucide-react';

import { MOVIE_SAMPLES, type MovieSampleBuild } from 'utils';
import { loadSampleManifest } from '@/utils/movie-samples';
import { Button } from '@/components/ui/button';
import { StoryPlayer, storyPlayerItems } from './Story/StoryPlayer';

const sample = MOVIE_SAMPLES[0];

/**
 * The sample's finished story, played straight from its served files. Nothing is stored, and
 * no clip downloads until the player opens. Shows nothing when the sample has no clips.
 */
const SampleShowcase = () => {
  const [build, setBuild] = useState<MovieSampleBuild | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!sample) return;
    let active = true;
    loadSampleManifest(sample)
      .then((media) => {
        if (!active || !media || !Object.keys(media.takes).length) return;
        setBuild(sample.create({ newId: () => crypto.randomUUID(), now: Date.now() }, media));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const showcase = useMemo(() => {
    if (!build || !sample?.mediaPath) return null;
    const { bundle, files } = build;
    const story = bundle.stories[0];
    if (!story) return null;
    const sceneById = new Map(bundle.scenes.map((scene) => [scene.id, scene]));
    const scenes = story.sceneIds.flatMap((id) => sceneById.get(id) ?? []);
    const assets = new Map(bundle.world.assets.map((asset) => [asset.id, asset]));
    const items = storyPlayerItems(scenes, bundle.takes, assets);
    const mediaUrls = new Map(
      files.map(({ blobKey, file }) => [blobKey, `${sample.mediaPath}${file}`])
    );
    const opening = items.find(({ take }) => take?.firstFrameAssetId)?.take;
    const posterKey = assets.get(opening?.firstFrameAssetId ?? '')?.blobKey;
    const seconds = scenes.reduce((total, { durationSec }) => total + durationSec, 0);
    return {
      story,
      items,
      mediaUrls,
      poster: posterKey ? mediaUrls.get(posterKey) : undefined,
      minutes: Math.max(1, Math.round(seconds / 60)),
      aspectRatio: bundle.universe.defaults.aspectRatio,
      universeName: bundle.universe.name,
    };
  }, [build]);

  if (!showcase) return null;

  return (
    <section
      aria-labelledby="movie-showcase"
      className="grid overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <button
        type="button"
        className="group relative block aspect-video w-full overflow-hidden bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label={`Watch ${showcase.story.title}`}
        onClick={() => setOpen(true)}>
        {showcase.poster && (
          <img
            src={showcase.poster}
            alt=""
            className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out)] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-[1.02]"
          />
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/20">
          <span className="flex size-14 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
            <PlayIcon className="ml-0.5 size-6 fill-current" />
          </span>
        </span>
      </button>
      <div className="flex flex-col justify-center gap-3 p-4 sm:p-6">
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Made with Movie Maker
          </p>
          <h2
            id="movie-showcase"
            className="mt-1 text-lg leading-snug font-semibold tracking-tight">
            {showcase.story.title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            A {showcase.minutes}-minute {showcase.universeName} short. Load the sample universe to
            see the characters, places and scenes behind it.
          </p>
        </div>
        <Button type="button" className="self-start" onClick={() => setOpen(true)}>
          <PlayIcon />
          Watch the short
        </Button>
      </div>
      <StoryPlayer
        open={open}
        onOpenChange={setOpen}
        items={showcase.items}
        aspectRatio={showcase.aspectRatio}
        mediaUrls={showcase.mediaUrls}
      />
    </section>
  );
};

export default SampleShowcase;
