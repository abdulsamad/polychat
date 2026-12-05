import type { MovieTakeChecks, MovieTakeSettings } from './types';

/** What the browser measured about a finished clip. */
export interface MovieMediaFacts {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

/** Short-side pixel count of the resolution labels OpenRouter uses. */
const RESOLUTION_LINES: Record<string, number> = {
  '360p': 360,
  '480p': 480,
  '540p': 540,
  '720p': 720,
  '768p': 768,
  '1080p': 1080,
  '1440p': 1440,
  '2k': 1440,
  '2160p': 2160,
  '4k': 2160,
};

const parseRatio = (value: string) => {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value.trim());
  return match ? Number(match[1]) / Number(match[2]) : undefined;
};

/**
 * Whether a clip came back as requested. Duration allows half a second (or 5%) of slack,
 * resolution 3% and aspect ratio 2%, since providers round frame counts and sizes.
 */
export const evaluateTechnicalChecks = (
  requested: Pick<MovieTakeSettings, 'durationSec' | 'resolution' | 'aspectRatio'>,
  facts: MovieMediaFacts
): NonNullable<MovieTakeChecks['technical']> => {
  const lines = RESOLUTION_LINES[requested.resolution.trim().toLowerCase()];
  const shortSide = Math.min(facts.width, facts.height);
  const ratio = parseRatio(requested.aspectRatio);
  const actualRatio = facts.height > 0 ? facts.width / facts.height : 0;
  return {
    durationSec: Math.round(facts.durationSec * 100) / 100,
    width: facts.width,
    height: facts.height,
    hasAudio: facts.hasAudio,
    durationMatches:
      Math.abs(facts.durationSec - requested.durationSec) <=
      Math.max(0.5, requested.durationSec * 0.05),
    resolutionMatches: lines ? Math.abs(shortSide - lines) <= lines * 0.03 : null,
    aspectRatioMatches: ratio ? Math.abs(actualRatio - ratio) <= ratio * 0.02 : null,
  };
};

const toDb = (value: number) => (value > 0 ? Math.max(-120, 20 * Math.log10(value)) : -120);
const roundDb = (value: number) => Math.round(value * 10) / 10;

/**
 * Peak and RMS level in dBFS, and stretches of near-silence. Silence is measured in 50 ms
 * windows below `silenceDb`; only gaps of at least `minGapSec` are reported.
 */
export const analyzeAudioSamples = (
  channels: readonly Float32Array[],
  sampleRate: number,
  { silenceDb = -50, minGapSec = 1 } = {}
): NonNullable<MovieTakeChecks['audio']> => {
  const length = Math.min(...channels.map(({ length }) => length));
  if (!channels.length || !Number.isFinite(length) || length <= 0 || sampleRate <= 0)
    return { peakDb: -120, rmsDb: -120, silentGaps: [] };

  let peak = 0;
  let sumSquares = 0;
  const window = Math.max(1, Math.round(sampleRate * 0.05));
  const silentWindows: boolean[] = [];
  let windowSquares = 0;
  let windowCount = 0;
  for (let index = 0; index < length; index++) {
    let mixed = 0;
    for (const channel of channels) {
      const value = channel[index];
      const magnitude = Math.abs(value);
      if (magnitude > peak) peak = magnitude;
      sumSquares += value * value;
      mixed += value;
    }
    mixed /= channels.length;
    windowSquares += mixed * mixed;
    windowCount += 1;
    if (windowCount === window || index === length - 1) {
      silentWindows.push(toDb(Math.sqrt(windowSquares / windowCount)) < silenceDb);
      windowSquares = 0;
      windowCount = 0;
    }
  }

  const windowSec = window / sampleRate;
  const silentGaps: Array<{ startSec: number; endSec: number }> = [];
  let start = -1;
  for (let index = 0; index <= silentWindows.length; index++) {
    const silent = index < silentWindows.length && silentWindows[index];
    if (silent && start === -1) start = index;
    if (!silent && start !== -1) {
      const startSec = start * windowSec;
      const endSec = Math.min(index * windowSec, length / sampleRate);
      if (endSec - startSec >= minGapSec)
        silentGaps.push({
          startSec: Math.round(startSec * 100) / 100,
          endSec: Math.round(endSec * 100) / 100,
        });
      start = -1;
    }
  }

  return {
    peakDb: roundDb(toDb(peak)),
    rmsDb: roundDb(toDb(Math.sqrt(sumSquares / (length * channels.length)))),
    silentGaps,
  };
};

/**
 * The gain that brings a clip's measured RMS level to the target, within limits. Near-silent clips
 * are left alone so background hiss is never boosted.
 */
export const loudnessGainDb = (
  rmsDb: number | undefined,
  { targetDb = -20, maxBoostDb = 12, maxCutDb = 12 } = {}
) => {
  if (rmsDb === undefined || !Number.isFinite(rmsDb) || rmsDb <= -60) return 0;
  return Math.round(Math.max(-maxCutDb, Math.min(maxBoostDb, targetDb - rmsDb)) * 10) / 10;
};

/** A short summary of what the free checks found, for badges. */
export const summarizeChecks = (checks: MovieTakeChecks | undefined) => {
  const notes: string[] = [];
  const technical = checks?.technical;
  if (technical) {
    if (!technical.durationMatches) notes.push(`Runs ${technical.durationSec}s`);
    if (technical.resolutionMatches === false) notes.push(`${technical.width}x${technical.height}`);
    if (technical.aspectRatioMatches === false) notes.push('Wrong shape');
    if (!technical.hasAudio) notes.push('No audio');
  }
  const audio = checks?.audio;
  if (audio) {
    if (audio.rmsDb <= -60) notes.push('Silent audio');
    if (audio.peakDb >= -0.5) notes.push('Audio clipping');
    if (audio.silentGaps.length)
      notes.push(
        `${audio.silentGaps.length} silent gap${audio.silentGaps.length === 1 ? '' : 's'}`
      );
  }
  return notes;
};
