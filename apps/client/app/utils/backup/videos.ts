import {
  isRecordId,
  getSavedVideo,
  getSavedVideoBytes,
  getShownSavedVideos,
  MAX_SAVED_VIDEO_BYTES,
  saveVideo,
} from '@/utils/lforage';

import { defineSection, isStoredMedia, plural, withMediaType, type StoredMedia } from './section';

/**
 * The browser's own copies of videos made in chats. Without them a chat still plays its videos
 * until the provider removes them. A copy already here is never written again.
 */
export const videosSection = defineSection<StoredMedia>({
  label: 'Saved videos',
  version: 1,
  describe: plural('video'),
  read: async function* () {
    for (const key of await getShownSavedVideos()) {
      const blob = await getSavedVideo(key);
      if (blob) yield { key, blob };
    }
  },
  media: {
    measure: async () => {
      const jobIds = await getShownSavedVideos();
      let bytes = 0;
      for (const jobId of jobIds) bytes += (await getSavedVideo(jobId))?.size ?? 0;
      return { count: jobIds.length, bytes };
    },
  },
  parse: (value) =>
    isStoredMedia(value) && isRecordId(value.key)
      ? withMediaType(value, ['video'], 'video/mp4')
      : null,
  createRestorer: ({ write }) => ({
    add: async (items) => {
      let added = 0;
      let kept = 0;
      let failed = 0;
      let note: string | undefined;
      for (const { key, blob } of items) {
        await write(async () => {
          if (await getSavedVideo(key)) {
            kept += 1;
            return;
          }
          const result = await saveVideo(key, blob);
          if (result === 'saved') added += 1;
          else failed += 1;
          if (result === 'failed') note = "This browser couldn't save them all.";
          if (result === 'full') {
            const isAtLimit = (await getSavedVideoBytes()) + blob.size > MAX_SAVED_VIDEO_BYTES;
            note = `There is no room left for more videos in this browser.${isAtLimit ? ` It keeps up to ${MAX_SAVED_VIDEO_BYTES / 1024 / 1024} MB of them.` : ''}`;
          }
        });
      }
      return { added, kept, failed, note };
    },
  }),
});
