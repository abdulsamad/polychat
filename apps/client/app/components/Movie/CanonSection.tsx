import { useId, useState } from 'react';
import {
  ArchiveRestoreIcon,
  ArchiveIcon,
  PencilIcon,
  ScrollTextIcon,
  Trash2Icon,
} from 'lucide-react';
import { toast } from 'sonner';

import type { MovieCanonFact, MovieCanonStatus } from 'utils';
import { cn } from '@/utils';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, reportMovieError, SectionHeader } from './shared';

const NO_STORY = 'none';

const StoryPicker = ({
  id,
  value,
  stories,
  onChange,
}: {
  id?: string;
  value: string | undefined;
  stories: MovieUniverseData['stories'];
  onChange: (storyId: string | undefined) => void;
}) => (
  <Select
    value={value ?? NO_STORY}
    onValueChange={(next) => onChange(next === NO_STORY ? undefined : next)}>
    <SelectTrigger
      id={id}
      className="h-8 w-full text-sm sm:w-48"
      aria-label="Story this fact came from">
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      <SelectItem value={NO_STORY}>No source story</SelectItem>
      {stories.map((story) => (
        <SelectItem key={story.id} value={story.id}>
          {story.title}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

const CanonFactRow = ({
  fact,
  stories,
  movie,
}: {
  fact: MovieCanonFact;
  stories: MovieUniverseData['stories'];
  movie: MovieUniverseState;
}) => {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [sourceStoryId, setSourceStoryId] = useState(fact.sourceStoryId);
  const source = stories.find(({ id }) => id === fact.sourceStoryId);
  const save = (next: MovieCanonFact) =>
    movie.saveCanonFact(next).catch((error) => reportMovieError(error, 'Could not save the fact'));

  const remove = async () => {
    try {
      const removed = await movie.removeCanonFact(fact.id);
      if (!removed) return;
      toast.success('Fact deleted', {
        action: {
          label: 'Undo',
          onClick: () =>
            void movie
              .restoreCanonFact(removed.fact, removed.index)
              .catch((error) => reportMovieError(error, 'Could not restore the fact')),
        },
      });
    } catch (error) {
      reportMovieError(error, 'Could not delete the fact');
    }
  };

  if (editing)
    return (
      <li className="flex flex-col gap-2 p-3">
        <Textarea
          value={text}
          rows={2}
          autoFocus
          aria-label="Fact"
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <StoryPicker value={sourceStoryId} stories={stories} onChange={setSourceStoryId} />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setText(fact.text);
                setSourceStoryId(fact.sourceStoryId);
                setEditing(false);
              }}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!text.trim()}
              onClick={async () => {
                const { sourceStoryId: _previous, ...rest } = fact;
                await save({
                  ...rest,
                  text: text.trim(),
                  ...(sourceStoryId ? { sourceStoryId } : {}),
                });
                setEditing(false);
              }}>
              Save
            </Button>
          </div>
        </div>
      </li>
    );

  return (
    <li className="flex items-start gap-3 p-3">
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'text-sm text-foreground',
            fact.status === 'retired' &&
              'text-muted-foreground line-through decoration-muted-foreground/50'
          )}>
          {fact.text}
        </p>
        {source && (
          <Badge variant="outline" className="mt-1.5 font-normal text-muted-foreground">
            From {source.title}
          </Badge>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Edit fact"
          onClick={() => setEditing(true)}>
          <PencilIcon />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={fact.status === 'active' ? 'Retire fact' : 'Restore fact'}
          onClick={() =>
            save({ ...fact, status: fact.status === 'active' ? 'retired' : 'active' })
          }>
          {fact.status === 'active' ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
        </Button>
        {fact.status === 'retired' && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Delete fact"
            className="text-destructive"
            onClick={remove}>
            <Trash2Icon />
          </Button>
        )}
      </div>
    </li>
  );
};

const CanonSection = ({ data, movie }: { data: MovieUniverseData; movie: MovieUniverseState }) => {
  const [status, setStatus] = useState<MovieCanonStatus>('active');
  const [text, setText] = useState('');
  const [sourceStoryId, setSourceStoryId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const inputId = useId();
  const { canon } = data.world;
  const counts = {
    active: canon.filter((fact) => fact.status === 'active').length,
    retired: canon.filter((fact) => fact.status === 'retired').length,
  };
  const facts = canon.filter((fact) => fact.status === status);

  const add = async () => {
    if (!text.trim() || adding) return;
    setAdding(true);
    try {
      await movie.saveCanonFact({
        id: crypto.randomUUID(),
        universeId: data.universe.id,
        text: text.trim(),
        status: 'active',
        createdAt: Date.now(),
        ...(sourceStoryId ? { sourceStoryId } : {}),
      });
      setText('');
      setStatus('active');
    } catch (error) {
      reportMovieError(error, 'Could not add the fact');
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="flex flex-col gap-5">
      <SectionHeader
        title="Canon"
        description="Facts that are now true in this universe. You see them while writing scenes and AI assists can read them. They are never sent to the video model."
      />
      <form
        className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}>
        <label htmlFor={inputId} className="sr-only">
          New fact
        </label>
        <Textarea
          id={inputId}
          rows={2}
          value={text}
          placeholder="Tony now knows the old man was Sheru Bhai."
          className="resize-none border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void add();
            }
          }}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <StoryPicker value={sourceStoryId} stories={data.stories} onChange={setSourceStoryId} />
          <Button
            type="submit"
            size="sm"
            disabled={!text.trim() || adding}
            className="self-end sm:self-auto">
            Add fact
          </Button>
        </div>
      </form>

      {canon.length > 0 && (
        <div
          className="flex gap-1 self-start rounded-lg bg-muted p-1"
          role="group"
          aria-label="Show facts">
          {(['active', 'retired'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={status === value}
              className="h-7 px-3 aria-pressed:bg-background aria-pressed:shadow-sm"
              onClick={() => setStatus(value)}>
              {value === 'active' ? 'Active' : 'Retired'}
              <span className="text-muted-foreground tabular-nums">{counts[value]}</span>
            </Button>
          ))}
        </div>
      )}

      {canon.length === 0 ? (
        <EmptyState
          icon={<ScrollTextIcon />}
          title="No canon yet"
          description="When a story changes what is true, add it here so later stories stay consistent."
        />
      ) : facts.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {status === 'active' ? 'Every fact is retired.' : 'No retired facts.'}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {facts.map((fact) => (
            <CanonFactRow key={fact.id} fact={fact} stories={data.stories} movie={movie} />
          ))}
        </ul>
      )}
    </section>
  );
};

export default CanonSection;
