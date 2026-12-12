import { useEffect, useState } from 'react';
import { CheckIcon, LoaderCircleIcon } from 'lucide-react';
import { toast } from 'sonner';

import {
  latestAssetVersions,
  type MovieImportPick,
  type MovieUniverse,
  type MovieWorld,
} from 'utils';
import { enqueuePersistence } from '@/store';
import type { MovieUniverseState } from '@/hooks/useMovieUniverse';
import { getMovieUniverses, getMovieWorld } from '@/utils/lforage';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AssetThumb } from './AssetMedia';
import { Field, reportMovieError } from './shared';

export type MovieImportType = MovieImportPick['type'];

const typeLabels: Record<MovieImportType, string> = {
  character: 'Characters',
  location: 'Locations',
  asset: 'Assets',
};

/** Copies records from another universe. The copies get new ids and do not follow the source. */
const ImportDialog = ({
  open,
  onOpenChange,
  universeId,
  initialType,
  movie,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  universeId: string;
  initialType: MovieImportType;
  movie: MovieUniverseState;
}) => {
  const [type, setType] = useState<MovieImportType>(initialType);
  const [universes, setUniverses] = useState<MovieUniverse[] | null>(null);
  const [sourceId, setSourceId] = useState<string>();
  const [world, setWorld] = useState<MovieWorld | null>(null);
  const [busyId, setBusyId] = useState<string>();
  const [imported, setImported] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setType(initialType);
    setImported([]);
    let active = true;
    enqueuePersistence(getMovieUniverses)
      .then((stored) => {
        if (!active) return;
        const others = stored.filter(({ id, isTemplate }) => id !== universeId && !isTemplate);
        setUniverses(others);
        setSourceId((current) =>
          current && others.some(({ id }) => id === current) ? current : others[0]?.id
        );
      })
      .catch((error) => reportMovieError(error, 'Could not load your universes'));
    return () => {
      active = false;
    };
  }, [initialType, open, universeId]);

  useEffect(() => {
    setWorld(null);
    if (!open || !sourceId) return;
    let active = true;
    enqueuePersistence(() => getMovieWorld(sourceId))
      .then((stored) => active && setWorld(stored))
      .catch((error) => reportMovieError(error, 'Could not load that universe'));
    return () => {
      active = false;
    };
  }, [open, sourceId]);

  const items = !world
    ? []
    : type === 'character'
      ? world.characters.map(({ id, name, bible, looks }) => ({
          id,
          name,
          detail: `${looks.length} ${looks.length === 1 ? 'look' : 'looks'} - ${bible}`,
          asset: world.assets.find((asset) => asset.id === looks[0]?.referenceAssetIds[0]),
        }))
      : type === 'location'
        ? world.locations.map(({ id, name, description, referenceAssetIds }) => ({
            id,
            name,
            detail: description,
            asset: world.assets.find((asset) => asset.id === referenceAssetIds[0]),
          }))
        : latestAssetVersions(world.assets.filter(({ origin }) => origin !== 'frame')).map(
            (asset) => ({
              id: asset.id,
              name: asset.name,
              detail: asset.description || `Version ${asset.version}`,
              asset,
            })
          );

  const importItem = async (id: string, name: string) => {
    if (!sourceId) return;
    setBusyId(id);
    try {
      await movie.importRecord(sourceId, { type, id });
      setImported((current) => [...current, `${type}:${id}`]);
      toast.success(`Imported ${name}`);
    } catch (error) {
      reportMovieError(error, `Could not import ${name}`);
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import from another universe</DialogTitle>
          <DialogDescription>
            You get an independent copy with its reference images. Later edits to either universe do
            not affect the other.
          </DialogDescription>
        </DialogHeader>
        {universes === null ? (
          <LoaderCircleIcon
            className="mx-auto my-6 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-label="Loading"
          />
        ) : universes.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            There is no other universe to import from yet.
          </p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label="From">
                {(id) => (
                  <Select value={sourceId} onValueChange={setSourceId}>
                    <SelectTrigger id={id}>
                      <SelectValue placeholder="Choose a universe" />
                    </SelectTrigger>
                    <SelectContent>
                      {universes.map((universe) => (
                        <SelectItem key={universe.id} value={universe.id}>
                          {universe.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <div
                className="flex gap-1 self-end rounded-lg bg-muted p-1"
                role="group"
                aria-label="What to import">
                {(Object.keys(typeLabels) as MovieImportType[]).map((value) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={type === value}
                    className="h-7 px-2.5 aria-pressed:bg-background aria-pressed:shadow-sm"
                    onClick={() => setType(value)}>
                    {typeLabels[value]}
                  </Button>
                ))}
              </div>
            </div>
            <ul className="-mx-2 min-h-24 overflow-y-auto px-2">
              {!world ? (
                <li className="py-6 text-center">
                  <LoaderCircleIcon
                    className="mx-auto animate-spin text-muted-foreground motion-reduce:animate-none"
                    aria-label="Loading"
                  />
                </li>
              ) : items.length === 0 ? (
                <li className="py-6 text-center text-sm text-muted-foreground">
                  No {typeLabels[type].toLowerCase()} in that universe.
                </li>
              ) : (
                items.map((item) => {
                  const done = imported.includes(`${type}:${item.id}`);
                  return (
                    <li
                      key={item.id}
                      className="flex items-center gap-3 border-b border-border py-2.5 last:border-0">
                      <AssetThumb asset={item.asset} className="w-10" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{item.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {item.detail}
                        </span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={done ? 'ghost' : 'outline'}
                        disabled={Boolean(busyId)}
                        onClick={() => importItem(item.id, item.name)}>
                        {busyId === item.id ? (
                          <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
                        ) : done ? (
                          <CheckIcon />
                        ) : null}
                        {done ? 'Import again' : 'Import'}
                      </Button>
                    </li>
                  );
                })
              )}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ImportDialog;
