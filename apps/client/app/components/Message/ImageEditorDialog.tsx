import { useMemo, useState, type ComponentProps } from 'react';
import {
  CopyIcon,
  DownloadIcon,
  FlipHorizontal2Icon,
  FlipVertical2Icon,
  RotateCcwIcon,
  RotateCwIcon,
  ShareIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/utils';
import ZoomableImage from '@/components/Message/ZoomableImage';

type EditorImage = IImageMessage['image_url'];

interface RenderOptions {
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  filter?: string;
}

/** Draws the image with any edits applied, for download, copy and share. */
export const renderImageBlob = async (
  { url, size }: Pick<EditorImage, 'url' | 'size'>,
  { rotation = 0, flipX = false, flipY = false, filter = 'none' }: RenderOptions = {}
) => {
  const [width, height] = imageDimensions(size);
  const source = new window.Image();
  source.crossOrigin = 'anonymous';
  const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
    source.onload = () => resolve(source);
    source.onerror = () => reject(new Error('Image failed to load'));
  });
  source.src = url;
  const loadedImage = await loaded;
  const sourceWidth = loadedImage.naturalWidth || width;
  const sourceHeight = loadedImage.naturalHeight || height;
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const isQuarterTurn = normalizedRotation === 90 || normalizedRotation === 270;
  const canvas = document.createElement('canvas');
  canvas.width = isQuarterTurn ? sourceHeight : sourceWidth;
  canvas.height = isQuarterTurn ? sourceWidth : sourceHeight;

  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');

  context.filter = filter;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((normalizedRotation * Math.PI) / 180);
  context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  context.drawImage(loadedImage, -sourceWidth / 2, -sourceHeight / 2);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error('Image could not be encoded'));
    }, 'image/png');
  });
};

/** Saves a rendered image through a temporary link. */
export const saveImageBlob = (blob: Blob) => {
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = 'generated-image.png';
  link.click();
  URL.revokeObjectURL(downloadUrl);
};

const formatBytes = (value: number) => {
  if (!value) return 'Unknown';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
};

interface ImageMetadataProps {
  image: Pick<EditorImage, 'url' | 'size'>;
  naturalDimensions: [number, number];
}

export const ImageMetadata = ({ image: { url, size }, naturalDimensions }: ImageMetadataProps) => {
  const [width, height] = useMemo(() => imageDimensions(size), [size]);
  const sourceBytes = useMemo(() => {
    const encoded = url?.match(/^data:[^,]+;base64,(.+)$/)?.[1];
    if (!encoded) return 0;
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((encoded.length * 3) / 4) - padding);
  }, [url]);

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
      <dt className="text-muted-foreground">Dimensions</dt>
      <dd>
        {naturalDimensions[0] || width} x {naturalDimensions[1] || height}px
      </dd>
      <dt className="text-muted-foreground">Format</dt>
      <dd>{url?.match(/^data:([^;,]+)/)?.[1] || 'image/png'}</dd>
      <dt className="text-muted-foreground">Requested size</dt>
      <dd>{size}</dd>
      <dt className="text-muted-foreground">File size</dt>
      <dd>{formatBytes(sourceBytes)}</dd>
    </dl>
  );
};

interface ImageControlsOptions {
  showDownload: boolean;
  showSharing: boolean;
}

const imageActionClassName =
  'transition-[translate,scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:-translate-y-0.5 active:scale-[0.95] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100';

/** Glass over the black stage, the same in both themes. */
const stageGlass =
  'border border-white/10 bg-black/60 shadow-lg backdrop-blur-md [@media(prefers-reduced-transparency:reduce)]:bg-black/90 [@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none';

/** A button over the black stage: 44px for a finger, smaller under a mouse. */
const StageButton = ({ className, ...props }: ComponentProps<typeof Button>) => (
  <Button
    type="button"
    variant="ghost"
    size="sm"
    className={cn(
      'h-11 min-w-11 shrink-0 rounded-full px-2.5 text-xs text-white/90 hover:bg-white/15 hover:text-white focus-visible:ring-white/80 focus-visible:ring-offset-0 pointer-fine:h-8 pointer-fine:min-w-8',
      className
    )}
    {...props}
  />
);

/** Fitted images keep this much free under them, so the zoom bar never covers them. */
const ZOOM_BAR_SPACE = 64;

interface ImageEditorDialogProps {
  image: EditorImage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImageError: () => void;
}

/** The full image viewer with edits, shared by chat images and the compare viewer. */
const ImageEditorDialog = ({ image, open, onOpenChange, onImageError }: ImageEditorDialogProps) => {
  const { url, alt } = image;
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [blur, setBlur] = useState(0);
  const [naturalDimensions, setNaturalDimensions] = useState<[number, number]>([0, 0]);
  const [isDownloading, setIsDownloading] = useState(false);

  const filter = `brightness(${brightness}%) contrast(${contrast}%) blur(${blur}px)`;

  const resetTransformations = () => {
    // Back to upright by the nearest way round, so the turn eases without spinning in circles.
    setRotation((value) => Math.round(value / 360) * 360);
    setFlipX(false);
    setFlipY(false);
    setBrightness(100);
    setContrast(100);
    setBlur(0);
  };

  const renderEditedBlob = () => renderImageBlob(image, { rotation, flipX, flipY, filter });

  const downloadImage = async () => {
    if (isDownloading) return;

    setIsDownloading(true);
    try {
      saveImageBlob(await renderEditedBlob());
    } catch (error) {
      console.error('Failed to download image:', error);
      toast.error("Couldn't download the image");
    } finally {
      setIsDownloading(false);
    }
  };

  const copyImage = async () => {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('Image clipboard is not supported');
      }
      const blob = await renderEditedBlob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      toast.success('Image copied');
    } catch (error) {
      console.error('Failed to copy image:', error);
      toast.error("Couldn't copy the image");
    }
  };

  const shareImage = async () => {
    try {
      if (!navigator.share) throw new Error('Image sharing is not supported');
      const blob = await renderEditedBlob();
      const file = new File([blob], 'generated-image.png', { type: blob.type });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        throw new Error('Image sharing is not supported');
      }
      await navigator.share({ files: [file], title: alt || 'Generated image' });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Failed to share image:', error);
      toast.error("Couldn't share the image");
    }
  };

  // Kept unwrapped so each turn eases forward; rendering normalizes it.
  const rotateImage = () => setRotation((value) => value + 90);
  const flipImageX = () => setFlipX((value) => !value);
  const flipImageY = () => setFlipY((value) => !value);

  const handleOpenChange = (next: boolean) => {
    if (!next) resetTransformations();
    onOpenChange(next);
  };

  const imageControls = ({ showDownload, showSharing }: ImageControlsOptions) => (
    <div className="flex max-w-full flex-wrap items-center justify-center gap-1">
      {showDownload && (
        <Button
          variant="outline"
          size="icon"
          className={imageActionClassName}
          disabled={isDownloading}
          onClick={() => void downloadImage()}
          title="Download image"
          aria-label="Download image">
          <DownloadIcon />
        </Button>
      )}
      {showSharing && (
        <>
          <Button
            variant="outline"
            size="icon"
            className={imageActionClassName}
            onClick={() => void copyImage()}
            title="Copy image"
            aria-label="Copy image">
            <CopyIcon />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className={imageActionClassName}
            onClick={() => void shareImage()}
            title="Share image"
            aria-label="Share image">
            <ShareIcon />
          </Button>
        </>
      )}
      <Button
        variant="outline"
        size="icon"
        title="Rotate image"
        aria-label="Rotate image"
        className={imageActionClassName}
        onClick={rotateImage}>
        <RotateCwIcon />
      </Button>
      <Button
        variant="outline"
        size="icon"
        title="Flip image horizontally"
        aria-label="Flip image horizontally"
        className={imageActionClassName}
        onClick={flipImageX}>
        <FlipHorizontal2Icon />
      </Button>
      <Button
        variant="outline"
        size="icon"
        title="Flip image vertically"
        aria-label="Flip image vertically"
        className={imageActionClassName}
        onClick={flipImageY}>
        <FlipVertical2Icon />
      </Button>
      <Button
        variant="outline"
        size="icon"
        title="Reset image transformations"
        aria-label="Reset image transformations"
        className={imageActionClassName}
        onClick={resetTransformations}>
        <RotateCcwIcon />
      </Button>
    </div>
  );

  const adjustmentContent = (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1.5 text-xs">
        <span className="flex justify-between gap-2">
          <span>Brightness</span>
          <span className="text-muted-foreground">{brightness}%</span>
        </span>
        <Slider
          min={50}
          max={150}
          step={1}
          value={[brightness]}
          onValueChange={([value]) => setBrightness(value ?? 100)}
          aria-label="Brightness"
        />
      </label>
      <label className="grid gap-1.5 text-xs">
        <span className="flex justify-between gap-2">
          <span>Contrast</span>
          <span className="text-muted-foreground">{contrast}%</span>
        </span>
        <Slider
          min={50}
          max={150}
          step={1}
          value={[contrast]}
          onValueChange={([value]) => setContrast(value ?? 100)}
          aria-label="Contrast"
        />
      </label>
      <label className="grid gap-1.5 text-xs">
        <span className="flex justify-between gap-2">
          <span>Blur</span>
          <span className="text-muted-foreground">{blur}px</span>
        </span>
        <Slider
          min={0}
          max={20}
          step={1}
          value={[blur]}
          onValueChange={([value]) => setBlur(value ?? 0)}
          aria-label="Blur"
        />
      </label>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* The built-in close button is hidden for one that shows on the black stage. */}
      <DialogContent className="flex h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none flex-col gap-0 overflow-hidden border-border/70 bg-background p-3 text-foreground sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:p-5 [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">{alt || 'Generated image'}</DialogTitle>
        <DialogDescription className="sr-only">
          Fullscreen image viewer with zoom, image editing, download, copy, and share controls. Drag
          or use the arrow keys to move. Pinch, Ctrl and scroll, or the plus and minus keys zoom;
          double-click zooms in and back, 0 fits the image to the screen and 1 shows it at 100%.
        </DialogDescription>
        <ZoomableImage
          src={url}
          alt={alt || 'Generated image'}
          rotation={rotation}
          flipX={flipX}
          flipY={flipY}
          filter={filter}
          padding={12}
          reserveBottom={ZOOM_BAR_SPACE}
          bounds="edges"
          label="Image. Arrow keys move it; plus, minus and 0 zoom."
          className="overflow-hidden rounded-xl"
          viewportClassName="bg-black/95"
          onLoad={({ width, height }) => setNaturalDimensions([width, height])}
          onError={onImageError}>
          {(zoom) => (
            <>
              <DialogClose asChild>
                <StageButton
                  aria-label="Close"
                  title="Close"
                  className={cn('absolute top-3 right-3 px-0', stageGlass)}>
                  <XIcon />
                </StageButton>
              </DialogClose>
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
                <div
                  role="toolbar"
                  aria-label="Zoom"
                  className={cn(
                    'pointer-events-auto flex items-center gap-0.5 rounded-full p-1',
                    stageGlass
                  )}>
                  <StageButton
                    onClick={zoom.zoomOut}
                    disabled={!zoom.canZoomOut}
                    aria-label="Zoom out"
                    title="Zoom out">
                    <ZoomOutIcon />
                  </StageButton>
                  <StageButton
                    onClick={zoom.actualSize}
                    disabled={!zoom.isReady}
                    aria-label={`Zoom ${zoom.percent}%. Show at 100%`}
                    title="Show at 100%"
                    className="w-14 justify-center font-mono tabular-nums [font-variant-ligatures:none]">
                    {zoom.percent}%
                  </StageButton>
                  <StageButton
                    onClick={zoom.zoomIn}
                    disabled={!zoom.canZoomIn}
                    aria-label="Zoom in"
                    title="Zoom in">
                    <ZoomInIcon />
                  </StageButton>
                  <Separator orientation="vertical" className="mx-0.5 h-4 bg-white/20" />
                  <StageButton
                    onClick={zoom.fit}
                    disabled={!zoom.isReady}
                    aria-label="Fit to screen"
                    title="Fit the whole image">
                    Fit
                  </StageButton>
                  <StageButton
                    onClick={zoom.fill}
                    disabled={!zoom.isReady}
                    aria-label="Fill the screen"
                    title="Fill the screen, cropping the edges">
                    Fill
                  </StageButton>
                </div>
              </div>
            </>
          )}
        </ZoomableImage>
        <Accordion type="single" className="mx-auto mt-3 w-full max-w-2xl" collapsible>
          <AccordionItem value="adjustments">
            <AccordionTrigger>Adjustments</AccordionTrigger>
            <AccordionContent>{adjustmentContent}</AccordionContent>
          </AccordionItem>
          <AccordionItem value="metadata">
            <AccordionTrigger>Image details</AccordionTrigger>
            <AccordionContent>
              <ImageMetadata image={image} naturalDimensions={naturalDimensions} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
        <div className="flex shrink-0 justify-center pt-3">
          {imageControls({ showDownload: true, showSharing: true })}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ImageEditorDialog;
