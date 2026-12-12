import type { MovieAsset, MovieInsertLayout, MovieScene, MovieTake } from './types';

export type MovieExportSegment =
  | {
      kind: 'take';
      scene: MovieScene;
      number: number;
      take: MovieTake;
      durationSec: number;
    }
  | {
      kind: 'insert';
      scene: MovieScene;
      number: number;
      image: MovieAsset;
      sound?: MovieAsset;
      layout: MovieInsertLayout;
      durationSec: number;
    };

export interface MovieExportPlan {
  segments: MovieExportSegment[];
  /** Scenes that keep the story from exporting, with the reason. */
  missing: Array<{ number: number; title: string; reason: string }>;
  durationSec: number;
}

/**
 * The clips of a story in story order: each AI scene's approved video take and each insert's
 * image. Export waits until every scene has one.
 */
export const planStoryExport = (
  scenes: readonly MovieScene[],
  takes: readonly MovieTake[],
  assets: readonly MovieAsset[]
): MovieExportPlan => {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const segments: MovieExportSegment[] = [];
  const missing: MovieExportPlan['missing'] = [];
  scenes.forEach((scene, index) => {
    const number = index + 1;
    const title = scene.title || 'Untitled scene';
    if (scene.type === 'insert') {
      const image = assetById.get(scene.insert?.assetId ?? '');
      if (!image?.blobKey || image.kind !== 'image') {
        missing.push({ number, title, reason: 'Choose an image for this insert.' });
        return;
      }
      if (!(scene.durationSec > 0)) {
        missing.push({ number, title, reason: 'Give this insert a duration.' });
        return;
      }
      const sound = assetById.get(scene.insert?.soundAssetId ?? '');
      segments.push({
        kind: 'insert',
        scene,
        number,
        image,
        ...(sound?.blobKey && sound.kind === 'audio' ? { sound } : {}),
        layout: scene.insert?.layout ?? 'phone-screen',
        durationSec: scene.durationSec,
      });
      return;
    }
    const take = takes.find(({ id }) => id === scene.approvedTakeId);
    if (
      !take ||
      take.deletedAt ||
      take.status !== 'ready' ||
      !take.mediaBlobKey ||
      take.tier === 'preview'
    ) {
      missing.push({ number, title, reason: 'Approve a video take of this scene.' });
      return;
    }
    segments.push({
      kind: 'take',
      scene,
      number,
      take,
      durationSec: take.checks?.technical?.durationSec ?? take.settings.durationSec,
    });
  });
  return {
    segments,
    missing,
    durationSec: segments.reduce((total, { durationSec }) => total + durationSec, 0),
  };
};

/** Encoding details of one clip, as read from its file. */
export interface MovieClipFormat {
  video: { codec: string; width: number; height: number; description: string } | null;
  audio: { codec: string; sampleRate: number; channels: number; description: string } | null;
}

/**
 * Clips can be joined by copying their encoded data, without re-encoding, only when every clip
 * has the same video and audio encoding and nothing has to be drawn or mixed.
 */
export const canCopyClips = (
  clips: readonly MovieClipFormat[],
  {
    hasInserts,
    evenLoudness,
    endCard,
  }: { hasInserts: boolean; evenLoudness: boolean; endCard: boolean }
) => {
  if (hasInserts || evenLoudness || endCard || !clips.length) return false;
  const [first] = clips;
  if (!first.video) return false;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return clips.every((clip) => same(clip.video, first.video) && same(clip.audio, first.audio));
};
