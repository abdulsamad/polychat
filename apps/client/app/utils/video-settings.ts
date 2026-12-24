import {
  estimateVideoCost,
  getVideoDefaults,
  type ImageAttachment,
  type VideoModelCapabilities,
} from 'utils';

import type { IBaseModelConfig } from '@/store';

/** Clip options a video model offers, with fallbacks for models that do not report them. */
export const getVideoSettingOptions = (capabilities?: VideoModelCapabilities) => ({
  durations: capabilities?.durations?.length ? capabilities.durations : [4, 5, 6, 8, 10, 15],
  resolutions: capabilities?.resolutions?.length
    ? capabilities.resolutions
    : ['480p', '720p', '1080p'],
  aspectRatios: capabilities?.aspectRatios?.length
    ? capabilities.aspectRatios
    : ['16:9', '9:16', '1:1'],
});

/**
 * The clip length to use: the one chosen, unless the model is known not to offer it. Chats saved
 * before `-1` ("let the model decide") was left out of the lengths may still hold it.
 */
export const getVideoDuration = (
  duration: number | undefined,
  capabilities?: VideoModelCapabilities
) => {
  const { durations } = getVideoSettingOptions(capabilities);
  const isOffered =
    duration !== undefined &&
    (capabilities?.durations?.length ? durations.includes(duration) : duration >= 1);
  return isOffered ? duration : getVideoDefaults(capabilities).duration;
};

/** The clip a chat asks for: its own settings, and the model's defaults for any left unset. */
export const getVideoSettings = (
  { duration, resolution, aspectRatio, generateAudio }: IBaseModelConfig,
  capabilities?: VideoModelCapabilities
) => {
  const defaults = getVideoDefaults(capabilities);
  return {
    duration: getVideoDuration(duration, capabilities),
    resolution: resolution ?? defaults.resolution,
    aspectRatio: aspectRatio ?? defaults.aspectRatio,
    generateAudio: generateAudio ?? defaults.generateAudio,
  };
};

/** What a clip should cost, in words. Undefined for models that list no price for it. */
export const getVideoPrice = (
  modelConfig: IBaseModelConfig,
  capabilities: VideoModelCapabilities | undefined,
  files: readonly Pick<ImageAttachment, 'mediaType'>[] = []
) => {
  // A video sent along has a price of its own, which isn't listed per clip.
  if (files.some(({ mediaType }) => mediaType.startsWith('video/'))) return undefined;
  const { duration, resolution, generateAudio } = getVideoSettings(modelConfig, capabilities);
  const { usd, ...estimate } = estimateVideoCost(capabilities?.pricingSkus, {
    durationSec: duration,
    resolution,
    generateAudio,
    referenceCount: files.length,
  });
  if (usd === undefined) return undefined;
  // Rounded up, so a clip never costs more than it said.
  const amount = (Math.ceil(Math.round(usd * 1e4) / 100) / 100).toFixed(2);
  return `${'isUpperBound' in estimate && estimate.isUpperBound ? 'up to' : 'about'} $${amount}`;
};

/** Adds a price, when there is one, to the name of an action that pays for a video. */
export const withPrice = (label: string, price?: string) => (price ? `${label} - ${price}` : label);

/** A shape such as "9:16" as a width and height, for laying a clip out before it exists. */
export const getVideoShape = (aspectRatio?: string) => {
  const [, width, height] = /^(\d+):(\d+)$/.exec(aspectRatio ?? '') ?? [];
  return Number(width) && Number(height) ? { width: Number(width), height: Number(height) } : {};
};

/** As large as the column and the screen allow, in the clip's own shape. */
export const getPlayerStyle = (ratio: number) => ({
  aspectRatio: ratio,
  width: `min(100%, calc(min(55dvh, 40rem) * ${ratio}))`,
});
