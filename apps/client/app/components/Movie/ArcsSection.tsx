import { useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, RouteIcon, Trash2Icon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import type { MovieArc, MovieArcBeat } from 'utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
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

const swap = <T,>(items: readonly T[], from: number, to: number) => {
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};

const ArcSheet = ({
  open,
  arc,
  isNew,
  data,
  movie,
  onClose,
}: {
  open: boolean;
  arc: MovieArc;
  isNew: boolean;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  onClose: () => void;
}) => {
  const initialStories = data.stories
    .filter(({ arcIds }) => arcIds.includes(arc.id))
    .map(({ id }) => id);
  const [draft, setDraft] = useState(arc);
  const [storyIds, setStoryIds] = useState(initialStories);
  const dirty =
    isNew ||
    JSON.stringify(draft) !== JSON.stringify(arc) ||
    [...storyIds].sort().join() !== [...initialStories].sort().join();
  const updateBeat = (beatId: string, fields: Partial<MovieArcBeat>) =>
    setDraft({
      ...draft,
      beats: draft.beats.map((beat) => (beat.id === beatId ? { ...beat, ...fields } : beat)),
    });

  const remove = async () => {
    try {
      const removed = await movie.removeArc(arc.id);
      onClose();
      if (!removed) return;
      toast.success(`Deleted ${removed.arc.title}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void movie
              .restoreArc(removed.arc, removed.index, removed.storyIds)
              .catch((error) => reportMovieError(error, 'Could not restore the arc')),
        },
      });
    } catch (error) {
      reportMovieError(error, `Could not delete ${arc.title}`);
    }
  };

  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={isNew ? 'New arc' : `Edit ${arc.title}`}
      description="A storyline that runs across stories. Mark beats done as stories move it forward."
      dirty={dirty}
      canSave={Boolean(draft.title.trim())}
      onSave={async () => {
        try {
          await movie.saveArc(
            {
              ...draft,
              title: draft.title.trim(),
              beats: draft.beats
                .map((beat) => ({ ...beat, text: beat.text.trim() }))
                .filter(({ text }) => text),
            },
            storyIds
          );
        } catch (error) {
          reportMovieError(error, 'Could not save the arc');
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
      <Field label="Title">
        {(id) => (
          <Input
            id={id}
            value={draft.title}
            autoFocus={isNew}
            placeholder="Riya joins the Guard"
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            required
          />
        )}
      </Field>
      <Field label="Description">
        {(id) => (
          <Textarea
            id={id}
            rows={3}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        )}
      </Field>
      <Field label="Status">
        {(id) => (
          <Select
            value={draft.status}
            onValueChange={(status) =>
              setDraft({ ...draft, status: status as MovieArc['status'] })
            }>
            <SelectTrigger id={id} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="resolved">Resolved</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Field>

      <section className="flex flex-col gap-2" aria-labelledby="arc-beats">
        <div className="flex items-center justify-between gap-2">
          <h3 id="arc-beats" className="text-sm font-semibold tracking-tight">
            Beats
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setDraft({
                ...draft,
                beats: [...draft.beats, { id: crypto.randomUUID(), text: '', done: false }],
              })
            }>
            <PlusIcon />
            Add beat
          </Button>
        </div>
        {draft.beats.length ? (
          <ol className="flex flex-col gap-2">
            {draft.beats.map((beat, index) => (
              <li key={beat.id} className="flex items-center gap-2">
                <Checkbox
                  checked={beat.done}
                  aria-label={`Beat ${index + 1} done`}
                  onCheckedChange={(value) => updateBeat(beat.id, { done: value === true })}
                />
                <Input
                  value={beat.text}
                  aria-label={`Beat ${index + 1}`}
                  placeholder="What happens"
                  autoFocus={!beat.text && index === draft.beats.length - 1}
                  onChange={(event) => updateBeat(beat.id, { text: event.target.value })}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0"
                  disabled={index === 0}
                  aria-label={`Move beat ${index + 1} up`}
                  onClick={() =>
                    setDraft({ ...draft, beats: swap(draft.beats, index, index - 1) })
                  }>
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0"
                  disabled={index === draft.beats.length - 1}
                  aria-label={`Move beat ${index + 1} down`}
                  onClick={() =>
                    setDraft({ ...draft, beats: swap(draft.beats, index, index + 1) })
                  }>
                  <ArrowDownIcon />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0"
                  aria-label={`Remove beat ${index + 1}`}
                  onClick={() =>
                    setDraft({ ...draft, beats: draft.beats.filter(({ id }) => id !== beat.id) })
                  }>
                  <XIcon />
                </Button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No beats yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="arc-stories">
        <h3 id="arc-stories" className="text-sm font-semibold tracking-tight">
          Stories on this arc
        </h3>
        {data.stories.length ? (
          <ul className="flex flex-col gap-2">
            {data.stories.map((story) => (
              <li key={story.id}>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={storyIds.includes(story.id)}
                    onCheckedChange={(value) =>
                      setStoryIds(
                        value === true
                          ? [...storyIds, story.id]
                          : storyIds.filter((id) => id !== story.id)
                      )
                    }
                  />
                  {story.title}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Create a story to link it to this arc.</p>
        )}
      </section>
    </EditorSheet>
  );
};

const ArcsSection = ({ data, movie }: { data: MovieUniverseData; movie: MovieUniverseState }) => {
  const editor = useEditor<MovieArc>();
  const { arcs } = data.world;
  const create = () =>
    editor.edit(
      {
        id: crypto.randomUUID(),
        universeId: data.universe.id,
        title: '',
        description: '',
        beats: [],
        status: 'open',
      },
      true
    );

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Arcs"
        description="Storylines that run across stories, broken into beats you tick off as they happen."
        actions={
          arcs.length ? (
            <Button type="button" onClick={create}>
              <PlusIcon />
              New arc
            </Button>
          ) : undefined
        }
      />
      {arcs.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {arcs.map((arc) => {
            const done = arc.beats.filter((beat) => beat.done).length;
            const stories = data.stories.filter(({ arcIds }) => arcIds.includes(arc.id));
            return (
              <li key={arc.id} className="min-w-0">
                <MovieTile className="h-full" onClick={() => editor.edit(arc)}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="truncate font-semibold tracking-tight">{arc.title}</span>
                    <Badge variant={arc.status === 'resolved' ? 'secondary' : 'outline'}>
                      {arc.status === 'resolved' ? 'Resolved' : 'Open'}
                    </Badge>
                  </span>
                  {arc.description && (
                    <span className="line-clamp-2 text-sm text-muted-foreground">
                      {arc.description}
                    </span>
                  )}
                  <span className="mt-auto flex flex-col gap-1.5">
                    <span className="flex justify-between text-xs text-muted-foreground tabular-nums">
                      <span>
                        {done} of {arc.beats.length} beats
                      </span>
                      <span>
                        {stories.length} {stories.length === 1 ? 'story' : 'stories'}
                      </span>
                    </span>
                    <span
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-label={`${arc.title} progress`}
                      aria-valuemin={0}
                      aria-valuemax={arc.beats.length || 1}
                      aria-valuenow={done}>
                      <span
                        className="block h-full origin-left rounded-full bg-primary"
                        style={{
                          transform: `scaleX(${arc.beats.length ? done / arc.beats.length : 0})`,
                        }}
                      />
                    </span>
                  </span>
                </MovieTile>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<RouteIcon />}
          title="No arcs yet"
          description="Track a storyline across sequels and side stories, beat by beat."
          actions={
            <Button type="button" onClick={create}>
              <PlusIcon />
              New arc
            </Button>
          }
        />
      )}
      {editor.item && (
        <ArcSheet
          key={editor.session}
          open={editor.open}
          arc={editor.item}
          isNew={editor.isNew}
          data={data}
          movie={movie}
          onClose={editor.close}
        />
      )}
    </section>
  );
};

export default ArcsSection;
