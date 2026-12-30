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
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  CropIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ImageIcon,
  ImageOffIcon,
  LinkIcon,
  InfoIcon,
  RotateCwSquareIcon,
  ShareIcon,
  SlidersHorizontalIcon,
  // Lucide's FlipHorizontal draws a flip from top to bottom, so it goes by its real name.
  TrianglesCenterlineDashedVerticalIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { imageDimensions } from 'utils';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Tip } from '@/components/Tip';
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
  reshapeCrop,
  type CropRect,
} from '@/utils/crop-rect';
import {
  NO_EDITS,
  adjustPixels,
  flipAsShown,
  isEdited,
  nearestTurn,
  type PictureEdits,
} from '@/utils/picture-edits';
import { canShareFile } from '@/utils/share-message';
import { hostOf } from '@/components/Message/Sources';
import CropFrame from '@/components/Message/CropFrame';
import ZoomableImage from '@/components/Message/ZoomableImage';

const colorFilter = ({ brightness, contrast }: PictureEdits) =>
  `brightness(${brightness}%) contrast(${contrast}%)`;

/** Draws the image with any edits applied, for download, copy and share. */
export const renderImageBlob = async (
  { url, size }: { url: string; size?: string },
  edits: PictureEdits = NO_EDITS
) => {
  const { rotation, flipX, flipY, crop } = edits;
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

  const isAdjusted = edits.brightness !== 100 || edits.contrast !== 100;
  // Safari has no canvas filters.
  const hasFilters = typeof context.filter === 'string';
  if (isAdjusted && hasFilters) context.filter = colorFilter(edits);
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
  if (isAdjusted && !hasFilters) {
    const drawn = context.getImageData(0, 0, canvas.width, canvas.height);
    adjustPixels(drawn.data, edits);
    context.putImageData(drawn, 0, 0);
  }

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

const EDITS_NOTE =
  'Edits go into the copy you download, copy or share. The picture in the chat stays the same.';

const canCopyImage = () =>
  typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

/** A button under the picture: its icon beside its name, or above it on a phone. */
const ToolButton = ({ className, ...props }: ComponentProps<typeof Button>) => (
  <Button
    type="button"
    variant="ghost"
    className={cn(
      'h-14 min-w-11 grow flex-col gap-1.5 px-1 text-[0.6875rem] aria-disabled:opacity-50 sm:h-9 sm:grow-0 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm sm:pointer-coarse:h-11 [&_svg]:size-5 sm:[&_svg]:size-4',
      className
    )}
    {...props}
  />
);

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

// Padded in pixels on a phone, so all three fit when its text is set to twice the size.
const editBarButton = 'pointer-events-auto min-w-0 px-[10px] sm:px-4';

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
  /** Set while editing: Escape cancels the edits instead of closing. */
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
  const [edits, setEdits] = useState(NO_EDITS);
  // The edits as they were when Edit was pressed, for Cancel. Set only while editing.
  const [editsBefore, setEditsBefore] = useState<PictureEdits>();
  const [cropShape, setCropShape] = useState<CropShape>('free');
  const [naturalDimensions, setNaturalDimensions] = useState<[number, number]>([0, 0]);
  const [couldNotLoad, setCouldNotLoad] = useState(false);
  const hasFailed = couldNotLoad || isMissing;
  const [isDownloading, setIsDownloading] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const copiedTimer = useRef<number>(undefined);
  const [canShare] = useState(() => canShareFile('image.png', 'image/png'));
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  const finishedAt = useRef(-Infinity);

  const isEditing = Boolean(editsBefore);
  const hasEdits = isEdited(edits);
  const hasMany = total > 1;
  const { rotation, flipX, flipY } = edits;
  const shownCrop = edits.crop && cropToDisplay(edits.crop, edits);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  // After the previous or next button, focus stays on it for the next press.
  useEffect(() => {
    const button = enterFocus === 'next' ? nextRef.current : previousRef.current;
    if ((enterFocus === 'previous' || enterFocus === 'next') && button && !button.disabled) {
      button.focus();
    }
    // Only on mount, once the new image is in.
  }, []);

  /** Width over height in fractions of the image as turned, for a locked shape. */
  const shapeAspect = (shape: CropShape, turnedBy = rotation) => {
    const [width, height] =
      quarterTurns(turnedBy) % 2 ? [...naturalDimensions].reverse() : naturalDimensions;
    if (shape === 'free' || !width || !height) return undefined;
    if (shape === 'original') return 1;
    const ratio = cropShapes.find((option) => option.shape === shape)?.ratio ?? 1;
    return (ratio * height) / width;
  };

  /** The edits with the crop frame drawn at `rect`, on the image as they show it. */
  const withFrame = (next: PictureEdits, rect: CropRect): PictureEdits => ({
    ...next,
    crop: isFullCrop(rect) ? undefined : cropToSource(rect, next),
  });

  /** The frame is placed at once while the picture eases, so it comes back once they meet. */
  const hideFrameWhileMoving = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    frameRef.current?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.65 }, { opacity: 1 }], 320);
  };
  // The picture makes room for the tools as editing starts.
  useLayoutEffect(() => {
    if (isEditing) hideFrameWhileMoving();
  }, [isEditing]);

  const startEditing = () => {
    setCropShape('free');
    setEditsBefore(edits);
  };
  const finishEditing = () => {
    finishedAt.current = performance.now();
    setEditsBefore(undefined);
  };
  const cancelEditing = () => {
    if (editsBefore) {
      setEdits({ ...editsBefore, rotation: nearestTurn(rotation, editsBefore.rotation) });
    }
    setEditsBefore(undefined);
  };
  const resetEdits = () => {
    const upright = nearestTurn(rotation, 0);
    if (upright !== rotation || flipX || flipY) hideFrameWhileMoving();
    setEdits({ ...NO_EDITS, rotation: upright });
    setCropShape('free');
    // Reset goes away with the edits, so its focus moves on.
    doneButtonRef.current?.focus();
  };
  const pickCropShape = (shape: CropShape) => {
    setCropShape(shape);
    const aspect = shapeAspect(shape);
    if (aspect) setEdits(withFrame(edits, fitCropAspect(shownCrop ?? FULL_CROP, aspect)));
  };

  const rotateImage = () => {
    const next = { ...edits, rotation: rotation + 90 };
    const frame = cropToDisplay(edits.crop ?? FULL_CROP, next);
    const aspect = shapeAspect(cropShape, next.rotation);
    // A turned 4:3 is 3:4, so the chosen shape is fitted again.
    const keepsShape = !aspect || Math.abs(frame.width / frame.height - aspect) < 0.001;
    setEdits(withFrame(next, keepsShape ? frame : reshapeCrop(frame, aspect)));
    hideFrameWhileMoving();
  };
  const flipImage = () => {
    setEdits(flipAsShown(edits));
    hideFrameWhileMoving();
  };

  // Done, Cancel and Escape hand focus back to the Edit button.
  useEffect(() => {
    if (wasEditing.current && !isEditing) editButtonRef.current?.focus({ preventScroll: true });
    wasEditing.current = isEditing;
  }, [isEditing]);

  const latestCancel = useRef(cancelEditing);
  latestCancel.current = cancelEditing;
  useLayoutEffect(() => {
    escapeRef.current = isEditing ? () => latestCancel.current() : undefined;
    return () => {
      escapeRef.current = undefined;
    };
  }, [escapeRef, isEditing]);

  const renderEditedBlob = () => renderImageBlob({ ...image, url }, edits);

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
    setIsCopied(false);
    // Given the promise, not the picture: Safari refuses a copy that starts after a wait.
    const picture = renderEditedBlob();
    // The write below reports it, or fails first and leaves this one unheard.
    picture.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
      setIsCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setIsCopied(false), 1400);
    } catch (error) {
      console.error('Failed to copy image:', error);
      toast.error("Couldn't copy the image");
    }
  };

  const shareImage = async () => {
    try {
      const blob = await renderEditedBlob();
      const file = new File([blob], exportFileName(image), { type: blob.type });
      await navigator.share({ files: [file], title: alt || 'Generated image' });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Failed to share image:', error);
      toast.error("Couldn't share the image");
    }
  };

  const copyPageLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied');
    } catch (error) {
      console.error('Failed to copy the link:', error);
      toast.error("Couldn't copy the link");
    }
  };

  // Stays in place while a picture loads or fails, so the stage keeps its size between pictures.
  const isLocked = hasFailed || !url || !naturalDimensions[0];
  const copyName = hasEdits ? 'edited image' : 'image';
  const sliders = [
    { label: 'Brightness', key: 'brightness' },
    { label: 'Contrast', key: 'contrast' },
  ] as const;

  return (
    <TooltipProvider delayDuration={500} disableHoverableContent>
      <DialogTitle className="sr-only">{label}</DialogTitle>
      <DialogDescription className="sr-only">
        {pageUrl
          ? 'Image from the web. Zoom and pan only, with links to its page and the original image.'
          : viewOnly
            ? 'Preview of an attached image, not sent yet. Zoom and pan only.'
            : 'Fullscreen image viewer with zoom, editing, copy, share and download.'}{' '}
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
        filter={colorFilter(edits)}
        crop={isEditing ? undefined : shownCrop}
        locked={isEditing}
        padding={12}
        insetTop={isEditing ? STAGE_BAR_SPACE : 0}
        insetBottom={STAGE_BAR_SPACE}
        bounds="edges"
        autoFocus={Boolean(enterFocus)}
        onSwipe={hasMany && !isEditing ? (direction) => go(direction, 'viewport') : undefined}
        canSwipe={(direction) => index + direction >= 0 && index + direction < total}
        label="Image. Arrow keys move it; plus, minus and 0 zoom."
        className="min-w-0 overflow-hidden rounded-xl bg-black/95"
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

            {isEditing && zoom.contentRect && (
              <div ref={frameRef}>
                <CropFrame
                  rect={shownCrop ?? FULL_CROP}
                  area={zoom.contentRect}
                  aspect={shapeAspect(cropShape)}
                  onChange={(rect) => setEdits(withFrame(edits, rect))}
                  onCommit={finishEditing}
                />
              </div>
            )}

            {isEditing ? (
              <div className="pointer-events-none absolute inset-x-[12px] top-3 flex justify-between gap-[6px]">
                <StageButton onClick={cancelEditing} className={cn(editBarButton, stageGlass)}>
                  Cancel
                </StageButton>
                {hasEdits && (
                  <StageButton onClick={resetEdits} className={cn(editBarButton, stageGlass)}>
                    Reset
                  </StageButton>
                )}
                <StageButton
                  ref={doneButtonRef}
                  onClick={finishEditing}
                  className={cn(
                    editBarButton,
                    'bg-white font-semibold text-black shadow-lg hover:bg-white/85 hover:text-black'
                  )}>
                  Done
                </StageButton>
              </div>
            ) : (
              <div className="pointer-events-none absolute inset-x-3 top-3 flex justify-between gap-2">
                <div className="flex min-w-0 gap-2">
                  {hasMany && (
                    <p
                      className={cn(
                        'flex h-11 shrink-0 items-center rounded-full px-3 text-xs text-white/90 tabular-nums pointer-fine:h-8',
                        stageGlass
                      )}>
                      <span className="sr-only">Image </span>
                      {index + 1}
                      <span aria-hidden="true">&nbsp;/&nbsp;</span>
                      <span className="sr-only"> of </span>
                      {total}
                    </p>
                  )}
                  {hasEdits && (
                    <p
                      className={cn(
                        'flex h-11 min-w-0 items-center rounded-full px-3 text-xs text-white/90 pointer-fine:h-8',
                        stageGlass
                      )}>
                      <span className="truncate">Edited copy</span>
                    </p>
                  )}
                </div>
                <div className="pointer-events-auto flex shrink-0 gap-2">
                  {!viewOnly && (
                    <Popover>
                      <Tip text="Image details" side="bottom">
                        <PopoverTrigger asChild>
                          <StageButton
                            aria-label="Image details"
                            className={cn('px-0', stageGlass)}>
                            <InfoIcon />
                          </StageButton>
                        </PopoverTrigger>
                      </Tip>
                      <PopoverContent align="end" className="max-w-[calc(100vw-2rem)]">
                        <PopoverTitle className="mb-2 text-sm font-medium">
                          Image details
                        </PopoverTitle>
                        <ImageMetadata
                          image={image}
                          file={file}
                          naturalDimensions={naturalDimensions}
                        />
                      </PopoverContent>
                    </Popover>
                  )}
                  <Tip text="Close" side="bottom">
                    <DialogClose asChild>
                      <StageButton
                        aria-label="Close"
                        // It comes up where Done was: a double tap there would lose the edits.
                        onClick={(event) => {
                          if (performance.now() - finishedAt.current < 400) event.preventDefault();
                        }}
                        className={cn('px-0', stageGlass)}>
                        <XIcon />
                      </StageButton>
                    </DialogClose>
                  </Tip>
                </div>
              </div>
            )}

            {/* Swiping does this on touch screens; the buttons are for a mouse. */}
            {hasMany && !isEditing && (
              <>
                <Tip text="Previous image" side="right">
                  <StageButton
                    ref={previousRef}
                    onClick={() => go(-1, 'previous')}
                    // At an end the button is hidden, not left there disabled.
                    disabled={index === 0}
                    aria-label="Previous image"
                    className={cn(
                      'absolute top-1/2 left-3 hidden -translate-y-1/2 px-0 pointer-fine:inline-flex pointer-fine:size-10 disabled:invisible',
                      stageGlass
                    )}>
                    <ChevronLeftIcon />
                  </StageButton>
                </Tip>
                <Tip text="Next image" side="left">
                  <StageButton
                    ref={nextRef}
                    onClick={() => go(1, 'next')}
                    disabled={index === total - 1}
                    aria-label="Next image"
                    className={cn(
                      'absolute top-1/2 right-3 hidden -translate-y-1/2 px-0 pointer-fine:inline-flex pointer-fine:size-10 disabled:invisible',
                      stageGlass
                    )}>
                    <ChevronRightIcon />
                  </StageButton>
                </Tip>
              </>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
              {isEditing ? (
                <div
                  role="group"
                  aria-label="Crop shape"
                  className={cn(
                    'pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full p-1',
                    stageGlass
                  )}>
                  <CropIcon
                    aria-hidden="true"
                    className="mx-2 hidden size-4 shrink-0 text-white/60 min-[360px]:block"
                  />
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
                  <Tip text="Zoom out">
                    <StageButton
                      onClick={zoom.zoomOut}
                      disabled={!zoom.canZoomOut}
                      aria-label="Zoom out">
                      <ZoomOutIcon />
                    </StageButton>
                  </Tip>
                  <Tip text="Show at 100%">
                    <StageButton
                      onClick={zoom.actualSize}
                      disabled={!zoom.isReady}
                      aria-label={`Zoom ${zoom.percent}%. Show at 100%`}
                      className="w-14 justify-center font-mono tabular-nums [font-variant-ligatures:none]">
                      {zoom.percent}%
                    </StageButton>
                  </Tip>
                  <Tip text="Zoom in">
                    <StageButton
                      onClick={zoom.zoomIn}
                      disabled={!zoom.canZoomIn}
                      aria-label="Zoom in">
                      <ZoomInIcon />
                    </StageButton>
                  </Tip>
                  <Separator orientation="vertical" className="mx-0.5 h-4 bg-white/20" />
                  <Tip text="Fit the whole image">
                    <StageButton
                      onClick={zoom.fit}
                      disabled={!zoom.isReady}
                      aria-label="Fit to screen">
                      Fit
                    </StageButton>
                  </Tip>
                  <Tip text="Fill the screen, cropping the edges">
                    <StageButton
                      onClick={zoom.fill}
                      disabled={!zoom.isReady}
                      aria-label="Fill the screen">
                      Fill
                    </StageButton>
                  </Tip>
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
            <Tip text="Copy the link to this image's page">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="pointer-coarse:min-h-11"
                onClick={() => void copyPageLink(pageUrl)}>
                <LinkIcon aria-hidden="true" />
                Copy link
              </Button>
            </Tip>
          </div>
        </>
      )}
      {!viewOnly && (
        // Beside the picture on a phone held sideways, where under it would leave no room to crop.
        <div
          data-picture-edit={isEditing || undefined}
          className={cn(
            'shrink-0',
            isEditing && 'short:landscape:w-60 short:landscape:self-center short:landscape:pl-3'
          )}>
          {/* Hidden, not removed, while editing: the Edit button gets the focus back after. */}
          <div
            className={cn(
              'flex shrink-0 items-center justify-center pt-2 sm:gap-1 sm:pt-3',
              isEditing && 'hidden'
            )}>
            <div role="group" aria-label="Change" className="flex grow sm:grow-0 sm:gap-1">
              {onEditWithAI && !hasFailed && (
                <ToolButton onClick={onEditWithAI}>
                  <WandSparklesIcon aria-hidden="true" />
                  Edit with AI
                </ToolButton>
              )}
              <ToolButton
                ref={editButtonRef}
                aria-label="Edit image"
                disabled={isLocked}
                onClick={startEditing}>
                <SlidersHorizontalIcon aria-hidden="true" />
                Edit
              </ToolButton>
            </div>
            <Separator orientation="vertical" className="mx-1 h-6 sm:mx-2" />
            <div role="group" aria-label="Save and share" className="flex grow sm:grow-0 sm:gap-1">
              {canCopyImage() && (
                <ToolButton
                  aria-label={`Copy ${copyName}`}
                  disabled={isLocked}
                  onClick={() => void copyImage()}>
                  {isCopied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                  {/* Both words hold the width, so the row doesn't shift. */}
                  <span
                    className="grid justify-items-center sm:justify-items-start"
                    aria-hidden="true">
                    <span className={cn('col-start-1 row-start-1', isCopied && 'invisible')}>
                      Copy
                    </span>
                    <span className={cn('col-start-1 row-start-1', !isCopied && 'invisible')}>
                      Copied
                    </span>
                  </span>
                </ToolButton>
              )}
              {canShare && (
                <ToolButton
                  aria-label={`Share ${copyName}`}
                  disabled={isLocked}
                  onClick={() => void shareImage()}>
                  <ShareIcon aria-hidden="true" />
                  Share
                </ToolButton>
              )}
              <ToolButton
                aria-label={`Download ${copyName}`}
                disabled={isLocked}
                // Not disabled while it works, which would drop its focus.
                aria-disabled={isDownloading || undefined}
                aria-busy={isDownloading || undefined}
                onClick={() => void downloadImage()}>
                {isDownloading ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <DownloadIcon aria-hidden="true" />
                )}
                Download
              </ToolButton>
            </div>
          </div>
          {isEditing && (
            <div
              role="group"
              aria-label="Edit"
              className="grid shrink-0 animate-in grid-cols-2 items-center gap-x-2 pt-3 duration-150 fade-in-0 sm:flex sm:justify-center sm:gap-x-4 short:landscape:grid short:landscape:gap-x-2 short:landscape:pt-0">
              <Button
                type="button"
                variant="outline"
                aria-label="Rotate right"
                className="h-11 sm:pointer-fine:h-9"
                onClick={rotateImage}>
                <RotateCwSquareIcon aria-hidden="true" />
                Rotate
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-label="Flip left to right"
                className="h-11 sm:pointer-fine:h-9"
                onClick={flipImage}>
                <TrianglesCenterlineDashedVerticalIcon aria-hidden="true" />
                Flip
              </Button>
              {sliders.map(({ label, key }) => (
                <div
                  key={key}
                  className="col-span-2 flex items-center gap-3 text-xs sm:max-w-64 sm:flex-1 short:landscape:max-w-none">
                  <span className="w-16 shrink-0 sm:w-auto short:landscape:w-16">{label}</span>
                  <Slider
                    min={50}
                    max={150}
                    step={1}
                    value={[edits[key]]}
                    onValueChange={([next = 100]) => setEdits({ ...edits, [key]: next })}
                    aria-label={label}
                    className="h-11 sm:pointer-fine:h-9"
                  />
                  <span className="w-9 shrink-0 text-right text-muted-foreground tabular-nums">
                    {edits[key]}%
                  </span>
                </div>
              ))}
            </div>
          )}
          {/* Always mounted, so what it comes to say is announced. */}
          <p
            role="status"
            className={
              isEditing
                ? 'shrink-0 pt-1 text-center text-xs text-balance text-muted-foreground'
                : 'sr-only'
            }>
            {isEditing ? EDITS_NOTE : isCopied ? 'Image copied' : ''}
          </p>
        </div>
      )}
    </TooltipProvider>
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
        className="flex h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none flex-col short:landscape:has-[[data-picture-edit]]:flex-row gap-0 overflow-hidden border-border/70 bg-background shadow-lg p-3 text-foreground sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:p-5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] [&>button:last-child]:hidden"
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
