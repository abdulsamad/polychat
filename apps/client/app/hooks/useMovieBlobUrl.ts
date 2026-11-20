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
