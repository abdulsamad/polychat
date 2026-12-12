import { useRef, useState } from 'react';
import {
  AudioLinesIcon,
  FilmIcon,
  ImageIcon,
  ImageOffIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SparklesIcon,
  UploadIcon,
} from 'lucide-react';

import { latestAssetVersions, type MovieAsset } from 'utils';
import { cn } from '@/utils';
import useMovieBlobUrl from '@/hooks/useMovieBlobUrl';
import type { MovieUniverseState, NewMovieAsset } from '@/hooks/useMovieUniverse';
import {
  assetNameFromFile,
  MOVIE_ASSET_ACCEPT,
  MOVIE_IMAGE_TYPES,
  movieMediaTypeOf,
  readMovieMedia,
} from '@/utils/movie-media';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { reportMovieError } from './shared';

const kindIcons = { image: ImageIcon, video: FilmIcon, audio: AudioLinesIcon };

/** A square preview: the image itself, or an icon for video, audio and media-less assets. */
export const AssetThumb = ({
  asset,
  className,
}: {
  asset: MovieAsset | undefined;
  className?: string;
}) => {
  const url = useMovieBlobUrl(asset?.kind === 'image' ? asset.blobKey : undefined);
  const Icon = !asset || !asset.blobKey ? ImageOffIcon : kindIcons[asset.kind];
  return (
    <span
      className={cn(
        'relative flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground',
        className
      )}>
      {url ? (
        <img src={url} alt="" className="size-full object-cover" draggable={false} />
      ) : (
        <Icon className="size-1/3 max-h-6 max-w-6" aria-hidden="true" />
      )}
    </span>
  );
};

/** Full media preview for one asset version. */
export const AssetPreview = ({ asset }: { asset: MovieAsset }) => {
  const url = useMovieBlobUrl(asset.blobKey);
  if (!asset.blobKey)
    return (
      <div className="flex aspect-video items-center justify-center rounded-lg bg-muted text-sm text-muted-foreground">
        No media yet. Upload a file to add it as a new version.
      </div>
    );
  if (!url)
    return (
      <div className="aspect-video animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
    );
  if (asset.kind === 'image')
    return (
      <img
        src={url}
        alt={asset.name}
        className="max-h-[50dvh] w-full rounded-lg bg-muted object-contain"
      />
    );
  if (asset.kind === 'video')
    return (
      <video src={url} controls playsInline className="max-h-[50dvh] w-full rounded-lg bg-black" />
    );
  return <audio src={url} controls className="w-full" />;
};

/** Reads and validates files, then saves the valid ones as new assets. */
export const uploadMovieFiles = async (
  files: readonly File[],
  addAssets: MovieUniverseState['addAssets'],
  { imagesOnly = false } = {}
) => {
  const entries: NewMovieAsset[] = [];
  for (const file of files) {
    try {
      if (imagesOnly && !MOVIE_IMAGE_TYPES.includes(movieMediaTypeOf(file)))
        throw new Error(`${file.name} is not a JPEG, PNG, WebP or GIF image.`);
      const info = await readMovieMedia(file);
      // Stored under the type the app knows, when the browser named it differently or not at all.
      const blob = info.mediaType === file.type ? file : file.slice(0, file.size, info.mediaType);
      entries.push({ blob, info, name: assetNameFromFile(file) });
    } catch (error) {
      reportMovieError(error, 'A file was not added');
    }
  }
  if (!entries.length) return [];
  try {
    return await addAssets(entries);
  } catch (error) {
    reportMovieError(error, 'Could not save the files');
    return [];
  }
};

/** A hidden file input with a visible button. */
export const UploadButton = ({
  onFiles,
  accept = MOVIE_ASSET_ACCEPT,
  multiple = true,
  label = 'Upload',
  variant = 'outline',
  size,
  disabled,
}: {
  onFiles: (files: File[]) => void | Promise<void>;
  accept?: string;
  multiple?: boolean;
  label?: string;
  variant?: 'outline' | 'default' | 'secondary' | 'ghost';
  size?: 'sm' | 'default';
  disabled?: boolean;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={async (event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (!files.length) return;
          setBusy(true);
          try {
            await onFiles(files);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={disabled || busy}
        onClick={() => inputRef.current?.click()}>
        <UploadIcon />
        {busy ? 'Adding...' : label}
      </Button>
    </>
  );
};

const move = (ids: readonly string[], from: number, to: number) => {
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/**
 * An ordered list of reference images. The first one is the primary identity image, which is the
 * one sent with a scene when the reference limit is tight.
 */
export const ReferencePicker = ({
  label,
  assets,
  value,
  onChange,
  addAssets,
  hint = 'First image is the primary reference',
  showPrimary = true,
  onGenerate,
}: {
  label: string;
  assets: readonly MovieAsset[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  addAssets: MovieUniverseState['addAssets'];
  hint?: string;
  showPrimary?: boolean;
  /** Offers an AI-generated image. The caller shows the model and price before anything runs. */
  onGenerate?: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const choices = latestAssetVersions(
    assets.filter((asset) => asset.kind === 'image' && asset.origin !== 'frame')
  ).filter((asset) => !value.includes(asset.id));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
      <ol className="flex flex-wrap gap-2">
        {value.map((assetId, index) => {
          const asset = byId.get(assetId);
          return (
            <li key={assetId} className="relative w-20">
              <AssetThumb asset={asset} className="w-20" />
              {showPrimary && index === 0 && (
                <Badge className="absolute top-1 left-1 px-1.5 py-0 text-[10px]">Primary</Badge>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="absolute top-1 right-1 size-6 rounded-full shadow-sm"
                    aria-label={`Options for ${asset?.name ?? 'missing image'}`}>
                    <MoreHorizontalIcon className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {index > 0 && (
                    <DropdownMenuItem onSelect={() => onChange(move(value, index, 0))}>
                      Make primary
                    </DropdownMenuItem>
                  )}
                  {index > 0 && (
                    <DropdownMenuItem onSelect={() => onChange(move(value, index, index - 1))}>
                      Move earlier
                    </DropdownMenuItem>
                  )}
                  {index < value.length - 1 && (
                    <DropdownMenuItem onSelect={() => onChange(move(value, index, index + 1))}>
                      Move later
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => onChange(value.filter((id) => id !== assetId))}>
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="mt-1 block truncate text-xs text-muted-foreground">
                {asset ? `${asset.name} v${asset.version}` : 'Missing'}
              </span>
            </li>
          );
        })}
        <li>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="flex size-20 flex-col gap-1 border-dashed text-xs text-muted-foreground"
                aria-label={`Add a ${label.toLowerCase()} image`}>
                <PlusIcon />
                Add
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">Choose an image</span>
                <span className="flex gap-1.5">
                  {onGenerate && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setOpen(false);
                        // Let the popover close and release focus before another modal opens on top.
                        requestAnimationFrame(() => {
                          (document.activeElement as HTMLElement | null)?.blur();
                          onGenerate();
                        });
                      }}>
                      <SparklesIcon />
                      AI
                    </Button>
                  )}
                  <UploadButton
                    size="sm"
                    accept={MOVIE_IMAGE_TYPES.join(',')}
                    label="Upload"
                    onFiles={async (files) => {
                      const created = await uploadMovieFiles(files, addAssets, {
                        imagesOnly: true,
                      });
                      if (created.length) {
                        onChange([...value, ...created.map(({ id }) => id)]);
                        setOpen(false);
                      }
                    }}
                  />
                </span>
              </div>
              {choices.length ? (
                <ul className="mt-3 grid max-h-64 grid-cols-4 gap-2 overflow-y-auto">
                  {choices.map((asset) => (
                    <li key={asset.id}>
                      <button
                        type="button"
                        className="w-full rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        onClick={() => {
                          onChange([...value, asset.id]);
                          setOpen(false);
                        }}>
                        <AssetThumb asset={asset} className="w-full" />
                        <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                          {asset.name}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  No other images in this universe yet. Upload one to use it here.
                </p>
              )}
            </PopoverContent>
          </Popover>
        </li>
      </ol>
    </div>
  );
};
