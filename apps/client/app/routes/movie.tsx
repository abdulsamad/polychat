import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDistanceToNow } from 'date-fns';
import {
  AlertCircleIcon,
  ClapperboardIcon,
  LayoutTemplateIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { languages, type MovieUniverse } from 'utils';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import useMovieLibrary from '@/hooks/useMovieLibrary';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState, reportMovieError } from '@/components/Movie/shared';
import UniverseDialogs, { type UniverseAction } from '@/components/Movie/UniverseDialogs';
import Loading from '@/loading';

import type { Route } from './+types/movie';

export const meta = ({}: Route.MetaArgs) => [
  { title: 'Movie Maker - PolyChat' },
  {
    name: 'description',
    content: 'Build a reusable story world and turn it into multi-scene AI videos.',
  },
];

const languageLabel = (code: string) =>
  languages.find((language) => language.code === code)?.text ?? code;

const UniverseCard = ({
  universe,
  onAction,
}: {
  universe: MovieUniverse;
  onAction: (action: UniverseAction) => void;
}) => (
  <Card className="relative flex h-full flex-col gap-3 p-4 transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/20 [@media(hover:hover)_and_(pointer:fine)]:hover:shadow-md">
    <div className="flex items-start justify-between gap-2">
      <h3 className="min-w-0 text-base leading-snug font-semibold tracking-tight">
        <Link
          to={`/movie/${universe.id}`}
          className="line-clamp-2 after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none">
          {universe.name}
        </Link>
      </h3>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="relative z-10 -mt-1 -mr-2 size-8 shrink-0"
            aria-label={`Actions for ${universe.name}`}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {universe.isTemplate ? (
            <DropdownMenuItem onSelect={() => onAction({ type: 'from-template', universe })}>
              New universe from template
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => onAction({ type: 'template', universe })}>
              Save as template
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => onAction({ type: 'duplicate', universe })}>
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => onAction({ type: 'delete', universe })}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <p className="line-clamp-2 text-sm text-muted-foreground">
      {universe.description || (universe.isTemplate ? 'Template' : 'No description yet.')}
    </p>
    <p className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
      <span>{languageLabel(universe.language)}</span>
      <span aria-hidden="true">-</span>
      <span>{universe.defaults.aspectRatio}</span>
      <span aria-hidden="true">-</span>
      <span>Updated {formatDistanceToNow(universe.updatedAt, { addSuffix: true })}</span>
    </p>
  </Card>
);

const MovieLibraryPage = () => {
  const { isReady, error: workspaceError, retry } = useCompareWorkspace();
  const library = useMovieLibrary(isReady);
  const navigate = useNavigate();
  const [action, setAction] = useState<UniverseAction | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);

  if (workspaceError)
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertCircleIcon className="size-4" />
          <AlertTitle>Movie Maker is unavailable</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <p>{workspaceError} Your chats were not changed.</p>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );

  if (!isReady || library.isLoading) return <Loading />;

  const byNewest = (a: MovieUniverse, b: MovieUniverse) => b.updatedAt - a.updatedAt;
  const universes = library.universes.filter(({ isTemplate }) => !isTemplate).sort(byNewest);
  const templates = library.universes.filter(({ isTemplate }) => isTemplate).sort(byNewest);

  const loadSample = async () => {
    setLoadingSample(true);
    try {
      navigate(`/movie/${await library.loadSample()}`);
    } catch (error) {
      reportMovieError(error, 'Could not load the sample universe');
    } finally {
      setLoadingSample(false);
    }
  };

  const sampleButton = (
    <Button type="button" variant="outline" disabled={loadingSample} onClick={loadSample}>
      {loadingSample ? (
        <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
      ) : (
        <SparklesIcon />
      )}
      Load sample universe
    </Button>
  );
  const newButton = (
    <Button type="button" onClick={() => setAction({ type: 'create' })}>
      <PlusIcon />
      New universe
    </Button>
  );

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 pt-6 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:px-6 sm:pt-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
              Movie Maker
            </h1>
            <p className="mt-1.5 max-w-prose text-sm text-muted-foreground sm:text-base">
              Build a world once, with its characters, places and canon. Then tell as many stories
              in it as you like, and every character looks the same in each one.
            </p>
          </div>
          {library.universes.length > 0 && (
            <div className="flex shrink-0 flex-wrap gap-2">
              {sampleButton}
              {newButton}
            </div>
          )}
        </header>

        {library.error && (
          <Alert variant="destructive">
            <AlertCircleIcon className="size-4" />
            <AlertTitle>Your universes could not be loaded</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void library.refresh()}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {library.universes.length === 0 && !library.error ? (
          <EmptyState
            icon={<ClapperboardIcon />}
            title="Start your first universe"
            description="Load the sample to see how a world fits together, or start from a blank one."
            actions={
              <>
                {sampleButton}
                {newButton}
              </>
            }
          />
        ) : (
          <>
            <section aria-labelledby="movie-universes" className="flex flex-col gap-3">
              <h2
                id="movie-universes"
                className="text-sm font-semibold tracking-tight text-muted-foreground">
                Universes
              </h2>
              {universes.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {universes.map((universe) => (
                    <li key={universe.id} className="min-w-0">
                      <UniverseCard universe={universe} onAction={setAction} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No universes yet. Create one, or start one from a template below.
                </p>
              )}
            </section>
            {templates.length > 0 && (
              <section aria-labelledby="movie-templates" className="flex flex-col gap-3">
                <h2
                  id="movie-templates"
                  className="flex items-center gap-2 text-sm font-semibold tracking-tight text-muted-foreground">
                  <LayoutTemplateIcon className="size-4" aria-hidden="true" />
                  Templates
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {templates.map((template) => (
                    <li key={template.id} className="min-w-0">
                      <UniverseCard universe={template} onAction={setAction} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      <UniverseDialogs
        action={action}
        onClose={() => setAction(null)}
        library={library}
        onCreated={(universeId, done) => {
          if (done.type === 'template') {
            toast.success('Template saved', {
              action: { label: 'Open', onClick: () => navigate(`/movie/${universeId}`) },
            });
            return;
          }
          navigate(`/movie/${universeId}`);
        }}
      />
    </div>
  );
};

export default MovieLibraryPage;
