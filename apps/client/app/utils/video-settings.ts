import type { VideoModelCapabilities } from 'utils';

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
  return isOffered ? duration : durations[0];
};
