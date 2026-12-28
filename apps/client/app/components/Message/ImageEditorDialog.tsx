import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  CropIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FlipHorizontal2Icon,
  FlipVertical2Icon,
  ImageIcon,
  ImageOffIcon,
  LinkIcon,
  RotateCcwIcon,
  RotateCwIcon,
  ShareIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { imageDimensions } from 'utils';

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
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';
import { useFileUrl } from '@/hooks/useFileUrl';
import { resolutionOf, type ViewerImage } from '@/utils/chat-images';
import type { FileUrl } from '@/utils/file-urls';
import { PICTURE_MISSING_TEXT, pictureAsAttachment } from '@/utils/stored-files';
import {
  FULL_CROP,
  cropToDisplay,
  cropToSource,
  fitCropAspect,
  isFullCrop,
  quarterTurns,
  type CropRect,
} from '@/utils/crop-rect';
import { hostOf } from '@/components/Message/Sources';
import CropFrame from '@/components/Message/CropFrame';
import ZoomableImage from '@/components/Message/ZoomableImage';

interface RenderOptions {
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  filter?: string;
  /** The part of the source image to keep, as fractions of its sides. */
  crop?: CropRect;
}

/** Draws the image with any edits applied, for download, copy and share. */
export const renderImageBlob = async (
  { url, size }: { url: string; size?: string },
  { rotation = 0, flipX = false, flipY = false, filter = 'none', crop }: RenderOptions = {}
) => {
  const [width, height] = size ? imageDimensions(size) : [0, 0];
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
  const { x, y, width: cropWidth, height: cropHeight } = crop ?? FULL_CROP;
  // Both edges rounded, so the kept part never reaches a pixel past the image.
  const left = Math.round(x * sourceWidth);
  const top = Math.round(y * sourceHeight);
  const keptWidth = Math.max(1, Math.round((x + cropWidth) * sourceWidth) - left);
  const keptHeight = Math.max(1, Math.round((y + cropHeight) * sourceHeight) - top);
  const isQuarterTurn = quarterTurns(rotation) % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = isQuarterTurn ? keptHeight : keptWidth;
  canvas.height = isQuarterTurn ? keptWidth : keptHeight;

  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');

  context.filter = filter;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((quarterTurns(rotation) * Math.PI) / 2);
  context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  context.drawImage(
    loadedImage,
    left,
    top,
    keptWidth,
    keptHeight,
    -keptWidth / 2,
    -keptHeight / 2,
    keptWidth,
    keptHeight
  );

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error('Image could not be encoded'));
    }, 'image/png');
  });
};

/** Saves a rendered image through a temporary link. */
export const saveImageBlob = (blob: Blob, fileName = 'generated-image.png') => {
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(downloadUrl);
};

/** Edits are saved as PNG, under the attachment's own name when it has one. */
const exportFileName = ({ name }: Pick<ViewerImage, 'name'>) =>
  name ? `${name.replace(/\.[^.]+$/, '') || 'image'}.png` : 'generated-image.png';

const formatBytes = (value: number) => {
  if (!value) return 'Unknown';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
};

interface ImageMetadataProps {
  image: Pick<ViewerImage, 'url' | 'size' | 'name'>;
  /** A picture kept apart, whose address doesn't say what it is. */
  file?: FileUrl;
  naturalDimensions: [number, number];
}

export const ImageMetadata = ({
  image: { url, size, name },
  file,
  naturalDimensions,
}: ImageMetadataProps) => {
  const [width, height] = useMemo(() => (size ? imageDimensions(size) : [0, 0]), [size]);
  const sourceBytes = useMemo(() => {
    if (file) return file.size;
    const encoded = url?.match(/^data:[^,]+;base64,(.+)$/)?.[1];
    if (!encoded) return 0;
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((encoded.length * 3) / 4) - padding);
  }, [file, url]);

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
      {name && (
        <>
          <dt className="text-muted-foreground">Name</dt>
          <dd className="min-w-0 break-all">{name}</dd>
        </>
      )}
      <dt className="text-muted-foreground">Dimensions</dt>
      <dd>
        {naturalDimensions[0] || width || '?'} x {naturalDimensions[1] || height || '?'}px
      </dd>
      <dt className="text-muted-foreground">Format</dt>
      <dd>{file?.type || url?.match(/^data:([^;,]+)/)?.[1] || 'image/png'}</dd>
      {size && (
        <>
          <dt className="text-muted-foreground">Requested size</dt>
          <dd>{size}</dd>
        </>
      )}
      <dt className="text-muted-foreground">File size</dt>
      <dd>{formatBytes(sourceBytes)}</dd>
    </dl>
  );
};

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

/** Fitted images keep this much free under (and while cropping, above) them, for the bars. */
const STAGE_BAR_SPACE = 64;

type CropShape = 'free' | 'original' | '1:1' | '4:3' | '16:9';

/** Width over height in pixels; the original shape is the image's own. */
const cropShapes: { shape: CropShape; label: string; ratio?: number }[] = [
  { shape: 'free', label: 'Free' },
  { shape: 'original', label: 'Original' },
  { shape: '1:1', label: '1:1', ratio: 1 },
  { shape: '4:3', label: '4:3', ratio: 4 / 3 },
  { shape: '16:9', label: '16:9', ratio: 16 / 9 },
];

type EnterFocus = 'viewport' | 'previous' | 'next';

/** Marks the button that opens a picture, by its viewer id, so closing can return focus to it. */
export const VIEWER_IMAGE_ATTRIBUTE = 'data-viewer-image-id';

interface ImageEditorProps {
  image: ViewerImage;
  index: number;
  total: number;
  /** Shows the previous (-1) or next (1) image; true when there is one. */
  go: (direction: 1 | -1, focus: EnterFocus) => boolean;
  /** The side this image slid in from, and what takes focus, after moving between images. */
  enterFrom?: 'left' | 'right';
  enterFocus?: EnterFocus;
  /** Set while cropping: Escape cancels the crop instead of closing. */
  escapeRef: RefObject<(() => void) | undefined>;
  onImageError?: () => void;
  onEditWithAI?: () => void;
  /** Zoom and pan only: no edits, crop or export, as for a picture not sent yet. */
  viewOnly?: boolean;
}

/** One image with its edits. Keyed by image, so moving to another starts it afresh. */
const ImageEditor = ({
  image,
  index,
  total,
  go,
  enterFrom,
  enterFocus,
  escapeRef,
  onImageError,
  onEditWithAI,
  viewOnly: isPreview = false,
}: ImageEditorProps) => {
  const { alt, pageUrl } = image;
  const { url, file, isMissing } = useFileUrl(pictureAsAttachment(image));
  // Another site's picture can be shown but not read, so edits and export would fail.
  const viewOnly = isPreview || Boolean(pageUrl);
  const label = alt || (pageUrl ? 'Image from the web' : 'Generated image');
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [blur, setBlur] = useState(0);
  // The kept part of the source image, and the frame being drawn on the shown image.
  const [crop, setCrop] = useState<CropRect>();
  const [cropDraft, setCropDraft] = useState<CropRect>();
  const [cropShape, setCropShape] = useState<CropShape>('free');
  const [naturalDimensions, setNaturalDimensions] = useState<[number, number]>([0, 0]);
  const [couldNotLoad, setCouldNotLoad] = useState(false);
  const hasFailed = couldNotLoad || isMissing;
  const [isDownloading, setIsDownloading] = useState(false);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const cropButtonRef = useRef<HTMLButtonElement>(null);
  const wasCropping = useRef(false);

  const isCropping = Boolean(cropDraft);
  const hasMany = total > 1;
  const filter = `brightness(${brightness}%) contrast(${contrast}%) blur(${blur}px)`;
  const orientation = { rotation, flipX, flipY };
  const shownCrop = crop && cropToDisplay(crop, orientation);
  const isQuarterTurn = quarterTurns(rotation) % 2 === 1;
  const [shownWidth, shownHeight] = isQuarterTurn
    ? [naturalDimensions[1], naturalDimensions[0]]
    : naturalDimensions;

  // After the previous or next button, focus stays on it for the next press.
  useEffect(() => {
    const button = enterFocus === 'next' ? nextRef.current : previousRef.current;
    if ((enterFocus === 'previous' || enterFocus === 'next') && button && !button.disabled) {
      button.focus();
    }
    // Only on mount, once the new image is in.
  }, []);

  /** Width over height in fractions of the shown image, for a locked shape. */
  const shapeAspect = (shape: CropShape) => {
    if (shape === 'free' || !shownWidth || !shownHeight) return undefined;
    if (shape === 'original') return 1;
    const ratio = cropShapes.find((option) => option.shape === shape)?.ratio ?? 1;
    return (ratio * shownHeight) / shownWidth;
  };

  const startCrop = () => {
    setCropShape('free');
    setCropDraft(shownCrop ?? FULL_CROP);
  };
  const pickCropShape = (shape: CropShape) => {
    setCropShape(shape);
    const aspect = shapeAspect(shape);
    if (aspect) setCropDraft((draft) => draft && fitCropAspect(draft, aspect));
  };
  const finishCrop = () => {
    if (cropDraft)
      setCrop(isFullCrop(cropDraft) ? undefined : cropToSource(cropDraft, orientation));
    setCropDraft(undefined);
  };
  const cancelCrop = () => setCropDraft(undefined);

  // Done, Cancel and Escape hand focus back to the Crop button.
  useEffect(() => {
    if (wasCropping.current && !isCropping) cropButtonRef.current?.focus({ preventScroll: true });
    wasCropping.current = isCropping;
  }, [isCropping]);

  useLayoutEffect(() => {
    escapeRef.current = isCropping ? cancelCrop : undefined;
    return () => {
      escapeRef.current = undefined;
    };
  }, [escapeRef, isCropping]);

  const resetTransformations = () => {
    // Back to upright by the nearest way round, so the turn eases without spinning in circles.
    setRotation((value) => Math.round(value / 360) * 360);
    setFlipX(false);
    setFlipY(false);
    setBrightness(100);
    setContrast(100);
    setBlur(0);
    setCrop(undefined);
  };

  const renderEditedBlob = () =>
    renderImageBlob({ ...image, url }, { rotation, flipX, flipY, filter, crop });

  const downloadImage = async () => {
    if (isDownloading) return;

    setIsDownloading(true);
    try {
      saveImageBlob(await renderEditedBlob(), exportFileName(image));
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
      const file = new File([blob], exportFileName(image), { type: blob.type });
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

  const copyPageLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied');
    } catch (error) {
      console.error('Failed to copy the link:', error);
      toast.error("Couldn't copy the link");
    }
  };

  const isEditLocked = isCropping || hasFailed || !url;
  const actions = [
    {
      label: 'Download image',
      icon: <DownloadIcon />,
      onClick: () => void downloadImage(),
      // While cropping they would save the last crop, not the frame on screen.
      disabled: isDownloading || isEditLocked,
    },
    {
      label: 'Copy image',
      icon: <CopyIcon />,
      onClick: () => void copyImage(),
      disabled: isEditLocked,
    },
    {
      label: 'Share image',
      icon: <ShareIcon />,
      onClick: () => void shareImage(),
      disabled: isEditLocked,
    },
    {
      label: 'Crop image',
      icon: <CropIcon />,
      onClick: startCrop,
      disabled: isEditLocked || !shownWidth,
      pressed: Boolean(crop),
    },
    { label: 'Rotate image', icon: <RotateCwIcon />, onClick: rotateImage, disabled: isEditLocked },
    {
      label: 'Flip image horizontally',
      icon: <FlipHorizontal2Icon />,
      onClick: flipImageX,
      disabled: isEditLocked,
    },
    {
      label: 'Flip image vertically',
      icon: <FlipVertical2Icon />,
      onClick: flipImageY,
      disabled: isEditLocked,
    },
    {
      label: 'Reset image transformations',
      icon: <RotateCcwIcon />,
      onClick: resetTransformations,
      disabled: isEditLocked,
    },
  ];

  const sliders = [
    { label: 'Brightness', value: brightness, set: setBrightness, min: 50, max: 150, unit: '%' },
    { label: 'Contrast', value: contrast, set: setContrast, min: 50, max: 150, unit: '%' },
    { label: 'Blur', value: blur, set: setBlur, min: 0, max: 20, unit: 'px' },
  ];

  return (
    <>
      <DialogTitle className="sr-only">{label}</DialogTitle>
      <DialogDescription className="sr-only">
        {pageUrl
          ? 'Image from the web. Zoom and pan only, with links to its page and the original image.'
          : viewOnly
            ? 'Preview of an attached image, not sent yet. Zoom and pan only.'
            : 'Fullscreen image viewer with zoom, crop, image editing, download, copy, and share controls.'}{' '}
        Drag or use the arrow keys to move. Pinch, Ctrl and scroll, or the plus and minus keys zoom;
        double-click zooms in and back, 0 fits the image to the screen and 1 shows it at 100%.
        {hasMany &&
          ' With the whole image in view, the left and right arrow keys or a swipe show the other images in this chat.'}
      </DialogDescription>
      <ZoomableImage
        src={url}
        alt={label}
        rotation={rotation}
        flipX={flipX}
        flipY={flipY}
        filter={filter}
        crop={isCropping ? undefined : shownCrop}
        locked={isCropping}
        padding={12}
        insetTop={isCropping ? STAGE_BAR_SPACE : 0}
        insetBottom={STAGE_BAR_SPACE}
        bounds="edges"
        autoFocus={Boolean(enterFocus)}
        onSwipe={hasMany && !isCropping ? (direction) => go(direction, 'viewport') : undefined}
        canSwipe={(direction) => index + direction >= 0 && index + direction < total}
        label="Image. Arrow keys move it; plus, minus and 0 zoom."
        className="overflow-hidden rounded-xl bg-black/95"
        // White in both themes: dark logos and diagrams often have a clear background.
        imageClassName={pageUrl ? 'bg-white' : undefined}
        viewportClassName={cn(
          enterFrom && 'animate-in fade-in-0 duration-200 ease-[var(--ease-out)]',
          // Reduced motion keeps the fade and drops the slide.
          enterFrom === 'right' && 'slide-in-from-right-12 motion-reduce:slide-in-from-right-0',
          enterFrom === 'left' && 'slide-in-from-left-12 motion-reduce:slide-in-from-left-0'
        )}
        onLoad={({ width, height }) => setNaturalDimensions([width, height])}
        onError={() => {
          setCouldNotLoad(true);
          onImageError?.();
        }}>
        {(zoom) => (
          <>
            {/* Always mounted, so what it comes to say is announced. */}
            <div
              role="status"
              className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 px-6 text-sm text-white/70">
              {hasFailed ? (
                <div className="flex flex-col items-center gap-2 text-center">
                  <ImageOffIcon className="size-10" aria-hidden="true" />
                  <p className="font-medium text-white">Image unavailable</p>
                  <p className="text-xs">
                    {pageUrl
                      ? "This image can't be shown here. Open its page below."
                      : isMissing
                        ? PICTURE_MISSING_TEXT
                        : 'This image is no longer available.'}
                  </p>
                </div>
              ) : (
                // From another site, or not read yet, so it may take a while.
                (pageUrl || !url) &&
                !zoom.isReady && (
                  <>
                    <Spinner aria-hidden="true" />
                    Loading image
                  </>
                )
              )}
            </div>

            {isCropping && cropDraft && zoom.contentRect && (
              <CropFrame
                rect={cropDraft}
                area={zoom.contentRect}
                aspect={shapeAspect(cropShape)}
                onChange={setCropDraft}
                onCommit={finishCrop}
              />
            )}

            {isCropping ? (
              <>
                <StageButton
                  onClick={cancelCrop}
                  className={cn('absolute top-3 left-3 px-4', stageGlass)}>
                  Cancel
                </StageButton>
                <StageButton
                  onClick={finishCrop}
                  className="absolute top-3 right-3 bg-white px-4 font-semibold text-black shadow-lg hover:bg-white/85 hover:text-black">
                  Done
                </StageButton>
              </>
            ) : (
              <>
                {hasMany && (
                  <p
                    className={cn(
                      'absolute top-3 left-3 flex h-11 items-center rounded-full px-3 text-xs text-white/90 tabular-nums pointer-fine:h-8',
                      stageGlass
                    )}>
                    <span className="sr-only">Image </span>
                    {index + 1}
                    <span aria-hidden="true">&nbsp;/&nbsp;</span>
                    <span className="sr-only"> of </span>
                    {total}
                  </p>
                )}
                <DialogClose asChild>
                  <StageButton
                    aria-label="Close"
                    title="Close"
                    className={cn('absolute top-3 right-3 px-0', stageGlass)}>
                    <XIcon />
                  </StageButton>
                </DialogClose>
              </>
            )}

            {/* Swiping does this on touch screens; the buttons are for a mouse. */}
            {hasMany && !isCropping && (
              <>
                <StageButton
                  ref={previousRef}
                  onClick={() => go(-1, 'previous')}
                  // At an end the button is hidden, not left there disabled.
                  disabled={index === 0}
                  aria-label="Previous image"
                  title="Previous image"
                  className={cn(
                    'absolute top-1/2 left-3 hidden -translate-y-1/2 px-0 pointer-fine:inline-flex pointer-fine:size-10 disabled:invisible',
                    stageGlass
                  )}>
                  <ChevronLeftIcon />
                </StageButton>
                <StageButton
                  ref={nextRef}
                  onClick={() => go(1, 'next')}
                  disabled={index === total - 1}
                  aria-label="Next image"
                  title="Next image"
                  className={cn(
                    'absolute top-1/2 right-3 hidden -translate-y-1/2 px-0 pointer-fine:inline-flex pointer-fine:size-10 disabled:invisible',
                    stageGlass
                  )}>
                  <ChevronRightIcon />
                </StageButton>
              </>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
              {isCropping ? (
                <div
                  role="group"
                  aria-label="Crop shape"
                  className={cn(
                    'pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full p-1',
                    stageGlass
                  )}>
                  {cropShapes.map(({ shape, label }) => (
                    <StageButton
                      key={shape}
                      aria-pressed={cropShape === shape}
                      onClick={() => pickCropShape(shape)}
                      className={cn(
                        'px-3',
                        cropShape === shape && 'bg-white/20 text-white hover:bg-white/25'
                      )}>
                      {label}
                    </StageButton>
                  ))}
                </div>
              ) : (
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
              )}
            </div>
          </>
        )}
      </ZoomableImage>
      {pageUrl && (
        <>
          <a
            href={pageUrl}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="mx-auto mt-3 flex min-h-11 max-w-full items-center gap-2 rounded-md px-3 py-1 text-sm hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{label}</span>
              <span className="flex gap-3 text-xs text-muted-foreground">
                <span className="truncate">{hostOf(pageUrl)}</span>
                {/* Holds its place, so the centered link doesn't shift once the picture loads. */}
                <span className="min-w-[7em] shrink-0 tabular-nums">
                  {resolutionOf(url, ...naturalDimensions)}
                </span>
              </span>
            </span>
            <ExternalLinkIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </a>
          {/* Its site keeps the file, so these link to it instead of saving or changing it. */}
          <div className="flex shrink-0 flex-wrap justify-center gap-2 pt-2">
            <Button asChild variant="outline" size="sm" className="pointer-coarse:min-h-11">
              <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                <ImageIcon aria-hidden="true" />
                Open original
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              title="Copy the link to this image's page"
              className="pointer-coarse:min-h-11"
              onClick={() => void copyPageLink(pageUrl)}>
              <LinkIcon aria-hidden="true" />
              Copy link
            </Button>
          </div>
        </>
      )}
      {/* While cropping these are locked, so the stage takes their room. A preview has none. */}
      {!viewOnly && (
        <Accordion
          type="single"
          className={cn('mx-auto mt-3 w-full max-w-2xl', isCropping && 'hidden')}
          collapsible>
          <AccordionItem value="adjustments">
            <AccordionTrigger>Adjustments</AccordionTrigger>
            <AccordionContent>
              <div className="grid gap-3 sm:grid-cols-3">
                {sliders.map(({ label, value, set, min, max, unit }) => (
                  <label key={label} className="grid gap-1.5 text-xs">
                    <span className="flex justify-between gap-2">
                      <span>{label}</span>
                      <span className="text-muted-foreground">
                        {value}
                        {unit}
                      </span>
                    </span>
                    <Slider
                      min={min}
                      max={max}
                      step={1}
                      value={[value]}
                      onValueChange={([next]) => set(next ?? (label === 'Blur' ? 0 : 100))}
                      aria-label={label}
                    />
                  </label>
                ))}
              </div>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="metadata">
            <AccordionTrigger>Image details</AccordionTrigger>
            <AccordionContent>
              <ImageMetadata image={image} file={file} naturalDimensions={naturalDimensions} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {/* Hidden, not removed, while cropping: the Crop button gets the focus back after. */}
      {!viewOnly && (
        <div className={cn('flex shrink-0 justify-center pt-3', isCropping && 'hidden')}>
          <div className="flex max-w-full flex-wrap items-center justify-center gap-1">
            {onEditWithAI && !hasFailed && (
              <Button type="button" variant="outline" onClick={onEditWithAI}>
                <WandSparklesIcon aria-hidden="true" />
                Edit with AI
              </Button>
            )}
            {actions.map(({ label, icon, onClick, disabled, pressed }) => (
              <Button
                key={label}
                ref={label === 'Crop image' ? cropButtonRef : undefined}
                variant="outline"
                size="icon"
                className={cn(imageActionClassName, pressed && 'border-primary text-primary')}
                disabled={disabled}
                onClick={onClick}
                title={label}
                aria-label={label}
                aria-pressed={pressed}>
                {icon}
              </Button>
            ))}
          </div>
        </div>
      )}
    </>
  );
};

interface ImageEditorDialogProps {
  /** The pictures to move between; one for a viewer of a single image. */
  images: readonly ViewerImage[];
  index: number;
  onIndexChange?: (index: number) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImageError?: (image: ViewerImage) => void;
  /** What Edit with AI does for a picture, where it can. It runs once the viewer has closed. */
  getEditWithAI?: (image: ViewerImage) => (() => void) | undefined;
  /** Zoom and pan only, without the edit and export tools. */
  viewOnly?: boolean;
}

/**
 * The full image viewer with edits, shared by a chat's images, the composer and the compare
 * viewer. Edits apply to download, copy and share only; the stored image never changes.
 */
const ImageEditorDialog = ({
  images,
  index,
  onIndexChange,
  open,
  onOpenChange,
  onImageError,
  getEditWithAI,
  viewOnly,
}: ImageEditorDialogProps) => {
  const [entered, setEntered] = useState<{ from: 'left' | 'right'; focus: EnterFocus }>();
  const escapeRef = useRef<(() => void) | undefined>(undefined);
  // The last image shown stays in the viewer while it animates closed, instead of a blank card.
  const live = open ? images[index] : undefined;
  const lastShown = useRef<{ images: readonly ViewerImage[]; index: number }>(undefined);
  if (live) lastShown.current = { images, index };
  const shown = live ? { images, index } : lastShown.current;
  const image = shown?.images[shown.index];

  // However it closed, the next open shows its image in place, without a slide.
  useEffect(() => {
    if (!open) setEntered(undefined);
  }, [open]);

  // No viewer has a dialog trigger, so Radix has nothing to give focus back to. Remember what
  // opened it, before the dialog takes focus.
  const opener = useRef<HTMLElement | null>(null);
  const isOpen = Boolean(live);
  useLayoutEffect(() => {
    if (isOpen && document.activeElement instanceof HTMLElement) {
      opener.current = document.activeElement;
    }
  }, [isOpen]);

  const afterClose = useRef<(() => void) | undefined>(undefined);
  const editWithAI = image && getEditWithAI?.(image);

  const go = (direction: 1 | -1, focus: EnterFocus) => {
    const next = index + direction;
    if (!onIndexChange || next < 0 || next >= images.length) return false;
    setEntered({ from: direction > 0 ? 'right' : 'left', focus });
    onIndexChange(next);
    return true;
  };

  return (
    <Dialog open={Boolean(live)} onOpenChange={onOpenChange}>
      {/* The built-in close button is hidden for one that shows on the black stage. */}
      <DialogContent
        className="flex h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none flex-col gap-0 overflow-hidden border-border/70 bg-background p-3 text-foreground sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:p-5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] [&>button:last-child]:hidden"
        onCloseAutoFocus={(event) => {
          const runAfter = afterClose.current;
          afterClose.current = undefined;
          if (runAfter) {
            opener.current = null;
            event.preventDefault();
            runAfter();
            return;
          }
          // Back to the picture last shown, which a swipe may have moved to, else the opener.
          const shownPicture =
            image &&
            document.querySelector<HTMLElement>(
              `[${VIEWER_IMAGE_ATTRIBUTE}="${CSS.escape(image.id)}"]`
            );
          const element = shownPicture ?? opener.current;
          opener.current = null;
          if (!element?.isConnected) return;
          event.preventDefault();
          element.focus({ preventScroll: true });
          if (shownPicture) shownPicture.scrollIntoView({ block: 'nearest' });
        }}
        onEscapeKeyDown={(event) => {
          const cancelCrop = escapeRef.current;
          if (!cancelCrop) return;
          event.preventDefault();
          cancelCrop();
        }}>
        {image && shown && (
          <ImageEditor
            key={image.id}
            image={image}
            index={shown.index}
            total={shown.images.length}
            go={go}
            enterFrom={entered?.from}
            enterFocus={entered?.focus}
            escapeRef={escapeRef}
            onImageError={onImageError && (() => onImageError(image))}
            onEditWithAI={
              editWithAI &&
              (() => {
                afterClose.current = editWithAI;
                onOpenChange(false);
              })
            }
            viewOnly={viewOnly}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ImageEditorDialog;
