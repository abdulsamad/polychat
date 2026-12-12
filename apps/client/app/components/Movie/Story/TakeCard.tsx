import { useEffect, useState } from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  CircleStopIcon,
  FrameIcon,
  ImageIcon,
  LoaderCircleIcon,
  PlayIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';

import {
  consistencyIssueCount,
  summarizeChecks,
  takeSpend,
  type MovieAsset,
  type MovieCharacter,
  type MovieTake,
} from 'utils';
import { cn } from '@/utils';
import useMovieBlobUrl from '@/hooks/useMovieBlobUrl';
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { AssetThumb } from '../AssetMedia';
import { formatUsd } from '../shared';

export const tierLabels: Record<MovieTake['tier'], string> = {
  preview: 'Preview frame',
  draft: 'Draft',
  final: 'Final',
};

export const modelShortName = (model: string) => model.split('/').pop() ?? model;

const useElapsed = (since: number, active: boolean) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Plays a take's stored media. Video loads only once requested, which keeps phones light. */
export const TakeMedia = ({
  take,
  autoLoad = false,
  className,
}: {
  take: MovieTake;
  autoLoad?: boolean;
  className?: string;
}) => {
  const [requested, setRequested] = useState(autoLoad);
  const isImage = take.tier === 'preview';
  const url = useMovieBlobUrl(isImage || requested ? take.mediaBlobKey : undefined);
  const frame = cn('relative w-full overflow-hidden rounded-lg bg-black', className);

  if (!take.mediaBlobKey)
    return (
      <div className={cn(frame, 'flex aspect-video items-center justify-center bg-muted')}>
        {take.thumbnail ? (
          <img src={take.thumbnail} alt="" className="size-full object-contain opacity-60" />
        ) : (
          <ImageIcon className="size-6 text-muted-foreground" aria-hidden="true" />
        )}
      </div>
    );
  if (isImage)
    return (
      <div className={frame}>
        {url ? (
          <img src={url} alt="Preview frame" className="max-h-[60dvh] w-full object-contain" />
        ) : (
          <div className="aspect-video animate-pulse bg-muted motion-reduce:animate-none" />
        )}
      </div>
    );
  if (!requested || !url)
    return (
      <button
        type="button"
        className={cn(
          frame,
          'group flex aspect-video items-center justify-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
        )}
        onClick={() => setRequested(true)}
        aria-label="Play take">
        {take.thumbnail && (
          <img src={take.thumbnail} alt="" className="absolute inset-0 size-full object-contain" />
        )}
        <span className="relative flex size-12 items-center justify-center rounded-full bg-background/85 text-foreground shadow-md backdrop-blur transition-[scale] duration-150 ease-[var(--ease-out)] group-active:scale-95 motion-reduce:group-active:scale-100">
          {requested ? (
            <LoaderCircleIcon
              className="size-5 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <PlayIcon className="size-5 translate-x-px" aria-hidden="true" />
          )}
        </span>
      </button>
    );
  return (
    <video
      className={cn(frame, 'max-h-[60dvh]')}
      src={url}
      poster={take.thumbnail}
      controls
      autoPlay
      playsInline
      preload="metadata"
    />
  );
};

/** What the free, local checks found: a badge per problem, or one "checks passed". */
const CheckBadges = ({ take }: { take: MovieTake }) => {
  if (!take.checks?.technical)
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LoaderCircleIcon
          className="size-3 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        Checking frames and audio
      </p>
    );
  const notes = summarizeChecks(take.checks);
  const audio = take.checks.audio;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Checks">
      {notes.length ? (
        notes.map((note) => (
          <Badge
            key={note}
            variant="outline"
            className="border-amber-500/50 font-medium text-amber-700 dark:text-amber-400">
            {note}
          </Badge>
        ))
      ) : (
        <Badge variant="outline" className="gap-1 font-medium text-muted-foreground">
          <CheckIcon className="size-3" aria-hidden="true" />
          Checks passed
        </Badge>
      )}
      <span className="text-xs text-muted-foreground tabular-nums">
        {take.checks.technical.durationSec}s, {take.checks.technical.width}x
        {take.checks.technical.height}
        {audio && audio.rmsDb > -120 ? `, ${audio.rmsDb} dB` : ''}
      </span>
    </div>
  );
};

/** Ten frames across the take, for spotting a change mid-clip at a glance. */
const ContactSheet = ({ blobKey }: { blobKey: string }) => {
  const [open, setOpen] = useState(false);
  const url = useMovieBlobUrl(open ? blobKey : undefined);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:-my-3 pointer-coarse:py-3">
        <ChevronDownIcon
          className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
        Contact sheet
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        {url ? (
          <img
            src={url}
            alt="Ten frames from across the take"
            className="w-full rounded-lg bg-black"
          />
        ) : (
          <div className="aspect-[5/2] animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

/** What the AI consistency check reported, with each character's notes a tap away. */
const ConsistencyResult = ({
  result,
  characters,
}: {
  result: NonNullable<NonNullable<MovieTake['checks']>['consistency']>;
  characters: readonly MovieCharacter[];
}) => {
  const issues = consistencyIssueCount(result);
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-md text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Badge
          variant="outline"
          className={cn(
            'gap-1 font-medium',
            issues
              ? 'border-amber-500/50 text-amber-700 dark:text-amber-400'
              : 'text-muted-foreground'
          )}>
          <SparklesIcon className="size-3" aria-hidden="true" />
          {issues
            ? `${issues} consistency ${issues === 1 ? 'issue' : 'issues'}`
            : 'Characters match'}
        </Badge>
        <ChevronDownIcon
          className="size-3.5 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 flex flex-col gap-2">
        <ul className="flex flex-col gap-1.5 text-sm">
          {result.characters.map((entry) => {
            const name =
              characters.find(({ id }) => id === entry.characterId)?.name ?? 'A removed character';
            const verdict = !entry.present
              ? 'Not seen'
              : entry.matchesReference
                ? 'Matches'
                : 'Differs';
            return (
              <li key={entry.characterId} className="rounded-lg bg-muted/60 px-3 py-2">
                <span className="font-medium">{name}</span>
                <span
                  className={cn(
                    'ml-2 text-xs',
                    verdict === 'Matches'
                      ? 'text-muted-foreground'
                      : 'text-amber-700 dark:text-amber-400'
                  )}>
                  {verdict}
                </span>
                {entry.notes && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">{entry.notes}</span>
                )}
              </li>
            );
          })}
        </ul>
        {result.otherIssues.length > 0 && (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
            {result.otherIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Checked by {modelShortName(result.model)}
          {result.cost !== undefined && ` for ${formatUsd(result.cost)}`}. AI checks can be wrong,
          so compare with the contact sheet.
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
};

export interface TakeCardActions {
  onApprove: (take: MovieTake) => void;
  onRegenerate: (take: MovieTake) => void;
  onDelete: (take: MovieTake) => void;
  onCancel: (take: MovieTake) => void;
  onCheckAgain: (take: MovieTake) => void;
  /** Starts the AI consistency check, which always shows its cost first. */
  onCheckConsistency?: (take: MovieTake) => void;
  /** Takes whose consistency check is running. */
  consistencyChecking?: ReadonlySet<string>;
  /** Makes a preview the image draft and final renders start on. */
  onUseAsStartFrame?: (take: MovieTake) => void;
}

const TakeCard = ({
  take,
  isApproved,
  isStartFrame = false,
  runState,
  assets,
  isCompareSelected,
  onCompareChange,
  actions,
  characters = [],
}: {
  take: MovieTake;
  isApproved: boolean;
  /** A preview whose image the scene's videos start on. */
  isStartFrame?: boolean;
  runState?: 'queued' | 'running';
  assets: ReadonlyMap<string, MovieAsset>;
  /** Names the characters in consistency results. */
  characters?: readonly MovieCharacter[];
  isCompareSelected: boolean;
  onCompareChange?: (selected: boolean) => void;
  actions: TakeCardActions;
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isActive = take.status === 'submitting' || (take.status === 'generating' && !take.error);
  const elapsed = useElapsed(take.createdAt, isActive);
  const spend = takeSpend(take);
  const isVideo = take.tier !== 'preview';
  const canCheckAgain =
    isVideo &&
    Boolean(take.jobId) &&
    !runState &&
    (take.status === 'cancelled' || (take.status === 'generating' && Boolean(take.error)));

  return (
    <article
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-sm transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
        isApproved || isStartFrame ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border'
      )}
      aria-label={`${tierLabels[take.tier]} take`}>
      <header className="flex flex-wrap items-center gap-1.5">
        <Badge variant={take.tier === 'final' ? 'default' : 'secondary'}>
          {tierLabels[take.tier]}
        </Badge>
        {isApproved && (
          <Badge
            variant="outline"
            className="gap-1 border-primary/50 text-primary duration-200 ease-[var(--ease-out)] animate-in fade-in-0 zoom-in-90 motion-reduce:animate-none">
            <CheckIcon className="size-3" aria-hidden="true" />
            Approved
          </Badge>
        )}
        {isStartFrame && (
          <Badge
            variant="outline"
            className="gap-1 border-primary/50 text-primary duration-200 ease-[var(--ease-out)] animate-in fade-in-0 zoom-in-90 motion-reduce:animate-none">
            <FrameIcon className="size-3" aria-hidden="true" />
            Start frame
          </Badge>
        )}
        <span className="truncate text-xs text-muted-foreground">{modelShortName(take.model)}</span>
        <span className="ml-auto text-xs font-medium text-foreground tabular-nums">
          {take.actualCost !== undefined
            ? formatUsd(take.actualCost)
            : spend
              ? `est. ${formatUsd(spend)}`
              : take.estimatedCost !== undefined
                ? `est. ${formatUsd(take.estimatedCost)}`
                : ''}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="-my-1 -mr-1 size-8 text-muted-foreground pointer-coarse:size-10"
          aria-label="Delete take"
          onClick={() => setConfirmDelete(true)}>
          <Trash2Icon />
        </Button>
      </header>

      {take.status === 'ready' ? (
        <>
          <TakeMedia take={take} />
          {isVideo && <CheckBadges take={take} />}
          {isVideo && take.checks?.consistency && (
            <ConsistencyResult result={take.checks.consistency} characters={characters} />
          )}
        </>
      ) : (
        <div
          className="flex aspect-video flex-col items-center justify-center gap-2 rounded-lg bg-muted px-4 text-center"
          aria-live="polite">
          {isActive ? (
            <>
              <LoaderCircleIcon
                className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-hidden="true"
              />
              <p className="text-sm font-medium">
                {runState === 'queued'
                  ? 'Waiting for a free slot'
                  : take.status === 'submitting'
                    ? 'Sending to OpenRouter'
                    : isVideo
                      ? 'Rendering'
                      : 'Generating'}
                <span className="ml-1.5 text-muted-foreground tabular-nums">{elapsed}</span>
              </p>
              {isVideo && (
                <p className="text-xs text-muted-foreground">
                  Video renders take a few minutes. You can leave this page.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-sm font-medium">
                {take.status === 'cancelled'
                  ? 'Stopped'
                  : take.status === 'failed'
                    ? 'Failed'
                    : 'Needs a check'}
              </p>
              {take.error && (
                <p className="max-w-sm text-xs break-words text-muted-foreground">{take.error}</p>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {isActive && (
          <Button
            type="button"
            size="sm"
            className="pointer-coarse:h-10"
            variant="outline"
            onClick={() => actions.onCancel(take)}>
            <CircleStopIcon />
            Stop
          </Button>
        )}
        {canCheckAgain && (
          <Button
            type="button"
            size="sm"
            className="pointer-coarse:h-10"
            variant="outline"
            onClick={() => actions.onCheckAgain(take)}>
            <RefreshCwIcon />
            Check again
          </Button>
        )}
        {take.status === 'ready' && isVideo && !isApproved && (
          <Button
            type="button"
            size="sm"
            className="pointer-coarse:h-10"
            onClick={() => actions.onApprove(take)}>
            <CheckIcon />
            Approve
          </Button>
        )}
        {take.status === 'ready' &&
          !isVideo &&
          !isStartFrame &&
          take.mediaBlobKey &&
          actions.onUseAsStartFrame && (
            <Button
              type="button"
              size="sm"
              className="pointer-coarse:h-10"
              onClick={() => actions.onUseAsStartFrame?.(take)}>
              <FrameIcon />
              Use as start frame
            </Button>
          )}
        {!isActive && (
          <Button
            type="button"
            size="sm"
            className="pointer-coarse:h-10"
            variant="outline"
            onClick={() => actions.onRegenerate(take)}>
            <RefreshCwIcon />
            {take.status === 'ready' ? 'Retake' : 'Try again'}
          </Button>
        )}
        {take.status === 'ready' &&
          isVideo &&
          take.contactSheetBlobKey &&
          actions.onCheckConsistency &&
          (actions.consistencyChecking?.has(take.id) ? (
            <Button
              type="button"
              size="sm"
              className="pointer-coarse:h-10"
              variant="outline"
              disabled>
              <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
              Checking...
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="pointer-coarse:h-10"
              variant="outline"
              onClick={() => actions.onCheckConsistency?.(take)}>
              <SparklesIcon />
              {take.checks?.consistency ? 'Check again with AI' : 'Check consistency'}
            </Button>
          ))}
        {take.status === 'ready' && isVideo && onCompareChange && (
          <label className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground pointer-coarse:h-10">
            <Checkbox
              checked={isCompareSelected}
              onCheckedChange={(value) => onCompareChange(value === true)}
            />
            Compare
          </label>
        )}
      </div>

      {take.contactSheetBlobKey && <ContactSheet blobKey={take.contactSheetBlobKey} />}

      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:-my-3 pointer-coarse:py-3">
          <ChevronDownIcon
            className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
          What was sent
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2 flex flex-col gap-2">
          <p className="text-xs text-muted-foreground tabular-nums">
            {[
              isVideo && `${take.settings.durationSec}s`,
              take.settings.aspectRatio,
              isVideo && take.settings.resolution,
              isVideo && (take.settings.generateAudio ? 'audio on' : 'audio off'),
              take.settings.seed !== undefined && `seed ${take.settings.seed}`,
            ]
              .filter(Boolean)
              .join(' - ')}
          </p>
          {take.references.length > 0 && (
            <ol className="flex flex-wrap gap-1.5">
              {take.references.map((reference, index) => (
                <li key={`${reference.assetId}-${index}`} className="relative w-12">
                  <AssetThumb asset={assets.get(reference.assetId)} className="w-12" />
                  <span className="absolute top-0.5 left-0.5 rounded bg-background/85 px-1 text-[10px] font-medium tabular-nums">
                    {index + 1}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <pre className="max-h-48 overflow-auto rounded-lg bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
            {take.assembledPrompt}
          </pre>
          {take.aiDecisions.map((decision) => (
            <p key={decision.id} className="text-xs text-muted-foreground">
              {decision.value}
            </p>
          ))}
        </CollapsibleContent>
      </Collapsible>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this take?</AlertDialogTitle>
            <AlertDialogDescription>
              {isActive
                ? 'The render stops being checked and its media is removed. OpenRouter may still bill it.'
                : 'Its media is removed from this device. What it cost stays in the story spend.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => actions.onDelete(take)}>
              Delete take
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
};

export default TakeCard;
