import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  AlertCircleIcon,
  BookOpenIcon,
  ChevronLeftIcon,
  ImagesIcon,
  LayoutTemplateIcon,
  MapPinIcon,
  MoreHorizontalIcon,
  RouteIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { latestAssetVersions } from 'utils';
import { cn } from '@/utils';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import useMovieLibrary from '@/hooks/useMovieLibrary';
import useMovieUniverse, { type MovieUniverseData } from '@/hooks/useMovieUniverse';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import ArcsSection from '@/components/Movie/ArcsSection';
import AssetsSection from '@/components/Movie/AssetsSection';
import CanonSection from '@/components/Movie/CanonSection';
import CharactersSection from '@/components/Movie/CharactersSection';
import { GenerateImageProvider } from '@/components/Movie/GenerateImage';
import ImportDialog, { type MovieImportType } from '@/components/Movie/ImportDialog';
import LocationsSection from '@/components/Movie/LocationsSection';
import SettingsSection from '@/components/Movie/SettingsSection';
import StoriesSection from '@/components/Movie/StoriesSection';
import UniverseDialogs, { type UniverseAction } from '@/components/Movie/UniverseDialogs';
import Loading from '@/loading';

import type { Route } from './+types/movie-universe';

export const meta = ({}: Route.MetaArgs) => [
  { title: 'Movie Maker - PolyChat' },
  { name: 'description', content: 'Edit a Movie Maker universe.' },
];

// Stories first: they are what a universe is for, and the tab must be visible on a phone.
const sections = [
  {
    id: 'stories',
    label: 'Stories',
    icon: BookOpenIcon,
    count: (data: MovieUniverseData) => data.stories.length,
  },
  {
    id: 'characters',
    label: 'Characters',
    icon: UsersIcon,
    count: (data: MovieUniverseData) => data.world.characters.length,
  },
  {
    id: 'locations',
    label: 'Locations',
    icon: MapPinIcon,
    count: (data: MovieUniverseData) => data.world.locations.length,
  },
  {
    id: 'assets',
    label: 'Assets',
    icon: ImagesIcon,
    count: (data: MovieUniverseData) =>
      latestAssetVersions(data.world.assets).filter(({ origin }) => origin !== 'frame').length,
  },
  {
    id: 'canon',
    label: 'Canon',
    icon: ScrollTextIcon,
    count: (data: MovieUniverseData) =>
      data.world.canon.filter(({ status }) => status === 'active').length,
  },
  {
    id: 'arcs',
    label: 'Arcs',
    icon: RouteIcon,
    count: (data: MovieUniverseData) => data.world.arcs.length,
  },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontalIcon, count: undefined },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  icon: LucideIcon;
  count: ((data: MovieUniverseData) => number) | undefined;
}>;

type SectionId = (typeof sections)[number]['id'];

const importTypes: Partial<Record<SectionId, MovieImportType>> = {
  characters: 'character',
  locations: 'location',
  assets: 'asset',
};

const SectionNav = ({
  universeId,
  active,
  data,
}: {
  universeId: string;
  active: SectionId;
  data: MovieUniverseData;
}) => {
  const listRef = useRef<HTMLUListElement>(null);
  const activeRef = useRef<HTMLAnchorElement>(null);
  // Keep the current section visible on narrow screens, where the list scrolls sideways.
  // scrollIntoView would also scroll the app shell, so only the list itself moves. The list's
  // padding is where its edges fade, so the active tab stops clear of it.
  useEffect(() => {
    const list = listRef.current;
    const link = activeRef.current;
    if (!list || !link) return;
    const inset = parseFloat(getComputedStyle(list).paddingLeft) || 0;
    const start = link.offsetLeft - list.offsetLeft - inset;
    const end = link.offsetLeft - list.offsetLeft + link.offsetWidth + inset;
    if (start < list.scrollLeft) list.scrollLeft = start;
    else if (end > list.scrollLeft + list.clientWidth) list.scrollLeft = end - list.clientWidth;
  }, [active]);

  return (
    <nav
      aria-label="Universe sections"
      className="sticky top-0 z-20 -mx-4 border-b border-border/60 bg-background/85 py-2 backdrop-blur-md sm:-mx-6 [@media(prefers-reduced-transparency:reduce)]:bg-background [@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none">
      {/* The edges fade over the list's own padding, so a cut-off tab reads as "scroll for more". */}
      <ul
        ref={listRef}
        className="flex gap-1 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,transparent,black_1rem,black_calc(100%-1rem),transparent)] [scrollbar-width:none] sm:px-6 sm:[mask-image:linear-gradient(to_right,transparent,black_1.5rem,black_calc(100%-1.5rem),transparent)] [&::-webkit-scrollbar]:hidden">
        {sections.map(({ id, label, icon: Icon, count }) => {
          const isActive = id === active;
          return (
            <li key={id} className="shrink-0">
              <Link
                ref={isActive ? activeRef : undefined}
                to={`/movie/${universeId}/${id}`}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex h-9 items-center gap-1.5 rounded-full px-3 text-sm pointer-coarse:h-11 transition-[color,background-color] duration-150 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4',
                  isActive
                    ? 'bg-secondary font-medium text-foreground'
                    : 'text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground'
                )}>
                <Icon aria-hidden="true" />
                {label}
                {count && (
                  <span className="text-xs text-muted-foreground tabular-nums">{count(data)}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

const CenteredMessage = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="flex h-full min-h-0 items-center justify-center p-4">
    <Alert className="max-w-md">
      <AlertCircleIcon className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">{children}</AlertDescription>
    </Alert>
  </div>
);

const MovieUniversePage = () => {
  const { universeId, section } = useParams();
  const navigate = useNavigate();
  const { isReady, error: workspaceError, retry } = useCompareWorkspace();
  const movie = useMovieUniverse(universeId, isReady);
  const library = useMovieLibrary(isReady);
  const { videoModels, imageModels, textModels, isProviderAvailable } = useByokModelAvailability();
  // Assists use the same OpenRouter key as renders, so only its own model ids are offered.
  const movieTextModels = textModels.filter(
    ({ provider, name }) => provider === 'openrouter' && name.includes('/')
  );
  const movieImageModels = imageModels.filter(
    ({ provider, name }) => provider === 'openrouter' && name.includes('/')
  );
  const movieVideoModels = videoModels.filter(({ provider }) => provider === 'openrouter');
  const [action, setAction] = useState<UniverseAction | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  // A universe opens on its stories once it has some, and on its cast while it is new.
  const defaultSection = movie.data?.stories.length ? 'stories' : 'characters';
  const active = sections.find(({ id }) => id === (section ?? defaultSection))?.id;

  if (workspaceError)
    return (
      <CenteredMessage title="Movie Maker is unavailable">
        <p>{workspaceError} Your chats were not changed.</p>
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      </CenteredMessage>
    );

  if (!active || movie.status === 'missing')
    return (
      <CenteredMessage title={active ? 'This universe does not exist' : 'This page does not exist'}>
        <p>It may have been deleted, or the link is wrong.</p>
        <Button asChild variant="outline" size="sm">
          <Link to="/movie">All universes</Link>
        </Button>
      </CenteredMessage>
    );

  if (movie.status === 'error')
    return (
      <CenteredMessage title="This universe could not be loaded">
        <Button type="button" variant="outline" size="sm" onClick={() => void movie.reload()}>
          Try again
        </Button>
      </CenteredMessage>
    );

  const data = movie.data;
  if (!isReady || movie.status === 'loading' || !data) return <Loading />;

  const { universe } = data;
  const importType = importTypes[active];
  const openImport = () => setImportOpen(true);
  const needsCast =
    !universe.isTemplate &&
    data.world.characters.length === 0 &&
    data.stories.some(({ speakerSlots }) => speakerSlots.length > 0);

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-4 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:px-6 sm:pt-6">
        <div className="flex flex-col gap-3">
          <Link
            to="/movie"
            className="-ml-1 flex w-fit items-center gap-1 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ChevronLeftIcon className="size-4" aria-hidden="true" />
            All universes
          </Link>
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl leading-tight font-semibold tracking-tight break-words text-foreground">
                  {universe.name}
                </h1>
                {universe.isTemplate && (
                  <Badge variant="secondary" className="gap-1">
                    <LayoutTemplateIcon className="size-3" aria-hidden="true" />
                    Template
                  </Badge>
                )}
              </div>
              {universe.description && (
                <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                  {universe.description}
                </p>
              )}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Universe actions"
                  className="shrink-0">
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {universe.isTemplate ? (
                  <DropdownMenuItem onSelect={() => setAction({ type: 'from-template', universe })}>
                    New universe from template
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => setAction({ type: 'template', universe })}>
                    Save as template
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setAction({ type: 'duplicate', universe })}>
                  Duplicate
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setAction({ type: 'delete', universe })}>
                  Delete universe
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
        </div>

        {universe.isTemplate && (
          <Alert>
            <LayoutTemplateIcon className="size-4" />
            <AlertTitle>This is a template</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-3">
              <p>
                Its stories are outlines with speaker slots. Start a universe from it, then add your
                characters.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={() => setAction({ type: 'from-template', universe })}>
                New universe from template
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {needsCast && (
          <Alert>
            <UsersIcon className="size-4" />
            <AlertTitle>Add your cast</AlertTitle>
            <AlertDescription>
              This universe came from a template. Create or import characters, then fill each
              story's speaker slots.
            </AlertDescription>
          </Alert>
        )}

        <SectionNav universeId={universe.id} active={active} data={data} />

        <GenerateImageProvider universe={universe} imageModels={movieImageModels} movie={movie}>
          {active === 'characters' && (
            <CharactersSection data={data} movie={movie} onImport={openImport} />
          )}
          {active === 'locations' && (
            <LocationsSection data={data} movie={movie} onImport={openImport} />
          )}
          {active === 'assets' && <AssetsSection data={data} movie={movie} onImport={openImport} />}
          {active === 'canon' && <CanonSection data={data} movie={movie} />}
          {active === 'arcs' && <ArcsSection data={data} movie={movie} />}
          {active === 'stories' && <StoriesSection data={data} movie={movie} />}
          {active === 'settings' && (
            <SettingsSection
              key={universe.id}
              data={data}
              movie={movie}
              videoModels={movieVideoModels}
              imageModels={movieImageModels}
              textModels={movieTextModels}
              hasVideoKey={isProviderAvailable('openrouter')}
            />
          )}
        </GenerateImageProvider>
      </div>

      {importType && (
        <ImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          universeId={universe.id}
          initialType={importType}
          movie={movie}
        />
      )}
      <UniverseDialogs
        action={action}
        onClose={() => setAction(null)}
        library={library}
        onCreated={(createdId, done) => {
          if (done.type === 'template') {
            toast.success('Template saved', {
              action: { label: 'Open', onClick: () => navigate(`/movie/${createdId}`) },
            });
            return;
          }
          navigate(`/movie/${createdId}`);
        }}
        onDeleted={() => navigate('/movie', { replace: true })}
      />
    </div>
  );
};

export default MovieUniversePage;
