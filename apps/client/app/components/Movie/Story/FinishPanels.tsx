import { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  CircleAlertIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PlusIcon,
  ShareIcon,
  XIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  assistBlockedReason,
  buildCanonSuggestRequest,
  canRunAutomatically,
  mergeAiSettings,
  parseCanonSuggest,
  resolveAiBehaviour,
  type MovieAiCall,
  type MovieAsset,
  type MovieCanonSuggestions,
  type MovieExportPlan,
  type MovieScene,
  type MovieStory,
  type MovieTextPrice,
  type MovieUniverse,
} from 'utils';
import useMovieAssist from '@/hooks/useMovieAssist';
import useScreenWakeLock from '@/hooks/useScreenWakeLock';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { exportStory, type MovieExportResult } from '@/utils/movie-export';
import { getMovieBlob } from '@/utils/storage';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useBackDismissRef } from '@/hooks/useBackDismiss';
import { EditorSheet, reportMovieError, ResponsiveSheet } from '../shared';
import { AssistPanel } from './AssistPanel';
import { tierLabels } from './TakeCard';

export const formatDuration = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

const fileName = (title: string) =>
  `${
    title
      .trim()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase() || 'movie'
  }.mp4`;

/** The movie as a file for the share sheet, when this browser can share video files. */
const useShareableMovie = (blob: Blob | undefined, title: string) =>
  useMemo(() => {
    if (!blob || typeof navigator === 'undefined' || !navigator.canShare) return undefined;
    const file = new File([blob], fileName(title), { type: blob.type || 'video/mp4' });
    return navigator.canShare({ files: [file] }) ? file : undefined;
  }, [blob, title]);

/** Opens the system share sheet, where a phone offers Save Video and the messaging apps. */
const shareMovie = async (file: File, title: string) => {
  try {
    await navigator.share({ files: [file], title });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    console.error('Failed to share the movie', error);
    toast.error('The movie could not be shared');
  }
};

/** Share where the system can, and always a download. */
const SaveMovieButtons = ({
  url,
  file,
  title,
  onBlack = false,
}: {
  url: string;
  file: File | undefined;
  title: string;
  /** On the black viewer an outline button takes the page's light background in light mode. */
  onBlack?: boolean;
}) => (
  <>
    <Button
      asChild
      variant={file ? (onBlack ? 'secondary' : 'outline') : 'default'}
      className="h-11 sm:h-9">
      <a href={url} download={fileName(title)}>
        <DownloadIcon />
        Download MP4
      </a>
    </Button>
    {file && (
      <Button type="button" className="h-11 sm:h-9" onClick={() => void shareMovie(file, title)}>
        <ShareIcon />
        Share
      </Button>
    )}
  </>
);

/**
 * Stitches the approved takes and inserts into one MP4 on this device. Nothing is uploaded and
 * no model is called.
 */
export const ExportSheet = ({
  open,
  onOpenChange,
  plan,
  story,
  universe,
  onExported,
  onWrapUp,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: MovieExportPlan;
  story: MovieStory;
  universe: MovieUniverse;
  /** Saves the export as an asset. */
  onExported: (result: MovieExportResult) => Promise<void>;
  onWrapUp: () => void;
}) => {
  const [evenLoudness, setEvenLoudness] = useState(true);
  const [endCard, setEndCard] = useState(false);
  const [endTitle, setEndTitle] = useState(story.title);
  const [state, setState] = useState<
    | { phase: 'idle' }
    | { phase: 'running'; progress: number }
    | { phase: 'done'; url: string; result: MovieExportResult }
    | { phase: 'error'; message: string }
  >({ phase: 'idle' });
  const controllerRef = useRef<AbortController | null>(null);
  const url = state.phase === 'done' ? state.url : undefined;
  const shareFile = useShareableMovie(
    state.phase === 'done' ? state.result.blob : undefined,
    story.title
  );
  // A phone that locks mid-export suspends the page, and the export with it.
  useScreenWakeLock(state.phase === 'running');

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  const run = async () => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ phase: 'running', progress: 0 });
    try {
      const result = await exportStory(plan, {
        aspectRatio: universe.defaults.aspectRatio,
        resolution: universe.defaults.resolution,
        evenLoudness,
        ...(endCard && endTitle.trim()
          ? { endCard: { title: endTitle.trim(), durationSec: 2.5 } }
          : {}),
        signal: controller.signal,
        onProgress: (progress) => setState({ phase: 'running', progress }),
      });
      await onExported(result);
      setState({ phase: 'done', url: URL.createObjectURL(result.blob), result });
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ phase: 'idle' });
        return;
      }
      console.error('Export failed', error);
      setState({
        phase: 'error',
        message: error instanceof Error && error.message ? error.message : 'The export failed.',
      });
    } finally {
      controllerRef.current = null;
    }
  };

  const running = state.phase === 'running';
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={(next) => !running && onOpenChange(next)}
      title={state.phase === 'done' ? 'Your movie is ready' : 'Export movie'}
      description={
        state.phase === 'done'
          ? `${formatDuration(state.result.durationSec)}, saved to this universe's assets.`
          : 'Joins the approved takes and inserts in story order into one MP4, on this device.'
      }
      footer={
        state.phase === 'done' ? (
          <SaveMovieButtons url={state.url} file={shareFile} title={story.title} />
        ) : running ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-9"
            onClick={() => controllerRef.current?.abort()}>
            Stop export
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              className="h-11 sm:h-9"
              onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="h-11 sm:h-9"
              disabled={plan.missing.length > 0 || !plan.segments.length}
              onClick={() => void run()}>
              {state.phase === 'error' ? 'Try again' : 'Export MP4'}
            </Button>
          </>
        )
      }>
      {state.phase === 'done' && (
        <section className="flex flex-col gap-3">
          <video
            src={state.url}
            controls
            playsInline
            className="max-h-[50dvh] w-full rounded-lg bg-black"
          />
          <p className="text-xs text-muted-foreground tabular-nums">
            {state.result.width}x{state.result.height}
            {state.result.copied ? ', joined without re-encoding' : ', re-encoded'}
            {state.result.hasAudio ? '' : ', no audio (this browser cannot encode audio)'}.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg bg-muted/60 px-3 py-2.5 text-sm">
            <span className="text-muted-foreground">Next, record what this story made true.</span>
            <Button type="button" size="sm" variant="outline" onClick={onWrapUp}>
              Wrap up story
            </Button>
          </div>
        </section>
      )}

      {state.phase !== 'done' && (
        <p className="text-sm text-muted-foreground tabular-nums">
          {plan.segments.length} {plan.segments.length === 1 ? 'scene' : 'scenes'} -{' '}
          {formatDuration(plan.durationSec + (endCard ? 2.5 : 0))}
        </p>
      )}

      {state.phase !== 'done' && plan.missing.length > 0 && (
        <section className="flex flex-col gap-2 rounded-lg bg-muted/60 p-3" aria-label="Not ready">
          <p className="text-sm font-medium">Finish these scenes first</p>
          <ul className="flex flex-col gap-1.5">
            {plan.missing.map(({ number, title, reason }) => (
              <li key={number} className="flex gap-2 text-sm">
                <CircleAlertIcon
                  className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <span>
                  <span className="font-medium tabular-nums">{number}.</span> {title}: {reason}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.phase !== 'done' && plan.segments.length > 0 && (
        <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {plan.segments.map((segment) => (
            <li key={segment.scene.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-6 shrink-0 text-muted-foreground tabular-nums">
                {segment.number}.
              </span>
              <span className="min-w-0 flex-1 truncate">
                {segment.scene.title || 'Untitled scene'}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {segment.kind === 'take' ? tierLabels[segment.take.tier] : 'Insert'} -{' '}
                {segment.durationSec.toFixed(1)}s
              </span>
            </li>
          ))}
        </ol>
      )}

      {state.phase !== 'done' && (
        <fieldset className="flex flex-col gap-3" disabled={running}>
          <legend className="sr-only">Export options</legend>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox
              className="mt-0.5"
              checked={evenLoudness}
              onCheckedChange={(value) => setEvenLoudness(value === true)}
            />
            <span>
              <span className="font-medium">Even out loudness</span>
              <span className="block text-muted-foreground">
                Adjusts each scene's volume using the level measured on its take.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox
              className="mt-0.5"
              checked={endCard}
              onCheckedChange={(value) => setEndCard(value === true)}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span>
                <span className="font-medium">Add an end card</span>
                <span className="block text-muted-foreground">
                  A short title card after the last scene.
                </span>
              </span>
              {endCard && (
                <Input
                  aria-label="End card text"
                  value={endTitle}
                  onChange={(event) => setEndTitle(event.target.value)}
                />
              )}
            </span>
          </label>
        </fieldset>
      )}

      {running && (
        <section className="flex flex-col gap-2" aria-live="polite">
          <span className="flex items-center gap-2 text-sm font-medium">
            <LoaderCircleIcon
              className="size-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            Exporting {Math.round(state.progress * 100)}%
          </span>
          <span
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(state.progress * 100)}>
            <span
              className="block h-full origin-left rounded-full bg-primary"
              style={{ transform: `scaleX(${state.progress})` }}
            />
          </span>
          <p className="text-xs text-muted-foreground">Keep this page open until it finishes.</p>
        </section>
      )}

      {state.phase === 'error' && (
        <p className="flex gap-2 text-sm text-destructive">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {state.message}
        </p>
      )}
    </ResponsiveSheet>
  );
};

/** The story's last export, full screen, with the same save and share as after exporting. */
export const ExportViewer = ({
  asset,
  title,
  onOpenChange,
}: {
  /** The export to show; the viewer is open while it is set. */
  asset: MovieAsset | undefined;
  title: string;
  onOpenChange: (open: boolean) => void;
}) => {
  const [media, setMedia] = useState<{ blob: Blob; url: string }>();
  const blobKey = asset?.blobKey;
  const shareFile = useShareableMovie(media?.blob, title);
  const contentRef = useBackDismissRef<HTMLDivElement>();

  useEffect(() => {
    setMedia(undefined);
    if (!blobKey) return;
    let active = true;
    let url: string | undefined;
    getMovieBlob(blobKey)
      .then((blob) => {
        if (!active || !blob) return;
        url = URL.createObjectURL(blob);
        setMedia({ blob, url });
      })
      .catch((error) => console.error('Failed to load the export', error));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [blobKey]);

  return (
    <DialogPrimitive.Root open={Boolean(asset)} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          ref={contentRef}
          className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 motion-reduce:animate-none"
          onOpenAutoFocus={(event) => event.preventDefault()}>
          <header className="flex items-center gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-sm font-semibold">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-xs text-white/60 tabular-nums">
                Latest cut
                {asset?.durationSec ? `, ${formatDuration(asset.durationSec)}` : ''}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-10 text-white hover:bg-white/10 hover:text-white"
                aria-label="Close">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div className="flex min-h-0 flex-1 items-center justify-center px-2">
            {media ? (
              <video
                src={media.url}
                className="size-full rounded-lg object-contain"
                controls
                autoPlay
                playsInline
              />
            ) : (
              <span
                className="size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
                aria-label="Loading"
              />
            )}
          </div>
          {media && (
            <footer className="flex justify-center gap-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
              <SaveMovieButtons url={media.url} file={shareFile} title={title} onBlack />
            </footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

/**
 * After a story is exported: record what is now true and tick off the arc beats it moved. Nothing
 * changes until Save.
 */
export const WrapUpSheet = ({
  open,
  onClose,
  story,
  data,
  movie,
  scenes,
  spent,
  apiKey,
  getPrice,
}: {
  open: boolean;
  onClose: () => void;
  story: MovieStory;
  data: MovieUniverseData;
  movie: MovieUniverseState;
  /** The story's scenes in order, which the AI reads for suggestions. */
  scenes: readonly MovieScene[];
  spent: number;
  apiKey: string;
  getPrice: (model: string) => MovieTextPrice | undefined;
}) => {
  const { world, universe } = data;
  const arcs = world.arcs.filter(({ id }) => story.arcIds.includes(id));
  const active = world.canon.filter(({ status }) => status === 'active');
  const [newFacts, setNewFacts] = useState<string[]>(['']);
  const [retired, setRetired] = useState<string[]>([]);
  const [done, setDone] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      arcs.map((arc) => [arc.id, arc.beats.filter((beat) => beat.done).map(({ id }) => id)])
    )
  );
  const [resolved, setResolved] = useState<string[]>(
    arcs.filter(({ status }) => status === 'resolved').map(({ id }) => id)
  );
  const facts = newFacts.map((text) => text.trim()).filter(Boolean);

  const ctx = { universe, world, story, scenes };
  const model = mergeAiSettings(universe.ai, story.aiOverride).textModel;
  const blocked = assistBlockedReason('canonSuggest', ctx, { model, hasApiKey: Boolean(apiKey) });
  const assist = useMovieAssist<MovieCanonSuggestions>({
    universe,
    story,
    apiKey,
    getPrice,
    spent,
    recordCall: (call: MovieAiCall) =>
      movie.updateStory(story.id, (current) => ({
        ...current,
        aiCalls: [...(current.aiCalls ?? []), call],
      })),
    spec: {
      feature: 'canonSuggest',
      ctx,
      model,
      questions: () => [],
      build: ({ temperature }) => buildCanonSuggestRequest(ctx, temperature),
      parse: (output) => parseCanonSuggest(output, ctx),
    },
  });

  // Set to run on its own, the suggestions start as the sheet opens.
  useEffect(() => {
    if (!blocked && canRunAutomatically(resolveAiBehaviour(universe, story), 'canonSuggest'))
      assist.start({ automatic: true });
    // Once per opening: the sheet is mounted fresh each time.
  }, []);

  const toggleFact = (fact: string, on: boolean) => {
    const kept = newFacts.filter((text) => text.trim() && text !== fact);
    setNewFacts(on ? [...kept, fact] : kept.length ? kept : ['']);
  };
  const dirty =
    facts.length > 0 ||
    retired.length > 0 ||
    arcs.some(
      (arc) =>
        (arc.status === 'resolved') !== resolved.includes(arc.id) ||
        arc.beats.some((beat) => beat.done !== done[arc.id]?.includes(beat.id))
    );

  return (
    <EditorSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Wrap up story"
      description="Record what this story made true, so later stories stay consistent. Nothing changes until you save."
      dirty={dirty}
      onSave={async () => {
        const now = Date.now();
        try {
          await movie.updateWorld((current) => ({
            ...current,
            canon: [
              ...current.canon.map((fact) =>
                retired.includes(fact.id) ? { ...fact, status: 'retired' as const } : fact
              ),
              ...facts.map((text) => ({
                id: crypto.randomUUID(),
                universeId: data.universe.id,
                text,
                sourceStoryId: story.id,
                status: 'active' as const,
                createdAt: now,
              })),
            ],
            arcs: current.arcs.map((arc) =>
              story.arcIds.includes(arc.id)
                ? {
                    ...arc,
                    beats: arc.beats.map((beat) => ({
                      ...beat,
                      done: Boolean(done[arc.id]?.includes(beat.id)),
                    })),
                    status: resolved.includes(arc.id) ? 'resolved' : 'open',
                  }
                : arc
            ),
          }));
        } catch (error) {
          reportMovieError(error, 'Could not save the wrap-up');
          return false;
        }
      }}>
      <AssistPanel
        assist={assist}
        title="Suggest updates"
        description="Reads the finished scenes and suggests new facts, facts it made untrue and arc beats it completed."
        actionLabel="Suggest updates"
        runningLabel="Reading the story..."
        model={model}
        blockedReason={blocked}
        budget={story.budget}>
        {(result, close) => {
          const retire = active.filter(({ id }) => result.retireFactIds.includes(id));
          const empty =
            !result.newFacts.length &&
            !retire.length &&
            !result.beats.length &&
            !result.resolveArcIds.length;
          const row = 'flex items-start gap-3 rounded-lg bg-muted/60 px-3 py-2 text-sm';
          return (
            <div className="flex flex-col gap-3">
              {empty ? (
                <p className="text-sm text-muted-foreground">
                  Nothing to suggest: this story did not change the canon or its arcs.
                </p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Ticked suggestions fill in the form below. Nothing changes until you save.
                  </p>
                  <ul className="flex flex-col gap-1.5" aria-label="Suggestions">
                    {result.newFacts.map((fact) => (
                      <li key={`fact-${fact}`}>
                        <label className={row}>
                          <Checkbox
                            className="mt-0.5"
                            checked={newFacts.includes(fact)}
                            onCheckedChange={(value) => toggleFact(fact, value === true)}
                          />
                          <span>
                            <span className="text-muted-foreground">New fact: </span>
                            {fact}
                          </span>
                        </label>
                      </li>
                    ))}
                    {retire.map((fact) => (
                      <li key={`retire-${fact.id}`}>
                        <label className={row}>
                          <Checkbox
                            className="mt-0.5"
                            checked={retired.includes(fact.id)}
                            onCheckedChange={(value) =>
                              setRetired(
                                value === true
                                  ? [...retired, fact.id]
                                  : retired.filter((id) => id !== fact.id)
                              )
                            }
                          />
                          <span>
                            <span className="text-muted-foreground">No longer true: </span>
                            {fact.text}
                          </span>
                        </label>
                      </li>
                    ))}
                    {result.beats.map(({ arcId, beatId }) => {
                      const arc = arcs.find(({ id }) => id === arcId);
                      const beat = arc?.beats.find(({ id }) => id === beatId);
                      if (!arc || !beat) return null;
                      return (
                        <li key={`beat-${beatId}`}>
                          <label className={row}>
                            <Checkbox
                              className="mt-0.5"
                              checked={Boolean(done[arcId]?.includes(beatId))}
                              onCheckedChange={(value) =>
                                setDone({
                                  ...done,
                                  [arcId]:
                                    value === true
                                      ? [...(done[arcId] ?? []), beatId]
                                      : (done[arcId] ?? []).filter((id) => id !== beatId),
                                })
                              }
                            />
                            <span>
                              <span className="text-muted-foreground">{arc.title}, done: </span>
                              {beat.text}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                    {result.resolveArcIds.map((arcId) => {
                      const arc = arcs.find(({ id }) => id === arcId);
                      if (!arc) return null;
                      return (
                        <li key={`arc-${arcId}`}>
                          <label className={row}>
                            <Checkbox
                              className="mt-0.5"
                              checked={resolved.includes(arcId)}
                              onCheckedChange={(value) =>
                                setResolved(
                                  value === true
                                    ? [...resolved, arcId]
                                    : resolved.filter((id) => id !== arcId)
                                )
                              }
                            />
                            <span>
                              <span className="text-muted-foreground">Resolved: </span>
                              {arc.title}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <Button
                type="button"
                variant="ghost"
                className="h-11 self-end sm:h-9"
                onClick={close}>
                Hide suggestions
              </Button>
            </div>
          );
        }}
      </AssistPanel>

      <section className="flex flex-col gap-2" aria-labelledby="wrap-new">
        <h3 id="wrap-new" className="text-sm font-semibold tracking-tight">
          New canon from this story
        </h3>
        <ul className="flex flex-col gap-2">
          {newFacts.map((text, index) => (
            <li key={index} className="flex gap-2">
              <Input
                aria-label={`New fact ${index + 1}`}
                value={text}
                placeholder="Juno now knows Riya is Tidewire."
                onChange={(event) =>
                  setNewFacts(
                    newFacts.map((entry, position) =>
                      position === index ? event.target.value : entry
                    )
                  )
                }
              />
              {newFacts.length > 1 && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove fact ${index + 1}`}
                  onClick={() => setNewFacts(newFacts.filter((_, position) => position !== index))}>
                  <XIcon />
                </Button>
              )}
            </li>
          ))}
        </ul>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => setNewFacts([...newFacts, ''])}>
          <PlusIcon />
          Another fact
        </Button>
      </section>

      {arcs.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="wrap-arcs">
          <h3 id="wrap-arcs" className="text-sm font-semibold tracking-tight">
            Arcs this story moved
          </h3>
          {arcs.map((arc) => (
            <fieldset
              key={arc.id}
              className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <legend className="px-1 text-sm font-medium">{arc.title}</legend>
              {arc.beats.length ? (
                arc.beats.map((beat) => (
                  <label key={beat.id} className="flex items-center gap-3 text-sm">
                    <Checkbox
                      checked={Boolean(done[arc.id]?.includes(beat.id))}
                      onCheckedChange={(value) =>
                        setDone({
                          ...done,
                          [arc.id]:
                            value === true
                              ? [...(done[arc.id] ?? []), beat.id]
                              : (done[arc.id] ?? []).filter((id) => id !== beat.id),
                        })
                      }
                    />
                    {beat.text}
                  </label>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No beats. Add them in the universe's Arcs.
                </p>
              )}
              <label className="mt-1 flex items-center gap-3 border-t border-border pt-2 text-sm">
                <Checkbox
                  checked={resolved.includes(arc.id)}
                  onCheckedChange={(value) =>
                    setResolved(
                      value === true
                        ? [...resolved, arc.id]
                        : resolved.filter((id) => id !== arc.id)
                    )
                  }
                />
                This arc is resolved
              </label>
            </fieldset>
          ))}
        </section>
      )}

      {active.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="wrap-canon">
          <h3 id="wrap-canon" className="text-sm font-semibold tracking-tight">
            Active canon
          </h3>
          <p className="text-xs text-muted-foreground">Retire facts this story made untrue.</p>
          <ul className="flex flex-col gap-1.5">
            {active.map((fact) => (
              <li key={fact.id}>
                <label className="flex items-start gap-3 rounded-lg bg-muted/60 px-3 py-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={retired.includes(fact.id)}
                    onCheckedChange={(value) =>
                      setRetired(
                        value === true
                          ? [...retired, fact.id]
                          : retired.filter((id) => id !== fact.id)
                      )
                    }
                    aria-label={`Retire: ${fact.text}`}
                  />
                  <span
                    className={
                      retired.includes(fact.id) ? 'text-muted-foreground line-through' : ''
                    }>
                    {fact.text}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </EditorSheet>
  );
};
