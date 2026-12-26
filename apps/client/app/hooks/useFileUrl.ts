import { useCallback, useSyncExternalStore } from 'react';
import type { ImageAttachment } from 'utils';

import { getFileUrlKey, holdFileUrl, peekFileUrl } from '@/utils/file-urls';
import { isPointer } from '@/utils/stored-files';

const noop = () => {};

/**
 * The address a picture is shown from, wherever it is kept: its data URL, or one shared by all that
 * show it. `file` is set for a picture kept apart, once it was read; until then `url` is empty.
 */
export const useFileUrl = (picture: ImageAttachment) => {
  const key = isPointer(picture) ? getFileUrlKey(picture) : undefined;
  const subscribe = useCallback(
    (onRead: () => void) => (key ? holdFileUrl(key, picture, onRead) : noop),
    // The key names all of the picture that is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]
  );
  const file = useSyncExternalStore(
    subscribe,
    () => (key ? peekFileUrl(key) : undefined),
    // Only an export is drawn this way, and its pictures are in it already, but for those gone.
    () => (key ? null : undefined)
  );
  return {
    url: picture.dataUrl || file?.url || '',
    file: file ?? undefined,
    isMissing: file === null,
    /** The browser couldn't open it, which the page would find out only once it is on screen. */
    isDamaged: Boolean(file && !file.width),
  };
};
