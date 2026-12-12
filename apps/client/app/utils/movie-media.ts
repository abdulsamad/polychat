import type { MovieAssetKind } from 'utils';

export const MOVIE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MOVIE_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const MOVIE_AUDIO_TYPES = [
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
];
/** Other names browsers give the same formats, such as Safari's audio/x-m4a for .m4a files. */
const MEDIA_TYPE_ALIASES: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg',
  'video/x-m4v': 'video/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/mp3': 'audio/mpeg',
  'audio/x-mp3': 'audio/mpeg',
  'audio/x-aac': 'audio/aac',
};
/** For files whose type the browser leaves empty or does not recognize. */
const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
};
export const MOVIE_ASSET_ACCEPT = [
  ...MOVIE_IMAGE_TYPES,
  ...MOVIE_VIDEO_TYPES,
  ...MOVIE_AUDIO_TYPES,
  ...Object.keys(MEDIA_TYPE_ALIASES),
  ...Object.keys(EXTENSION_TYPES).map((extension) => `.${extension}`),
].join(',');

const MB = 1024 * 1024;
/** Media is stored on this device, so files are capped to keep storage predictable. */
const MAX_BYTES: Record<MovieAssetKind, number> = {
  image: 20 * MB,
  video: 200 * MB,
  audio: 50 * MB,
};

export const movieAssetKindOf = (mediaType: string): MovieAssetKind | null => {
  if (MOVIE_IMAGE_TYPES.includes(mediaType)) return 'image';
  if (MOVIE_VIDEO_TYPES.includes(mediaType)) return 'video';
  if (MOVIE_AUDIO_TYPES.includes(mediaType)) return 'audio';
  return null;
};

export interface MovieMediaInfo {
  kind: MovieAssetKind;
  mediaType: string;
  size: number;
  width?: number;
  height?: number;
  durationSec?: number;
}

const readElementMetadata = (file: File, kind: 'video' | 'audio') =>
  new Promise<{ width?: number; height?: number; durationSec?: number }>((resolve, reject) => {
    const element = document.createElement(kind);
    const url = URL.createObjectURL(file);
    const cleanUp = () => {
      clearTimeout(timeout);
      URL.revokeObjectURL(url);
      element.removeAttribute('src');
      element.load();
    };
    const timeout = setTimeout(() => {
      cleanUp();
      reject(new Error(`${file.name} could not be read.`));
    }, 10000);
    element.preload = 'metadata';
    element.onloadedmetadata = () => {
      const durationSec = Number.isFinite(element.duration) ? element.duration : undefined;
      const video = kind === 'video' ? (element as HTMLVideoElement) : null;
      cleanUp();
      resolve({
        durationSec,
        ...(video ? { width: video.videoWidth, height: video.videoHeight } : {}),
      });
    };
    element.onerror = () => {
      cleanUp();
      reject(new Error(`${file.name} could not be read.`));
    };
    element.src = url;
  });

/** A file's media type in the form this app stores, from its type or else its extension. */
export const movieMediaTypeOf = (file: Pick<File, 'name' | 'type'>) => {
  const named = MEDIA_TYPE_ALIASES[file.type] ?? file.type;
  if (movieAssetKindOf(named)) return named;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TYPES[extension] ?? named;
};

/** Checks a file's type and size and reads its dimensions or duration. */
export const readMovieMedia = async (file: File): Promise<MovieMediaInfo> => {
  const mediaType = movieMediaTypeOf(file);
  const kind = movieAssetKindOf(mediaType);
  if (!kind) throw new Error(`${file.name} is not a supported image, video or audio file.`);
  if (!file.size) throw new Error(`${file.name} is empty.`);
  if (file.size > MAX_BYTES[kind])
    throw new Error(`${file.name} is larger than ${MAX_BYTES[kind] / MB} MB.`);

  const base = { kind, mediaType, size: file.size };
  if (kind === 'image') {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new Error(`${file.name} could not be read as an image.`);
    });
    const info = { ...base, width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return info;
  }
  return { ...base, ...(await readElementMetadata(file, kind)) };
};

/** A readable asset name from a file name. */
export const assetNameFromFile = (file: File) =>
  file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'Untitled asset';
