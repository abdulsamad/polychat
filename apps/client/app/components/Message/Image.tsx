import { type SyntheticEvent, useEffect, useMemo, useState } from 'react';
import { DownloadIcon, ImageOffIcon, WandSparklesIcon } from 'lucide-react';
import { toast } from 'sonner';
import { imageDimensions } from 'utils';

import { type IImageMessage } from '@/store/index';
import { Button } from '@/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { useFileUrl } from '@/hooks/useFileUrl';
import { useIsOffline } from '@/hooks/useIsOffline';
import { PICTURE_MISSING_TEXT, pictureAsAttachment } from '@/utils/stored-files';
import {
  VIEWER_IMAGE_ATTRIBUTE,
  ImageMetadata,
  renderImageBlob,
  saveImageBlob,
} from '@/components/Message/ImageEditorDialog';

interface ImageProps {
  image: IImageMessage['image_url'];
  model: string;
  /** Opens the full screen viewer: the chat's, or the compare viewer. */
  onOpen: () => void;
  /** Sends the picture along with the next message, to be changed. */
  onEdit?: () => void;
  /** The picture's id in the viewer, so closing it can return focus here. */
  viewerId?: string;
}

const Image = ({ image, model, onOpen, onEdit, viewerId }: ImageProps) => {
  const { alt, size } = image;
  const { url, file, isMissing, isDamaged } = useFileUrl(pictureAsAttachment(image));
  const [naturalDimensions, setNaturalDimensions] = useState<[number, number]>([0, 0]);
  const [isDownloading, setIsDownloading] = useState(false);
  const [imageError, setImageError] = useState(false);
  const isOffline = useIsOffline();

  // Also tries again once the connection is back.
  useEffect(() => {
    setImageError(false);
  }, [url, isOffline]);

  const [width, height] = useMemo(() => imageDimensions(size), [size]);
  const imageUnavailable = isMissing || isDamaged || imageError || !(url || image.fileId);

  const markImageUnavailable = () => setImageError(true);

  const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    if (naturalWidth && naturalHeight) setNaturalDimensions([naturalWidth, naturalHeight]);
  };

  const downloadImage = async () => {
    if (isDownloading) return;

    setIsDownloading(true);
    try {
      saveImageBlob(await renderImageBlob({ url, size }));
    } catch (error) {
      console.error('Failed to download image:', error);
      toast.error("Couldn't download the image");
    } finally {
      setIsDownloading(false);
    }
  };

  const aspectRatio = `${image.width ?? width} / ${image.height ?? height}`;

  if (imageUnavailable) {
    // One of the site's own, as in the examples: those aren't kept in the browser.
    const isWaiting = isOffline && imageError && !isDamaged && url?.startsWith('/');
    const reason = isMissing
      ? PICTURE_MISSING_TEXT
      : isWaiting
        ? "This picture will show when you're back online."
        : 'The generated image is no longer available.';
    return (
      <div
        className="flex w-full max-w-[400px] items-center justify-center rounded-2xl border border-border/70 bg-muted/60 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ aspectRatio }}
        role="img"
        aria-label={`Image unavailable. ${reason}`}
        // The viewer can be moved on to it, and gives the focus back here.
        tabIndex={-1}
        {...(viewerId ? { [VIEWER_IMAGE_ATTRIBUTE]: viewerId } : {})}>
        <div className="flex flex-col items-center gap-2 px-4 text-center">
          <ImageOffIcon className="size-10" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">Image unavailable</p>
          <p className="text-xs">{reason}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="group w-full min-w-0 max-w-[400px]">
      <figure className="relative min-w-0">
        <button
          type="button"
          onClick={onOpen}
          {...(viewerId ? { [VIEWER_IMAGE_ATTRIBUTE]: viewerId } : {})}
          className="block w-full overflow-hidden rounded-2xl transition-[scale,box-shadow] duration-200 ease-[var(--ease-out)] hover:shadow-lg active:scale-[0.985] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="View image fullscreen">
          {url ? (
            <img
              src={url}
              alt={alt || 'Generated image'}
              width={file?.width ?? width}
              height={file?.height ?? height}
              className="block h-auto w-full rounded-2xl object-contain shadow-xl"
              onLoad={handleImageLoad}
              onError={markImageUnavailable}
              loading="lazy"
            />
          ) : (
            <span className="block w-full bg-muted/60" style={{ aspectRatio }} />
          )}
        </button>
        <Button
          variant="outline"
          size="icon"
          className="absolute right-2 top-2 bg-background/85 shadow-sm backdrop-blur-sm"
          disabled={isDownloading || !url}
          onClick={() => void downloadImage()}
          title="Download image"
          aria-label="Download image">
          <DownloadIcon />
        </Button>
        {onEdit && (
          <Button
            variant="outline"
            size="icon"
            className="absolute right-14 top-2 bg-background/85 shadow-sm backdrop-blur-sm"
            onClick={onEdit}
            title="Edit with AI"
            aria-label="Edit with AI">
            <WandSparklesIcon />
          </Button>
        )}
        <p className="mt-2 text-xs text-muted-foreground">Model: {model}</p>
        <Accordion type="single" className="w-full" collapsible>
          <AccordionItem value="prompt">
            <AccordionTrigger>Prompt</AccordionTrigger>
            <AccordionContent>
              {alt ? (
                <figcaption>{alt}</figcaption>
              ) : (
                <p>This model did not provide a revised prompt.</p>
              )}
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="metadata">
            <AccordionTrigger>Image details</AccordionTrigger>
            <AccordionContent>
              <ImageMetadata image={image} file={file} naturalDimensions={naturalDimensions} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </figure>
    </div>
  );
};

export default Image;
