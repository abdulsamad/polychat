import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BookOpenIcon, CheckCircle2Icon, FilmIcon, PlusIcon, Trash2Icon } from 'lucide-react';

import { createMovieStory, type MovieStory, type MovieStoryKind } from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { enqueuePersistence } from '@/store';
import { getMovieTakes } from '@/utils/lforage';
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
import {
  EditorSheet,
  EmptyState,
  Field,
  MovieTile,
  reportMovieError,
  SectionHeader,
  useEditor,
} from './shared';

export const storyKindLabels: Record<MovieStoryKind, string> = {
  sequel: 'Sequel',
  standalone: 'Standalone',
  side: 'Side story',
  prequel: 'Prequel',
};

export const StorySheet = ({
  open,
  story,
  isNew,
  data,
  movie,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  story: MovieStory;
  isNew: boolean;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onClose: () => void;
  onSaved?: (story: MovieStory) => void;
  onDeleted?: () => void;
}) => {
  const [draft, setDraft] = useState(story);
  const [budget, setBudget] = useState(story.budget === undefined ? '' : String(story.budget));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const parsedBudget = budget.trim() === '' ? undefined : Number(budget);
  const budgetValid =
    parsedBudget === undefined || (Number.isFinite(parsedBudget) && parsedBudget > 0);
  const dirty =
    isNew || JSON.stringify(draft) !== JSON.stringify(story) || parsedBudget !== story.budget;
  const sceneCount = data.scenes.filter(({ storyId }) => storyId === story.id).length;

  return (
    <>
      <EditorSheet
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={isNew ? 'New story' : `Edit ${story.title}`}
        description="A story reuses this universe's characters, places and assets."
        dirty={dirty}
        canSave={Boolean(draft.title.trim()) && budgetValid}
        onSave={async () => {
          const { budget: _previous, ...rest } = draft;
          const next = {
            ...rest,
            title: draft.title.trim(),
            ...(parsedBudget !== undefined ? { budget: parsedBudget } : {}),
          };
          try {
            // An existing story merges into the stored copy, so changes saved while the sheet
            // was open (scenes, assist costs) are kept.
            if (isNew) await movie.saveStory(next);
            else
              await movie.updateStory(story.id, ({ budget: _budget, ...current }) => ({
                ...current,
                title: next.title,
                logline: next.logline,
                kind: next.kind,
                canonMode: next.canonMode,
                arcIds: next.arcIds,
                ...(next.budget !== undefined ? { budget: next.budget } : {}),
              }));
            onSaved?.(next);
          } catch (error) {
            reportMovieError(error, 'Could not save the story');
            return false;
          }
        }}
        footerStart={
          !isNew && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive"
              onClick={() => setConfirmDelete(true)}>
              <Trash2Icon />
              Delete
            </Button>
          )
        }>
        <Field label="Title">
          {(id) => (
            <Input
              id={id}
              value={draft.title}
              autoFocus={isNew}
              placeholder="The Cartographer returns"
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              required
            />
          )}
        </Field>
        <Field label="Logline" hint="One or two sentences: who wants what, and what is in the way.">
          {(id, hint) => (
            <Textarea
              id={id}
              aria-describedby={hint}
              rows={3}
              value={draft.logline}
              onChange={(event) => setDraft({ ...draft, logline: event.target.value })}
            />
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Kind">
            {(id) => (
              <Select
                value={draft.kind}
                onValueChange={(kind) => setDraft({ ...draft, kind: kind as MovieStoryKind })}>
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(storyKindLabels).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field
            label="Budget (USD)"
            hint={
              budgetValid ? 'Optional. Renders stop at this total.' : 'Enter an amount above 0.'
            }>
            {(id, hint) => (
              <Input
                id={id}
                aria-describedby={hint}
                aria-invalid={!budgetValid}
                inputMode="decimal"
                placeholder="No limit"
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field
          label="Canon"
          hint="Prequels and alternate takes usually ignore what later stories made true.">
          {(id, hint) => (
            <Select
              value={draft.canonMode}
              onValueChange={(canonMode) =>
                setDraft({ ...draft, canonMode: canonMode as MovieStory['canonMode'] })
              }>
              <SelectTrigger id={id} aria-describedby={hint}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="current">Use all active canon</SelectItem>
                <SelectItem value="ignore">Ignore canon</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
        {data.world.arcs.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Arcs this story moves</legend>
            {data.world.arcs.map((arc) => (
              <label key={arc.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft.arcIds.includes(arc.id)}
                  onCheckedChange={(value) =>
                    setDraft({
                      ...draft,
                      arcIds:
                        value === true
                          ? [...draft.arcIds, arc.id]
                          : draft.arcIds.filter((id) => id !== arc.id),
                    })
                  }
                />
                {arc.title}
              </label>
            ))}
          </fieldset>
        )}
      </EditorSheet>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {story.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              {sceneCount
                ? `Its ${sceneCount} scene${sceneCount === 1 ? '' : 's'} and every take are removed from this device.`
                : 'The story is removed from this device.'}{' '}
              Canon facts it added stay in the universe. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                try {
                  await movie.removeStory(story.id);
                  onClose();
                  onDeleted?.();
                } catch (error) {
                  reportMovieError(error, `Could not delete ${story.title}`);
                }
              }}>
              Delete story
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

/**
 * A poster per story: the frame of the first approved take in story order. Takes live in their
 * own store per story, so they are read once here rather than kept in the universe data.
 */
const useStoryPosters = ({ stories, scenes }: MovieUniverseData) => {
  const [posters, setPosters] = useState<Readonly<Record<string, string>>>({});
  const approvals = stories
    .map(
      ({ id, sceneIds }) =>
        `${id}:${sceneIds.map((sceneId) => scenes.find((scene) => scene.id === sceneId)?.approvedTakeId ?? '').join(',')}`
    )
    .join('|');

  useEffect(() => {
    let active = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const story of stories) {
        const approvedIds = story.sceneIds.flatMap(
          (sceneId) => scenes.find(({ id }) => id === sceneId)?.approvedTakeId ?? []
        );
        if (!approvedIds.length) continue;
        const takes = await enqueuePersistence(() => getMovieTakes(story.id));
        const thumbnail = approvedIds
          .map((takeId) => takes.find(({ id }) => id === takeId))
          .find((take) => take?.thumbnail && !take.deletedAt)?.thumbnail;
        if (thumbnail) next[story.id] = thumbnail;
      }
      if (active) setPosters(next);
    })().catch((error) => console.error('Failed to load story posters', error));
    return () => {
      active = false;
    };
    // The approvals signature covers every input the posters depend on.
  }, [approvals]);

  return posters;
};

const StoriesSection = ({
  data,
  movie,
}: {
  data: MovieUniverseData;
  movie: MovieUniverseState;
}) => {
  const editor = useEditor<MovieStory>();
  const navigate = useNavigate();
  const posters = useStoryPosters(data);
  const openStory = (storyId: string) => navigate(`/movie/${data.universe.id}/story/${storyId}`);
  const create = () =>
    editor.edit(
      createMovieStory({
        id: crypto.randomUUID(),
        universeId: data.universe.id,
        now: Date.now(),
        title: '',
        kind: data.stories.length ? 'sequel' : 'standalone',
      }),
      true
    );

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Stories"
        description="Sequels, standalones, side stories and prequels, all built on this universe."
        actions={
          data.stories.length ? (
            <Button type="button" onClick={create}>
              <PlusIcon />
              New story
            </Button>
          ) : undefined
        }
      />
      {data.stories.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.stories.map((story) => {
            const storyScenes = data.scenes.filter(({ storyId }) => storyId === story.id);
            const scenes = storyScenes.length;
            // An insert needs no take: it is built from its image at export.
            const approved = storyScenes.filter((scene) =>
              scene.type === 'insert'
                ? Boolean(scene.insert?.assetId)
                : Boolean(scene.approvedTakeId)
            ).length;
            const exported = data.world.assets.some(({ id }) => id === story.finalExportAssetId);
            const poster = posters[story.id];
            return (
              <li key={story.id} className="min-w-0">
                <MovieTile className="h-full" onClick={() => openStory(story.id)}>
                  <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
                    {poster ? (
                      <img
                        src={poster}
                        alt=""
                        className="size-full object-cover animate-in fade-in-0 duration-300 motion-reduce:animate-none"
                      />
                    ) : (
                      <FilmIcon className="size-6 text-muted-foreground" aria-hidden="true" />
                    )}
                  </span>
                  <span className="flex items-start justify-between gap-2">
                    <span className="truncate font-semibold tracking-tight">{story.title}</span>
                    <Badge variant="outline" className="shrink-0">
                      {storyKindLabels[story.kind]}
                    </Badge>
                  </span>
                  <span className="line-clamp-3 text-sm text-muted-foreground">
                    {story.logline || 'No logline yet.'}
                  </span>
                  <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span>
                      {scenes} {scenes === 1 ? 'scene' : 'scenes'}
                      {scenes > 0 && `, ${approved} approved`}
                    </span>
                    {exported ? (
                      <span className="flex items-center gap-1 text-foreground">
                        <CheckCircle2Icon className="size-3.5 text-primary" aria-hidden="true" />
                        Exported
                      </span>
                    ) : (
                      story.budget !== undefined && <span>Budget ${story.budget.toFixed(2)}</span>
                    )}
                    {story.speakerSlots.length > 0 && (
                      <Badge variant="secondary" className="font-medium">
                        {story.speakerSlots.length} speaker{' '}
                        {story.speakerSlots.length === 1 ? 'slot' : 'slots'} to fill
                      </Badge>
                    )}
                  </span>
                </MovieTile>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<BookOpenIcon />}
          title="No stories yet"
          description="Start a story to put this universe's characters into scenes."
          actions={
            <Button type="button" onClick={create}>
              <PlusIcon />
              New story
            </Button>
          }
        />
      )}
      {editor.item && (
        <StorySheet
          key={editor.session}
          open={editor.open}
          story={editor.item}
          isNew={editor.isNew}
          data={data}
          movie={movie}
          onClose={editor.close}
          onSaved={(saved) => editor.isNew && openStory(saved.id)}
        />
      )}
    </section>
  );
};

export default StoriesSection;
