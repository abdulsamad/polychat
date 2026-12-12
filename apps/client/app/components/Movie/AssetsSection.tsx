import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ImagesIcon, ImportIcon, PenLineIcon, Trash2Icon } from 'lucide-react';

import { assetLineage, latestAssetVersions, type MovieAsset, type MovieAssetKind } from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { readMovieMedia, type MovieMediaInfo } from '@/utils/movie-media';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AssetPreview, AssetThumb, UploadButton, uploadMovieFiles } from './AssetMedia';
import {
  EditorSheet,
  EmptyState,
  Field,
  joinList,
  MovieTile,
  reportMovieError,
  SectionHeader,
  splitList,
  useEditor,
} from './shared';

const formatBytes = (bytes?: number) =>
  bytes === undefined
    ? ''
    : bytes >= 1024 * 1024
      ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const mediaSummary = (asset: Pick<MovieAsset, 'width' | 'height' | 'durationSec' | 'size'>) =>
  [
    asset.width && asset.height ? `${asset.width}x${asset.height}` : '',
    asset.durationSec ? `${asset.durationSec.toFixed(1)}s` : '',
    formatBytes(asset.size),
  ]
    .filter(Boolean)
    .join(' - ');

const kindLabels: Record<MovieAssetKind, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
};

const PendingPreview = ({ file, info }: { file: File; info: MovieMediaInfo }) => {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  if (!url) return null;
  if (info.kind === 'image')
    return (
      <img src={url} alt="" className="max-h-[50dvh] w-full rounded-lg bg-muted object-contain" />
    );
  if (info.kind === 'video')
    return (
      <video src={url} controls playsInline className="max-h-[50dvh] w-full rounded-lg bg-black" />
    );
  return <audio src={url} controls className="w-full" />;
};

const AssetSheet = ({
  open,
  asset,
  data,
  movie,
  onClose,
}: {
  open: boolean;
  asset: MovieAsset;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onClose: () => void;
}) => {
  const [name, setName] = useState(asset.name);
  const [description, setDescription] = useState(asset.description);
  const [tags, setTags] = useState(joinList(asset.tags));
  const [pending, setPending] = useState<{ file: File; info: MovieMediaInfo } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const versions = assetLineage(data.world.assets, asset.lineageId);
  const nextVersion = (versions[0]?.version ?? asset.version) + 1;
  const dirty =
    Boolean(pending) ||
    name.trim() !== asset.name ||
    description !== asset.description ||
    joinList(splitList(tags)) !== joinList(asset.tags);

  return (
    <>
      <EditorSheet
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={`${asset.name} - v${asset.version}`}
        description="Assets never change in place. Saving adds a new version; stories keep the version they used."
        dirty={dirty}
        canSave={Boolean(name.trim())}
        saveLabel={`Save as v${nextVersion}`}
        onSave={async () => {
          try {
            await movie.saveAssetVersion(
              asset.id,
              { name: name.trim(), description, tags: splitList(tags) },
              pending ? { blob: pending.file, info: pending.info } : undefined
            );
          } catch (error) {
            reportMovieError(error, 'Could not save the new version');
            return false;
          }
        }}
        footerStart={
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={() => setConfirmDelete(true)}>
            <Trash2Icon />
            Delete
          </Button>
        }>
        {pending ? (
          <PendingPreview file={pending.file} info={pending.info} />
        ) : (
          <AssetPreview asset={asset} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground tabular-nums">
            {pending
              ? `New file: ${mediaSummary(pending.info)}`
              : asset.blobKey
                ? `${kindLabels[asset.kind]} - ${mediaSummary(asset)}`
                : 'Description only'}
          </p>
          <div className="flex gap-2">
            {pending && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)}>
                Keep current file
              </Button>
            )}
            <UploadButton
              size="sm"
              multiple={false}
              label={asset.blobKey ? 'Replace file' : 'Add file'}
              onFiles={async ([file]) => {
                try {
                  const info = await readMovieMedia(file);
                  // Stored under the type the app knows, when the browser named it differently.
                  setPending({
                    file:
                      info.mediaType === file.type
                        ? file
                        : new File([file], file.name, { type: info.mediaType }),
                    info,
                  });
                } catch (error) {
                  reportMovieError(error, 'That file cannot be used');
                }
              }}
            />
          </div>
        </div>
        <Field label="Name">
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          )}
        </Field>
        <Field label="Description">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </Field>
        <Field label="Tags" hint="Separated by commas.">
          {(id, hint) => (
            <Input
              id={id}
              aria-describedby={hint}
              value={tags}
              onChange={(event) => setTags(event.target.value)}
            />
          )}
        </Field>
        <section aria-labelledby="asset-versions" className="flex flex-col gap-2">
          <h3 id="asset-versions" className="text-sm font-semibold tracking-tight">
            Versions
          </h3>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {versions.map((version) => (
              <li
                key={version.id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <span className="font-medium tabular-nums">v{version.version}</span>
                  {version.id === versions[0]?.id && <Badge variant="secondary">Latest</Badge>}
                </span>
                <span className="truncate text-xs text-muted-foreground tabular-nums">
                  {format(version.createdAt, 'd MMM yyyy, HH:mm')}
                  {version.blobKey ? ` - ${mediaSummary(version)}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </EditorSheet>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {asset.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              All {versions.length} version{versions.length === 1 ? '' : 's'} and their media are
              removed from this device. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                try {
                  await movie.removeAssetLineage(asset.lineageId);
                  onClose();
                } catch (error) {
                  reportMovieError(error, `Could not delete ${asset.name}`);
                }
              }}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

const PlaceholderSheet = ({
  open,
  movie,
  onClose,
}: {
  open: boolean;
  movie: MovieUniverseState;
  onClose: () => void;
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Describe an asset"
      description="Record a prop or brand item now and add its file later as a new version."
      dirty={Boolean(name.trim() || description.trim())}
      canSave={Boolean(name.trim())}
      saveLabel="Add asset"
      onSave={async () => {
        try {
          await movie.addAssets([{ name: name.trim(), description }]);
        } catch (error) {
          reportMovieError(error, 'Could not add the asset');
          return false;
        }
      }}>
      <Field label="Name">
        {(id) => (
          <Input
            id={id}
            autoFocus
            value={name}
            placeholder="Halcyon Guard emblem"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Description">
        {(id) => (
          <Textarea
            id={id}
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
    </EditorSheet>
  );
};

type KindFilter = 'all' | MovieAssetKind;

const AssetsSection = ({
  data,
  movie,
  onImport,
}: {
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onImport: () => void;
}) => {
  const editor = useEditor<MovieAsset>();
  const placeholder = useEditor<null>();
  const [kind, setKind] = useState<KindFilter>('all');
  const [showFrames, setShowFrames] = useState(false);
  const latest = useMemo(() => latestAssetVersions(data.world.assets), [data.world.assets]);
  const hasFrames = latest.some(({ origin }) => origin === 'frame');
  const visible = latest.filter(
    (asset) => (kind === 'all' || asset.kind === kind) && (showFrames || asset.origin !== 'frame')
  );
  const upload = (files: File[]) => uploadMovieFiles(files, movie.addAssets).then(() => undefined);

  const actions = (
    <>
      <Button type="button" variant="outline" onClick={onImport}>
        <ImportIcon />
        Import
      </Button>
      <Button type="button" variant="outline" onClick={() => placeholder.edit(null, true)}>
        <PenLineIcon />
        Describe
      </Button>
      <UploadButton variant="default" onFiles={upload} />
    </>
  );

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Assets"
        description="Images, video and sound for references, inserts and brand content. Editing adds a version, so stories keep what they used."
        actions={latest.length ? actions : undefined}
      />
      {latest.length > 0 && (
        <div className="flex flex-wrap items-center gap-4">
          <Select value={kind} onValueChange={(value) => setKind(value as KindFilter)}>
            <SelectTrigger className="h-8 w-36 text-sm" aria-label="Filter by type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="image">Images</SelectItem>
              <SelectItem value="video">Video</SelectItem>
              <SelectItem value="audio">Audio</SelectItem>
            </SelectContent>
          </Select>
          {hasFrames && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Checkbox
                checked={showFrames}
                onCheckedChange={(value) => setShowFrames(value === true)}
              />
              Show frames from takes
            </label>
          )}
        </div>
      )}
      {latest.length === 0 ? (
        <EmptyState
          icon={<ImagesIcon />}
          title="No assets yet"
          description="Upload reference images, sound and brand media, or describe a prop and add its file later."
          actions={actions}
        />
      ) : visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No assets match this filter.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {visible.map((asset) => (
            <li key={asset.lineageId} className="min-w-0">
              <MovieTile className="h-full gap-2 p-2" onClick={() => editor.edit(asset)}>
                <AssetThumb asset={asset} className="w-full" />
                <span className="flex min-w-0 flex-col gap-0.5 px-1 pb-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{asset.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      v{asset.version}
                    </span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {asset.blobKey ? kindLabels[asset.kind] : 'Description only'}
                    {asset.tags.length ? ` - ${asset.tags.join(', ')}` : ''}
                  </span>
                </span>
              </MovieTile>
            </li>
          ))}
        </ul>
      )}
      {editor.item && (
        <AssetSheet
          key={editor.session}
          open={editor.open}
          asset={editor.item}
          data={data}
          movie={movie}
          onClose={editor.close}
        />
      )}
      {placeholder.session > 0 && (
        <PlaceholderSheet
          key={placeholder.session}
          open={placeholder.open}
          movie={movie}
          onClose={placeholder.close}
        />
      )}
    </section>
  );
};

export default AssetsSection;
