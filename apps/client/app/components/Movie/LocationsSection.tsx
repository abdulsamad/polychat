import { useMemo, useState } from 'react';
import { ImportIcon, MapPinIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { locationReferencePrompt, type MovieLocation } from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AssetThumb, ReferencePicker } from './AssetMedia';
import { useGenerateImage } from './GenerateImage';
import {
  EditorSheet,
  EmptyState,
  Field,
  MovieTile,
  reportMovieError,
  SectionHeader,
  useEditor,
} from './shared';

/** A blank location to start the editor from. */
export const newLocation = (universeId: string): MovieLocation => ({
  id: crypto.randomUUID(),
  universeId,
  name: '',
  description: '',
  referenceAssetIds: [],
});

export const LocationSheet = ({
  open,
  location,
  isNew,
  data,
  movie,
  onClose,
  onSaved,
}: {
  open: boolean;
  location: MovieLocation;
  isNew: boolean;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onClose: () => void;
  /** Runs after a successful save, e.g. to put a new location into the scene being edited. */
  onSaved?: (location: MovieLocation) => void;
}) => {
  const generateImage = useGenerateImage();
  const [draft, setDraft] = useState(location);
  const dirty = isNew || JSON.stringify(draft) !== JSON.stringify(location);

  const remove = async () => {
    try {
      const removed = await movie.removeLocation(location.id);
      onClose();
      if (!removed) return;
      toast.success(`Deleted ${removed.location.name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void movie
              .restoreLocation(removed.location, removed.index)
              .catch((error) => reportMovieError(error, 'Could not restore the location')),
        },
      });
    } catch (error) {
      reportMovieError(error, `Could not delete ${location.name}`);
    }
  };

  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={isNew ? 'New location' : `Edit ${location.name}`}
      description="The description is sent word for word with every scene set here."
      dirty={dirty}
      canSave={Boolean(draft.name.trim())}
      onSave={async () => {
        try {
          const saved = { ...draft, name: draft.name.trim() };
          await movie.saveLocation(saved);
          onSaved?.(saved);
        } catch (error) {
          reportMovieError(error, 'Could not save the location');
          return false;
        }
      }}
      footerStart={
        !isNew && (
          <Button type="button" variant="ghost" className="text-destructive" onClick={remove}>
            <Trash2Icon />
            Delete
          </Button>
        )
      }>
      <Field label="Name">
        {(id) => (
          <Input
            id={id}
            value={draft.name}
            autoFocus={isNew}
            placeholder="Seaside café promenade"
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            required
          />
        )}
      </Field>
      <Field label="Description" hint="What the place looks like: setting, time of day, light.">
        {(id, hint) => (
          <Textarea
            id={id}
            aria-describedby={hint}
            rows={5}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        )}
      </Field>
      <ReferencePicker
        label="Reference images"
        assets={data.world.assets}
        value={draft.referenceAssetIds}
        onChange={(referenceAssetIds) => setDraft({ ...draft, referenceAssetIds })}
        addAssets={movie.addAssets}
        onGenerate={
          generateImage &&
          (() =>
            generateImage({
              name: draft.name || 'Location',
              prompt: locationReferencePrompt(data.universe, draft),
              aspectRatio: '16:9',
              onCreated: (assetId) =>
                setDraft((current) => ({
                  ...current,
                  referenceAssetIds: [...current.referenceAssetIds, assetId],
                })),
            }))
        }
      />
    </EditorSheet>
  );
};

const LocationsSection = ({
  data,
  movie,
  onImport,
}: {
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onImport: () => void;
}) => {
  const editor = useEditor<MovieLocation>();
  const assetsById = useMemo(
    () => new Map(data.world.assets.map((asset) => [asset.id, asset])),
    [data.world.assets]
  );
  const { locations } = data.world;
  const create = () => editor.edit(newLocation(data.universe.id), true);
  const actions = (
    <>
      <Button type="button" variant="outline" onClick={onImport}>
        <ImportIcon />
        Import
      </Button>
      <Button type="button" onClick={create}>
        <PlusIcon />
        New location
      </Button>
    </>
  );

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Locations"
        description="Places your stories return to. Each keeps one description and its reference images."
        actions={locations.length ? actions : undefined}
      />
      {locations.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {locations.map((location) => {
            const primary = location.referenceAssetIds[0];
            return (
              <li key={location.id} className="min-w-0">
                <MovieTile
                  className="h-full flex-row items-start"
                  onClick={() => editor.edit(location)}>
                  <AssetThumb
                    asset={primary ? assetsById.get(primary) : undefined}
                    className="w-14"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate font-semibold tracking-tight">{location.name}</span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">
                      {location.description || 'No description yet.'}
                    </span>
                  </span>
                </MovieTile>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<MapPinIcon />}
          title="No locations yet"
          description="Add the places where your stories happen."
          actions={actions}
        />
      )}
      {editor.item && (
        <LocationSheet
          key={editor.session}
          open={editor.open}
          location={editor.item}
          isNew={editor.isNew}
          data={data}
          movie={movie}
          onClose={editor.close}
        />
      )}
    </section>
  );
};

export default LocationsSection;
