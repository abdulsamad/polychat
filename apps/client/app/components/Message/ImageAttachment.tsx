import { DownloadIcon, ImageOffIcon, WandSparklesIcon, XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { ImageAttachment as ImageAttachmentData } from 'utils';
import { Button } from '@/components/ui/button';
import DataFileButton from '@/components/DataCheck/DataFileButton';
import FileTypeIcon from '@/components/FileTypeIcon';
import { useOpenFile } from '@/components/FileViewer';
import OpenFileButton from '@/components/FileViewer/OpenFileButton';
import { FullSize } from '@/components/ThreadExport/FullSize';
import { useFileUrl } from '@/hooks/useFileUrl';
import { useIsOffline } from '@/hooks/useIsOffline';
import { useIsFileMissing } from '@/hooks/useIsFileMissing';
import { cn, isDrawableImage } from '@/utils';
import { canCheckData } from '@/utils/data-check';
import { downloadAttachment } from '@/utils/download-attachment';
import { EXPORT_FOLDER } from '@/utils/export-folder';
import { getFileOpening } from '@/utils/file-text';
import { isBase64Url } from '@/utils/data-url';
import { FILE_MISSING_TEXT, isPointer, pictureAsAttachment } from '@/utils/stored-files';
import { useIsStaticExport } from './static-export';
import { VIEWER_IMAGE_ATTRIBUTE } from '@/components/Message/ImageEditorDialog';

interface ImageAttachmentProps {
  attachment: ImageAttachmentData;
  compact?: boolean;
  onRemove?: () => void;
  /** Sends the picture along with the next message, to be changed. */
  onEdit?: () => void;
  /** Opens the picture where it can move on to others. Without it, the picture opens by itself. */
  onOpen?: () => void;
  /** Shows what is in a data file. Other files ignore it. */
  onCheck?: () => void;
  /** The picture's id in the viewer, so closing it can return focus here. */
  viewerId?: string;
  /** An exported file names it but doesn't hold it. */
  isLeftOut?: boolean;
  /** Its name in the folder beside an exported page, which then doesn't hold it. */
  folderName?: string;
}

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/** By extension, which is what the person's computer opens a file by. */
const FILE_KINDS = [
  { extension: /\.docx?$/i, label: 'Word' },
  { extension: /\.pptx$/i, label: 'PowerPoint' },
  { extension: /\.pdf$/i, label: 'PDF' },
  { extension: /\.xlsx$/i, label: 'Excel' },
  { extension: /\.csv$/i, label: 'CSV' },
  { extension: /\.parquet$/i, label: 'Parquet' },
];

/** Spreads the button that opens a file over its whole card. */
const COVERS_CARD =
  'after:absolute after:inset-0 after:rounded-xl focus-visible:ring-0 focus-visible:outline-none focus-visible:after:z-[2] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset';
const NO_FILE = pictureAsAttachment({});

/** Keeps the card's other buttons above the one that covers it. */
const ABOVE_CARD = 'relative z-10';

const ImageAttachment = ({
  attachment,
  compact = false,
  onRemove,
  onEdit,
  onOpen,
  onCheck,
  viewerId,
  isLeftOut = false,
  folderName,
}: ImageAttachmentProps) => {
  const isImage = isDrawableImage(attachment);
  const isStaticExport = useIsStaticExport();
  const kind = FILE_KINDS.find(({ extension }) => extension.test(attachment.name));
  const {
    url,
    file,
    isDamaged,
    isMissing: isPictureMissing,
  } = useFileUrl(isImage ? attachment : NO_FILE);
  const isOtherMissing = useIsFileMissing(isImage ? NO_FILE : attachment);
  const isMissing = isPictureMissing || isOtherMissing;
  /** As an address on the page, a large file would hold up every change of the page's styles. */
  const savesByButton =
    !isStaticExport && !isMissing && (isPointer(attachment) || isBase64Url(attachment.dataUrl));
  const isCheckable = Boolean(onCheck) && canCheckData(attachment) && !isMissing;
  const [couldNotLoad, setCouldNotLoad] = useState(false);
  const imageError =
    couldNotLoad || isDamaged || isMissing || !(attachment.dataUrl || isPointer(attachment));
  // An export is read in other browsers.
  const missingText = isStaticExport
    ? 'This file was missing when the chat was exported'
    : FILE_MISSING_TEXT;
  const openFile = useOpenFile();
  // An export has nothing that opens.
  const opening = isStaticExport || isMissing ? undefined : getFileOpening(attachment);
  const opensHere = opening === 'text' || opening === 'pdf';
  const canOpen = isCheckable || opensHere || (opening === 'picture' && !imageError);
  // The button of one of these has the name and size.
  const isNamed = isCheckable || opensHere;

  const isOffline = useIsOffline();
  // Also tries again once the connection is back.
  useEffect(() => {
    setCouldNotLoad(false);
  }, [attachment.dataUrl, attachment.fileId, isOffline]);

  const { width, height } = attachment;
  const hasSize = Boolean(width && height) && !compact;
  const picture = !url ? (
    // Without its size, as tall as most pictures.
    <span
      className={cn(
        'block bg-muted',
        compact ? 'size-14 shrink-0 rounded-lg' : hasSize ? 'max-h-80 w-full' : 'h-80 w-full'
      )}
      style={hasSize ? { aspectRatio: `${width} / ${height}` } : undefined}
    />
  ) : (
    <img
      src={url}
      alt={attachment.name}
      width={file?.width}
      height={file?.height}
      className={
        compact
          ? 'size-14 shrink-0 rounded-lg object-cover transition-[scale] duration-150 ease-[var(--ease-out)] group-active/open:scale-[0.96] motion-reduce:group-active/open:scale-100'
          : cn(
              'block max-h-80 w-full object-contain',
              // Above the cover, so it can still be dragged out of the page.
              !isStaticExport && 'relative z-[1]'
            )
      }
      loading="lazy"
      draggable={!compact}
      onError={() => setCouldNotLoad(true)}
    />
  );

  return (
    <figure
      className={cn(
        compact
          ? 'relative isolate flex w-full max-w-[22rem] items-center gap-2 overflow-hidden rounded-xl border border-border/70 bg-muted/50 p-1.5'
          : 'relative isolate w-full max-w-[28rem] overflow-hidden rounded-xl border border-border/70 bg-muted/40',
        // Only while a press would open the file, not over the download button.
        canOpen &&
          compact &&
          'transition-colors duration-150 [@media(hover:hover)]:has-[>button:hover]:bg-accent/70'
      )}>
      {isCheckable ? (
        <DataFileButton
          attachment={attachment}
          size={formatBytes(attachment.size)}
          // Only one that can still be removed was just attached.
          isUnasked={Boolean(onRemove)}
          onOpen={onCheck!}
          className={cn('gap-3', COVERS_CARD)}
          iconClassName="size-11 self-start sm:size-14"
        />
      ) : opensHere ? (
        <OpenFileButton
          attachment={attachment}
          opening={opening}
          detail={[kind?.label, formatBytes(attachment.size)].filter(Boolean).join(', ')}
          className={cn('gap-3', COVERS_CARD)}
          iconClassName="size-11 self-start sm:size-14"
        />
      ) : !isImage ? (
        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted sm:size-14">
          <FileTypeIcon name={attachment.name} className="size-9 sm:size-10" />
        </div>
      ) : imageError ? (
        <div
          className={
            compact
              ? 'flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground'
              : 'flex min-h-48 w-full items-center justify-center bg-muted/60 text-muted-foreground'
          }
          role="img"
          aria-label={`Image unavailable: ${attachment.name}`}
          // The viewer can be moved on to it, and gives the focus back here.
          {...(viewerId && { tabIndex: -1, [VIEWER_IMAGE_ATTRIBUTE]: viewerId })}>
          <ImageOffIcon className={compact ? 'size-5' : 'size-8'} aria-hidden="true" />
        </div>
      ) : canOpen ? (
        <button
          type="button"
          onClick={(event) =>
            onOpen ? onOpen() : openFile(attachment, 'picture', event.currentTarget)
          }
          {...{ [VIEWER_IMAGE_ATTRIBUTE]: viewerId ?? attachment.id }}
          aria-label={`View ${attachment.name} full screen`}
          className={cn('group/open block', compact ? 'shrink-0' : 'w-full', COVERS_CARD)}>
          {picture}
        </button>
      ) : isStaticExport ? (
        <FullSize label={`Open full size: ${attachment.name}`} className="mx-auto">
          {picture}
        </FullSize>
      ) : (
        picture
      )}
      <figcaption
        className={
          isNamed
            ? 'flex shrink-0 items-center gap-2 px-1 pointer-coarse:gap-0'
            : compact
              ? 'flex min-w-0 flex-1 items-center gap-2 px-1'
              : 'flex max-w-full items-center gap-2 px-2.5 py-1.5 text-xs text-muted-foreground'
        }>
        {!isNamed && !isImage && (
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              dir={isStaticExport ? 'auto' : undefined}
              className="truncate text-foreground"
              title={attachment.name}>
              {attachment.name}
            </span>
            <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {isMissing ? (
                missingText
              ) : (
                <>
                  {kind && `${kind.label}, `}
                  {formatBytes(attachment.size)}
                  {isLeftOut && ', not included'}
                  {folderName &&
                    `. In the "${EXPORT_FOLDER}" folder that came with this page${folderName === attachment.name ? '' : `, as ${folderName}`}`}
                </>
              )}
            </span>
          </span>
        )}
        {isImage && (
          <span
            className={cn(
              'flex min-w-0',
              compact ? 'flex-1 flex-col gap-0.5' : 'items-center gap-2'
            )}>
            <span
              dir={isStaticExport ? 'auto' : undefined}
              className="min-w-0 truncate text-foreground">
              {attachment.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {isMissing
                ? missingText
                : imageError
                  ? 'Image unavailable'
                  : attachment.editOf
                    ? 'To edit'
                    : formatBytes(attachment.size)}
            </span>
          </span>
        )}
        {onEdit && isImage && !imageError && (
          <Button
            type="button"
            variant="ghost"
            className={cn(
              ABOVE_CARD,
              'size-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11'
            )}
            title="Edit with AI"
            aria-label={`Edit ${attachment.name} with AI`}
            onClick={onEdit}>
            <WandSparklesIcon className="size-4" aria-hidden="true" />
          </Button>
        )}
        {/* An exported picture is already in the page, so only a file gets the link there. */}
        {attachment.dataUrl && !savesByButton && !(isStaticExport && isImage) && (
          <a
            href={attachment.dataUrl}
            download={attachment.name}
            className={cn(
              ABOVE_CARD,
              'inline-flex shrink-0 items-center justify-center rounded-md hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isStaticExport
                ? 'h-8 gap-1.5 border border-border bg-background px-2.5 text-xs font-medium text-foreground pointer-coarse:h-11'
                : 'size-7 text-muted-foreground pointer-coarse:size-11'
            )}
            title={`Download ${attachment.name}`}
            aria-label={`Download ${attachment.name}`}>
            <DownloadIcon className="size-4" aria-hidden="true" />
            {isStaticExport && 'Download'}
          </a>
        )}
        {savesByButton && (
          <Button
            type="button"
            variant="ghost"
            className={cn(
              ABOVE_CARD,
              'size-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11'
            )}
            title={`Download ${attachment.name}`}
            aria-label={`Download ${attachment.name}`}
            onClick={() => void downloadAttachment(attachment)}>
            <DownloadIcon className="size-4" aria-hidden="true" />
          </Button>
        )}
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            title={`Remove ${attachment.name}`}
            aria-label={`Remove ${attachment.name}`}
            className={cn(
              ABOVE_CARD,
              '-mr-1 size-6 shrink-0 rounded-full p-0 pointer-coarse:size-11'
            )}
            onClick={onRemove}>
            <XIcon className="size-3.5" />
          </Button>
        )}
      </figcaption>
    </figure>
  );
};

export default ImageAttachment;
