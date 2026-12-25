import {
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  ImageOffIcon,
  PresentationIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import type { ImageAttachment as ImageAttachmentData } from 'utils';
import { Button } from '@/components/ui/button';
import DataFileButton from '@/components/DataCheck/DataFileButton';
import { useIsFileMissing } from '@/hooks/useIsFileMissing';
import { cn, downloadBlob, isDrawableImage } from '@/utils';
import { canCheckData } from '@/utils/data-check';
import { FILE_MISSING_TEXT, isPointer, readStoredFile } from '@/utils/stored-files';
import { useIsStaticExport } from './static-export';
import { VIEWER_IMAGE_ATTRIBUTE } from '@/components/Message/ImageEditorDialog';

interface ImageAttachmentProps {
  attachment: ImageAttachmentData;
  compact?: boolean;
  onRemove?: () => void;
  /** Opens the picture in the full screen viewer. */
  onOpen?: () => void;
  /** Shows what is in a data file. Other files ignore it. */
  onCheck?: () => void;
  /** The picture's id in the viewer, so closing it can return focus here. */
  viewerId?: string;
}

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/** By extension, which is what the person's computer opens a file by. */
const FILE_KINDS = [
  { extension: /\.docx?$/i, label: 'Word', Icon: FileTextIcon },
  { extension: /\.pptx$/i, label: 'PowerPoint', Icon: PresentationIcon },
  { extension: /\.pdf$/i, label: 'PDF', Icon: FileTypeIcon },
  { extension: /\.xlsx$/i, label: 'Excel', Icon: FileSpreadsheetIcon },
  { extension: /\.csv$/i, label: 'CSV', Icon: FileSpreadsheetIcon },
];

const ImageAttachment = ({
  attachment,
  compact = false,
  onRemove,
  onOpen,
  onCheck,
  viewerId,
}: ImageAttachmentProps) => {
  const isImage = isDrawableImage(attachment);
  const isStaticExport = useIsStaticExport();
  const kind = FILE_KINDS.find(({ extension }) => extension.test(attachment.name));
  const FileIcon = kind?.Icon ?? FileTextIcon;
  const isMissing = useIsFileMissing(attachment);
  const isCheckable = Boolean(onCheck) && canCheckData(attachment) && !isMissing;
  /** The whole card downloads a file, unless a press on it does something else. */
  const isAllLink = compact && !isImage && !isCheckable && !onRemove;
  const [imageError, setImageError] = useState(!attachment.dataUrl);

  useEffect(() => {
    setImageError(!attachment.dataUrl);
  }, [attachment.dataUrl]);

  const download = async () => {
    try {
      const file = await readStoredFile(attachment);
      if (file) downloadBlob(file, attachment.name);
      else toast.error(FILE_MISSING_TEXT);
    } catch (error) {
      console.error('Failed to download a file:', error);
      toast.error("Couldn't download the file");
    }
  };

  const picture = (
    <img
      src={attachment.dataUrl}
      alt={attachment.name}
      className={
        compact
          ? 'size-14 shrink-0 rounded-lg object-cover'
          : 'block max-h-80 w-full object-contain'
      }
      loading="lazy"
      draggable={!compact}
      onError={() => setImageError(true)}
    />
  );

  return (
    <figure
      className={
        compact
          ? 'relative flex w-full max-w-[22rem] items-center gap-2 overflow-hidden rounded-xl border border-border/70 bg-muted/50 p-1.5'
          : 'w-full max-w-[28rem] overflow-hidden rounded-xl border border-border/70 bg-muted/40'
      }>
      {isCheckable ? (
        <DataFileButton
          attachment={attachment}
          size={formatBytes(attachment.size)}
          // Only one that can still be removed was just attached.
          isUnasked={Boolean(onRemove)}
          onOpen={onCheck!}
          iconClassName="size-11 self-start sm:size-14"
        />
      ) : !isImage ? (
        <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileIcon className="size-5" aria-hidden="true" />
        </div>
      ) : imageError ? (
        <div
          className={
            compact
              ? 'flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground'
              : 'flex min-h-48 w-full items-center justify-center bg-muted/60 text-muted-foreground'
          }
          role="img"
          aria-label={`Image unavailable: ${attachment.name}`}>
          <ImageOffIcon className={compact ? 'size-5' : 'size-8'} aria-hidden="true" />
        </div>
      ) : onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          {...(viewerId ? { [VIEWER_IMAGE_ATTRIBUTE]: viewerId } : {})}
          aria-label={`View ${attachment.name} full screen`}
          className={
            compact
              ? 'block shrink-0 overflow-hidden rounded-lg transition-[scale] duration-150 ease-[var(--ease-out)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:active:scale-100'
              : 'block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'
          }>
          {picture}
        </button>
      ) : (
        picture
      )}
      <figcaption
        className={
          isCheckable
            ? 'flex shrink-0 items-center gap-2 px-1 pointer-coarse:gap-0'
            : compact
              ? 'flex min-w-0 flex-1 items-center gap-2 px-1'
              : 'flex max-w-full items-center gap-2 px-2.5 py-1.5 text-xs text-muted-foreground'
        }>
        {!isCheckable && !isImage && (
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-foreground" title={attachment.name}>
              {attachment.name}
            </span>
            <span className="text-xs text-muted-foreground">
              {isMissing ? (
                // An export is read in other browsers.
                isStaticExport ? (
                  'This file was missing when the chat was exported'
                ) : (
                  FILE_MISSING_TEXT
                )
              ) : (
                <>
                  {kind && `${kind.label}, `}
                  {formatBytes(attachment.size)}
                </>
              )}
            </span>
          </span>
        )}
        {isImage && (
          <>
            <span className="min-w-0 truncate text-foreground">
              {imageError ? 'Image unavailable' : attachment.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatBytes(attachment.size)}
            </span>
          </>
        )}
        {/* An exported picture is already in the page, so only a file gets the link there. */}
        {attachment.dataUrl && !(isStaticExport && isImage) && (
          <a
            href={attachment.dataUrl}
            download={attachment.name}
            className={cn(
              'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11',
              isAllLink && 'after:absolute after:inset-0'
            )}
            title={`Download ${attachment.name}`}
            aria-label={`Download ${attachment.name}`}>
            <DownloadIcon className="size-4" aria-hidden="true" />
          </a>
        )}
        {isPointer(attachment) && !isMissing && (
          <Button
            type="button"
            variant="ghost"
            className={cn(
              'size-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11',
              isAllLink && 'after:absolute after:inset-0'
            )}
            title={`Download ${attachment.name}`}
            aria-label={`Download ${attachment.name}`}
            onClick={() => void download()}>
            <DownloadIcon className="size-4" aria-hidden="true" />
          </Button>
        )}
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            title={`Remove ${attachment.name}`}
            aria-label={`Remove ${attachment.name}`}
            className="-mr-1 size-6 shrink-0 rounded-full p-0 pointer-coarse:size-11"
            onClick={onRemove}>
            <XIcon className="size-3.5" />
          </Button>
        )}
      </figcaption>
    </figure>
  );
};

export default ImageAttachment;
