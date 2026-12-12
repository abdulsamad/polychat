import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDistanceToNow } from 'date-fns';
import {
  AlertCircleIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  LayoutTemplateIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { languages, MOVIE_SAMPLES, type MovieSample, type MovieUniverse } from 'utils';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import useMovieLibrary from '@/hooks/useMovieLibrary';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { badgeVariants } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState, reportMovieError, ResponsiveSheet } from '@/components/Movie/shared';
import SampleShowcase from '@/components/Movie/SampleShowcase';
import UniverseDialogs, { type UniverseAction } from '@/components/Movie/UniverseDialogs';
import { loadSampleManifest, sampleMediaBytes } from '@/utils/movie-samples';
import Loading from '@/loading';

import type { Route } from './+types/movie';

export const meta = ({}: Route.MetaArgs) => [
  { title: 'Movie Maker - PolyChat' },
  {
    name: 'description',
    content: 'Build a reusable story world and turn it into multi-scene AI videos.',
  },
];

const formatMb = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

/** What each sample with media downloads, once its manifest has loaded. */
const useSampleSizes = (enabled: boolean) => {
  const [sizes, setSizes] = useState<Record<string, { bytes: number; clips: boolean }>>({});
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    for (const sample of MOVIE_SAMPLES)
      loadSampleManifest(sample)
        .then((media) => {
          if (active && media)
            setSizes((current) => ({
              ...current,
              [sample.id]: {
                bytes: sampleMediaBytes(media),
                clips: Object.keys(media.takes).length > 0,
              },
            }));
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [enabled]);
  return sizes;
};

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
    <p className="mt-auto flex flex-col gap-0.5 text-xs text-muted-foreground tabular-nums">
      <span className="truncate">
        {languageLabel(universe.language)} - {universe.defaults.aspectRatio}
      </span>
      <span>Updated {formatDistanceToNow(universe.updatedAt, { addSuffix: true })}</span>
    </p>
  </Card>
);

const MovieLibraryPage = () => {
  const { isReady, error: workspaceError, retry } = useCompareWorkspace();
  const library = useMovieLibrary(isReady);
  const navigate = useNavigate();
  const [action, setAction] = useState<UniverseAction | null>(null);
  const [samplesOpen, setSamplesOpen] = useState(false);
  /** The id of the sample being copied in, while it downloads and saves. */
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [sampleProgress, setSampleProgress] = useState<{ loaded: number; total: number } | null>(
    null
  );
  const sampleSizes = useSampleSizes(samplesOpen);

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

  const loadSample = async (sample: MovieSample) => {
    setLoadingSample(sample.id);
    setSampleProgress(null);
    try {
      const universeId = await library.loadSample(sample, (loaded, total) =>
        setSampleProgress({ loaded, total })
      );
      setSamplesOpen(false);
      navigate(`/movie/${universeId}`);
    } catch (error) {
      reportMovieError(error, 'Could not load the sample universe');
    } finally {
      setLoadingSample(null);
    }
  };

  const sampleButton = (
    <Button type="button" variant="outline" onClick={() => setSamplesOpen(true)}>
      <SparklesIcon />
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
            <h1 className="flex items-center gap-2 text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
              Movie Maker
              <span className={badgeVariants({ variant: 'outline' })}>Labs</span>
            </h1>
            <p className="mt-1.5 max-w-prose text-sm text-muted-foreground sm:text-base">
              Build a world once, with its characters, places and canon. Then tell as many stories
              in it as you like, and every character looks the same in each one.
            </p>
            <p className="mt-2 max-w-prose text-xs text-muted-foreground">
              An experiment, so it may change. Rendering video uses your own key and costs real
              money: a two-minute short is roughly $8-50 per pass at today's prices, depending on
              the model, plus any re-takes. Every render shows its price before anything is sent.
            </p>
          </div>
          {library.universes.length > 0 && (
            <div className="flex shrink-0 flex-wrap gap-2">
              {sampleButton}
              {newButton}
            </div>
          )}
        </header>

        <SampleShowcase />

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
            description="Load a sample to see how a world fits together, or start from a blank one."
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
      <ResponsiveSheet
        open={samplesOpen}
        onOpenChange={(open) => !loadingSample && setSamplesOpen(open)}
        title="Load a sample universe"
        description="You get your own copy to change."
        className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <ul className="flex flex-col gap-2">
          {MOVIE_SAMPLES.map((sample) => (
            <li key={sample.id}>
              <button
                type="button"
                disabled={loadingSample !== null}
                aria-busy={loadingSample === sample.id}
                onClick={() => void loadSample(sample)}
                className="flex w-full items-center gap-3 rounded-lg border border-border bg-background p-3 text-left transition-[border-color,transform] duration-150 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.98] disabled:opacity-60 motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/25">
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm font-semibold text-foreground">{sample.name}</span>
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    {sample.summary}
                  </span>
                  {loadingSample === sample.id && sampleProgress && sampleProgress.total > 0 ? (
                    <span
                      className="text-xs font-medium text-foreground tabular-nums"
                      aria-live="polite">
                      Downloading {formatMb(sampleProgress.loaded)} of{' '}
                      {formatMb(sampleProgress.total)}
                    </span>
                  ) : (
                    sampleSizes[sample.id] && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Includes {sampleSizes[sample.id].clips ? 'images and clips' : 'images'},{' '}
                        {formatMb(sampleSizes[sample.id].bytes)} download
                      </span>
                    )
                  )}
                </span>
                {loadingSample === sample.id ? (
                  <LoaderCircleIcon
                    className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronRightIcon
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      </ResponsiveSheet>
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
