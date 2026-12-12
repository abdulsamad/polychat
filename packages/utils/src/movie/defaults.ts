import { defaultMovieAiSettings } from './ai';
import type {
  MovieReadinessConfig,
  MovieRenderDefaults,
  MovieStory,
  MovieUniverse,
  MovieWorld,
} from './types';

export const DEFAULT_MOVIE_NEGATIVES =
  'No subtitles, captions, on-screen text, logos or watermarks.';

export const DEFAULT_MOVIE_READINESS: MovieReadinessConfig = {
  minActionWords: 6,
  wordsPerSecond: 2.5,
  speakerChangePauseSec: 0.3,
};

export const DEFAULT_MOVIE_RENDER: MovieRenderDefaults = {
  draftModel: null,
  finalModel: null,
  imageModel: null,
  aspectRatio: '16:9',
  resolution: '720p',
  generateAudio: true,
};

export const emptyMovieWorld = (): MovieWorld => ({
  characters: [],
  locations: [],
  assets: [],
  canon: [],
  arcs: [],
});

export const createMovieUniverse = ({
  id,
  now,
  ...fields
}: Partial<MovieUniverse> & { id: string; now: number }): MovieUniverse => ({
  name: 'Untitled universe',
  description: '',
  styleBlock: '',
  negativesLine: DEFAULT_MOVIE_NEGATIVES,
  language: 'en-IN',
  isTemplate: false,
  requireDraftBeforeFinal: true,
  ...fields,
  defaults: { ...DEFAULT_MOVIE_RENDER, ...fields.defaults },
  ai: fields.ai ?? defaultMovieAiSettings(),
  readinessConfig: { ...DEFAULT_MOVIE_READINESS, ...fields.readinessConfig },
  id,
  createdAt: fields.createdAt ?? now,
  updatedAt: fields.updatedAt ?? now,
});

export const createMovieStory = ({
  id,
  universeId,
  now,
  ...fields
}: Partial<MovieStory> & { id: string; universeId: string; now: number }): MovieStory => ({
  title: 'Untitled story',
  logline: '',
  kind: 'standalone',
  cast: [],
  locationIds: [],
  assetIds: [],
  arcIds: [],
  canonMode: 'current',
  sceneIds: [],
  speakerSlots: [],
  ...fields,
  id,
  universeId,
  createdAt: fields.createdAt ?? now,
  updatedAt: fields.updatedAt ?? now,
});
