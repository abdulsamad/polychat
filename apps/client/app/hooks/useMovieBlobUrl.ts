import { useEffect, useState } from 'react';

import { getMovieBlob } from '@/utils/lforage';

/** A temporary object URL for stored Movie Maker media, revoked when the key changes or unmounts. */
const useMovieBlobUrl = (blobKey: string | undefined) => {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    setUrl(undefined);
    if (!blobKey) return;
    let active = true;
    let objectUrl: string | undefined;
    getMovieBlob(blobKey)
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((error) => console.error('Failed to load Movie Maker media', error));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [blobKey]);

  return url;
};

export default useMovieBlobUrl;

/**
 * Object URLs for several stored media at once, created in order so the first is ready first.
 * All are revoked together when the keys change or the caller unmounts.
 */
export const useMovieBlobUrls = (blobKeys: readonly string[]) => {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  const signature = blobKeys.join('\n');

  useEffect(() => {
    setUrls(new Map());
    const keys = signature ? signature.split('\n') : [];
    if (!keys.length) return;
    let active = true;
    const created: string[] = [];
    void (async () => {
      for (const key of keys) {
        const blob = await getMovieBlob(key);
        if (!active) return;
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        created.push(url);
        setUrls((current) => new Map(current).set(key, url));
      }
    })().catch((error) => console.error('Failed to load Movie Maker media', error));
    return () => {
      active = false;
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [signature]);

  return urls;
};
