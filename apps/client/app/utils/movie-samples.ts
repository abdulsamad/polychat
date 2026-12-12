import {
  movieSampleMediaSchema,
  type MovieIdFactory,
  type MovieSample,
  type MovieSampleMedia,
  type MovieUniverseBundle,
} from 'utils';
import { downscaleImage } from './movie-openrouter';

const manifests = new Map<string, Promise<MovieSampleMedia | null>>();

/** A response that is really the requested file, not the app shell served for a missing path. */
const isFile = (response: Response) =>
  response.ok && !response.headers.get('content-type')?.includes('text/html');

/**
 * A sample's media manifest, loaded once per session. Null when the sample ships text only or
 * its media has not been generated yet, so the sample still loads without it.
 */
export const loadSampleManifest = (sample: MovieSample) => {
  const path = sample.mediaPath;
  if (!path) return Promise.resolve(null);
  let pending = manifests.get(path);
  if (!pending) {
    pending = fetch(`${path}manifest.json`)
      .then(async (response) => {
        if (response.status === 404 || (response.ok && !isFile(response))) return null;
        if (!response.ok)
          throw new Error(`The sample media could not be loaded (${response.status}).`);
        return movieSampleMediaSchema.parse(await response.json());
      })
      .catch((error: unknown) => {
        manifests.delete(path);
        throw error;
      });
    manifests.set(path, pending);
  }
  return pending;
};

/** Download size of a sample's media in bytes. */
export const sampleMediaBytes = (media: MovieSampleMedia) =>
  [...Object.values(media.images), ...Object.values(media.keyframes)].reduce(
    (total, { bytes }) => total + bytes,
    0
  ) +
  Object.values(media.takes).reduce(
    (total, take) =>
      total + take.bytes + take.firstFrame.bytes + take.lastFrame.bytes + take.contactSheet.bytes,
    0
  );

/**
 * Builds a sample and downloads its media, four files at a time. Nothing is stored here, so a
 * failed download leaves no trace; the caller stores the blobs, then the bundle.
 */
export const prepareSample = async (
  sample: MovieSample,
  ids: { newId: MovieIdFactory; now: number },
  onProgress?: (loaded: number, total: number) => void
): Promise<{ bundle: MovieUniverseBundle; blobs: Array<[string, Blob]> }> => {
  const media = await loadSampleManifest(sample);
  const { bundle, files } = sample.create(ids, media ?? undefined);
  const total = files.reduce((sum, { bytes }) => sum + bytes, 0);
  let loaded = 0;
  onProgress?.(loaded, total);

  const blobs: Array<[string, Blob]> = [];
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const { blobKey, file, mediaType, bytes } = files[next++];
      const response = await fetch(`${sample.mediaPath}${file}`);
      if (!isFile(response)) throw new Error(`The sample file ${file} could not be downloaded.`);
      blobs.push([blobKey, new Blob([await response.arrayBuffer()], { type: mediaType })]);
      loaded += bytes;
      onProgress?.(loaded, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));

  // Rendered takes get their thumbnail when the render finishes. A sample's takes arrive
  // finished, so theirs are made here, at the same size: from a video's first frame, or from a
  // preview's own image.
  const blobByKey = new Map(blobs);
  const assets = new Map(bundle.world.assets.map((asset) => [asset.id, asset]));
  const takes = await Promise.all(
    bundle.takes.map(async (take) => {
      const source =
        take.tier === 'preview'
          ? take.mediaBlobKey
          : assets.get(take.firstFrameAssetId ?? '')?.blobKey;
      if (take.thumbnail || !source) return take;
      const frame = blobByKey.get(source);
      const thumbnail = frame
        ? await downscaleImage(frame, 480, 0.78).catch(() => undefined)
        : undefined;
      return thumbnail ? { ...take, thumbnail } : take;
    })
  );
  return { bundle: { ...bundle, takes }, blobs };
};
