import { useEffect, useState } from 'react';
import { LoaderCircleIcon } from 'lucide-react';

import type { MovieUniverse } from 'utils';
import type { MovieLibrary } from '@/hooks/useMovieLibrary';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, reportMovieError } from './shared';

export type UniverseAction =
  | { type: 'create' }
  | { type: 'from-template'; universe: MovieUniverse }
  | { type: 'duplicate'; universe: MovieUniverse }
  | { type: 'template'; universe: MovieUniverse }
  | { type: 'delete'; universe: MovieUniverse };

const copy = {
  create: {
    title: 'New universe',
    description: 'A world you can build many stories on: its characters, places, assets and canon.',
    submit: 'Create universe',
  },
  'from-template': {
    title: 'New universe from template',
    description:
      'Starts with the template settings, arcs and story outlines. You add the characters.',
    submit: 'Create universe',
  },
  duplicate: {
    title: 'Duplicate universe',
    description:
      'A full, independent copy. Media files are shared, so the copy takes little extra space.',
    submit: 'Duplicate',
  },
  template: {
    title: 'Save as template',
    description:
      'Keeps the settings, arcs and story outlines with speaker slots. Characters, assets and canon are left out.',
    submit: 'Save template',
  },
} as const;

const defaultName = (action: Exclude<UniverseAction, { type: 'delete' }>) => {
  if (action.type === 'create') return '';
  if (action.type === 'from-template') return action.universe.name.replace(/ template$/, '');
  if (action.type === 'duplicate') return `${action.universe.name} copy`;
  return `${action.universe.name} template`;
};

/**
 * One dialog for every universe-level action. It resolves with the id of a created universe so
 * the caller can open it.
 */
const UniverseDialogs = ({
  action,
  onClose,
  library,
  onCreated,
  onDeleted,
}: {
  action: UniverseAction | null;
  onClose: () => void;
  library: MovieLibrary;
  onCreated: (universeId: string, action: UniverseAction) => void;
  onDeleted?: (universe: MovieUniverse) => void;
}) => {
  // The last action stays rendered while the dialog animates out.
  const [shown, setShown] = useState(action);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [includeStories, setIncludeStories] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!action) return;
    setShown(action);
    setBusy(false);
    if (action.type !== 'delete') setName(defaultName(action));
    setDescription('');
    setIncludeStories(true);
  }, [action]);

  const run = async () => {
    if (!shown || busy) return;
    setBusy(true);
    try {
      if (shown.type === 'delete') {
        await library.remove(shown.universe.id);
        onClose();
        onDeleted?.(shown.universe);
        return;
      }
      const trimmed = name.trim();
      const id =
        shown.type === 'create'
          ? await library.createUniverse({ name: trimmed, description: description.trim() })
          : shown.type === 'from-template'
            ? await library.createFromTemplate(shown.universe.id, trimmed)
            : shown.type === 'duplicate'
              ? await library.duplicate(shown.universe.id, { name: trimmed, includeStories })
              : await library.saveTemplate(shown.universe.id, trimmed);
      onClose();
      onCreated(id, shown);
    } catch (error) {
      reportMovieError(
        error,
        shown.type === 'delete'
          ? `Could not delete ${shown.universe.name}`
          : 'Could not create the universe'
      );
    } finally {
      setBusy(false);
    }
  };

  if (shown?.type === 'delete')
    return (
      <AlertDialog
        open={action?.type === 'delete'}
        onOpenChange={(open) => !open && !busy && onClose()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {shown.universe.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its characters, stories, takes and any media no other universe uses are removed from
              this device. Copies made from it are not affected. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void run();
              }}>
              {busy && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />}
              Delete universe
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );

  const text = shown ? copy[shown.type] : copy.create;
  return (
    <Dialog
      open={Boolean(action) && action?.type !== 'delete'}
      onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={name}
                placeholder="Sheru Bhai Universe"
                onChange={(event) => setName(event.target.value)}
                required
              />
            )}
          </Field>
          {shown?.type === 'create' && (
            <Field label="Description" hint="Optional.">
              {(id, hint) => (
                <Textarea
                  id={id}
                  aria-describedby={hint}
                  rows={3}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              )}
            </Field>
          )}
          {shown?.type === 'duplicate' && (
            <label className="flex items-start gap-3 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={includeStories}
                onCheckedChange={(value) => setIncludeStories(value === true)}
              />
              <span>
                <span className="font-medium">Include stories</span>
                <span className="block text-muted-foreground">
                  Scenes and finished takes are copied. Spend starts again at zero.
                </span>
              </span>
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />}
              {text.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default UniverseDialogs;
