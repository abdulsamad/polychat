import { useEffect } from 'react';
import { ImageOffIcon } from 'lucide-react';

import type { IImageMessage } from '@/store';
import { useFileUrl } from '@/hooks/useFileUrl';
import { cn } from '@/utils';
import { PICTURE_MISSING_TEXT, pictureAsAttachment } from '@/utils/stored-files';

interface ComparePictureProps {
  image: IImageMessage['image_url'];
  alt: string;
  className: string;
  /** Also for one that is no longer in this browser. */
  onError?: () => void;
  /** The id of the text that says it is gone, for a control around it that has a label of its own. */
  missingId?: string;
}

/** A generated picture alone, wherever it is kept. */
const ComparePicture = ({ image, alt, className, onError, missingId }: ComparePictureProps) => {
  const { url, isMissing, isDamaged } = useFileUrl(pictureAsAttachment(image));
  const isGone = isMissing || isDamaged;

  useEffect(() => {
    if (isGone) onError?.();
    // Only that it is gone matters, not a new function to say so with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGone]);

  return url ? (
    <img src={url} alt={alt} className={className} onError={onError} />
  ) : (
    <span className={cn(isGone && 'flex items-center justify-center', className)}>
      {isGone && (
        <>
          <ImageOffIcon className="size-5 text-muted-foreground" aria-hidden="true" />
          <span id={missingId} className="sr-only">
            {PICTURE_MISSING_TEXT}
          </span>
        </>
      )}
    </span>
  );
};

export default ComparePicture;
