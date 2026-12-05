import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatDistanceToNow } from 'date-fns';
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BookCheckIcon,
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  DownloadIcon,
  FilmIcon,
  GripVerticalIcon,
  LayoutListIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ScrollTextIcon,
  Trash2Icon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  assistBlockedReason,
  buildConsistencyRequest,
  canRunAutomatically,
  consistencySubjects,
  creativityTemperature,
  estimateAssistCost,
  mergeAiSettings,
  parseConsistency,
  planStoryExport,
  readinessGate,
  resolveAiBehaviour,
  resolveRenderSettings,
  resolveTakeSeed,
  shouldAutoConfirm,
  summarizeStorySpend,
  planSceneRender,
  type MovieAiCall,
  type MovieAssistRequest,
  type MovieConsistencySubject,
  type MovieScene,
  type MovieTake,
  type MovieTakeTier,
} from 'utils';
import { cn } from '@/utils';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import type { MovieAssistEstimate } from '@/hooks/useMovieAssist';
import useDragScroll from '@/hooks/useDragScroll';
import useModelPricing from '@/hooks/useModelPricing';
import useMovieTakes from '@/hooks/useMovieTakes';
import useMovieUniverse from '@/hooks/useMovieUniverse';
import { useImageEndpoints, useOpenRouterKey } from '@/hooks/useOpenRouterKey';
import {
  cancelMovieRender,
  checkMovieTakeAgain,
  getRenderState,
  startMovieRender,
  subscribeMovieRuns,
} from '@/utils/movie-runner';
import { runMovieAssist } from '@/utils/movie-assist';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GenerateImageProvider, useGenerateImage } from '@/components/Movie/GenerateImage';
import { EmptyState, formatEstimate, formatUsd, reportMovieError } from '@/components/Movie/shared';
import { storyKindLabels, StorySheet } from '@/components/Movie/StoriesSection';
import { AssistConfirmSheet } from '@/components/Movie/Story/AssistPanel';
import {
  ExportSheet,
  ExportViewer,
  formatDuration,
  WrapUpSheet,
} from '@/components/Movie/Story/FinishPanels';
import RenderConfirm, { type PendingRender } from '@/components/Movie/Story/RenderConfirm';
import { ScriptSheet } from '@/components/Movie/Story/ScriptSheet';
import SceneEditor, { type SceneEditorTab } from '@/components/Movie/Story/SceneEditor';
import { StoryPlayer, TakeComparison } from '@/components/Movie/Story/StoryPlayer';
import {
  BatchRenderSheet,
  FillSlotsSheet,
  SpendSheet,
  StorySetupSheet,
  type BatchRow,
} from '@/components/Movie/Story/StoryPanels';
import type { MovieExportResult } from '@/utils/movie-export';
import Loading from '@/loading';

import type { Route } from './+types/movie-story';

export const meta = ({}: Route.MetaArgs) => [
  { title: 'Movie Maker - PolyChat' },
  { name: 'description', content: 'Write, render and review the scenes of a story.' },
];

type BatchTier = Extract<MovieTakeTier, 'draft' | 'final'>;

type Panel =
  | 'details'
  | 'setup'
  | 'slots'
  | 'script'
  | 'spend'
  | 'batch'
  | 'player'
  | 'export'
  | 'cut'
  | 'wrapup'
  | null;

/** A consistency check waiting for its cost to be confirmed. */
interface PendingCheck {
  take: MovieTake;
  subjects: MovieConsistencySubject[];
  request: MovieAssistRequest;
  estimate: MovieAssistEstimate;
  model: string;
}

const CenteredMessage = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="flex h-full min-h-0 items-center justify-center p-4">
    <Alert className="max-w-md">
      <AlertCircleIcon className="size-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">{children}</AlertDescription>
    </Alert>
  </div>
);

/** Opens the AI image dialog for the scene editor, when a provider is mounted. */
const useSceneGenerate = (universeStyle: { styleBlock: string }) => {
  const generate = useGenerateImage();
  return useCallback(
    (onCreated: (assetId: string) => void) =>
      generate?.({
        name: 'Generated prop',
        prompt: ['Product shot on a plain background.', universeStyle.styleBlock]
          .filter(Boolean)
          .join(' '),
        aspectRatio: '1:1',
        onCreated,
      }),
    [generate, universeStyle.styleBlock]
  );
};

const MovieStoryPage = () => {
  const { universeId, storyId } = useParams();
  const navigate = useNavigate();
  const { isReady, error: workspaceError, retry } = useCompareWorkspace();
  const movie = useMovieUniverse(universeId, isReady);
  const takesState = useMovieTakes(storyId, universeId, isReady);
  const { videoModels, imageModels } = useByokModelAvailability();
  const { apiKey, accountId } = useOpenRouterKey();
  const imageEndpoints = useImageEndpoints(movie.data?.universe.defaults.imageModel, apiKey);
  const [panel, setPanel] = useState<Panel>(null);
  const [editing, setEditing] = useState<{
    sceneId: string;
    tab: SceneEditorTab;
    session: number;
  } | null>(null);
  const [isEditorOpen, setEditorOpen] = useState(false);
  const [pending, setPending] = useState<PendingRender | null>(null);
  const [comparison, setComparison] = useState<[MovieTake, MovieTake] | null>(null);
  const [deleteScene, setDeleteScene] = useState<MovieScene | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [pendingCheck, setPendingCheck] = useState<PendingCheck | null>(null);
  const [batchTier, setBatchTier] = useState<BatchTier>('draft');
  const [checking, setChecking] = useState<ReadonlySet<string>>(() => new Set());
  /** Mouse and pen drag the scene timeline like a finger swipes it. */
  const timelineDrag = useDragScroll<HTMLOListElement>();
  const { getPrice: getModelPrice } = useModelPricing();
  const getTextPrice = useCallback(
    (model: string) => getModelPrice(model, 'openrouter'),
    [getModelPrice]
  );

  const { refresh } = movie;
  // Finished takes add frame assets to the universe, so its data is re-read quietly.
  useEffect(
    () =>
      subscribeMovieRuns((changed) => {
        if (changed === storyId) void refresh();
      }),
    [refresh, storyId]
  );

  const data = movie.data;
  const story = data?.stories.find(({ id }) => id === storyId);
  const scenes = useMemo(
    () =>
      story && data
        ? story.sceneIds.flatMap((id) =>
            data.scenes.filter((scene) => scene.id === id && scene.storyId === story.id)
          )
        : [],
    [data, story]
  );
  const { takes } = takesState;
  const assets = useMemo(
    () => new Map((data?.world.assets ?? []).map((asset) => [asset.id, asset])),
    [data]
  );
  const movieVideoModels = useMemo(
    () => videoModels.filter(({ provider }) => provider === 'openrouter'),
    [videoModels]
  );
  const movieImageModels = useMemo(
    () =>
      imageModels.filter(({ provider, name }) => provider === 'openrouter' && name.includes('/')),
    [imageModels]
  );
  const spend = useMemo(
    () => summarizeStorySpend(takes, scenes, story?.aiCalls),
    [takes, scenes, story]
  );

  const planFor = useCallback(
    (scene: MovieScene, tier: MovieTakeTier) => {
      if (!data || !story) throw new Error('No story is open.');
      const settings = resolveRenderSettings(data.universe, scene, tier);
      const capabilities = movieVideoModels.find(
        ({ name }) => name === settings.model
      )?.videoCapabilities;
      const storyScenes = scenes.map((entry) => (entry.id === scene.id ? scene : entry));
      return planSceneRender(
        { universe: data.universe, story, scene, scenes: storyScenes, world: data.world, takes },
        {
          tier,
          capabilities,
          imagePricing: tier === 'preview' ? imageEndpoints.endpoints?.prices : undefined,
          imageReferenceLimit: imageEndpoints.endpoints?.maxReferences,
          hasApiKey: Boolean(apiKey),
        }
      );
    },
    [apiKey, data, imageEndpoints.endpoints, movieVideoModels, scenes, story, takes]
  );

  const requestCheckRef = useRef<(take: MovieTake, automatic: boolean) => void>(() => {});
  /** Whether each take had its contact sheet when last seen, to spot takes finishing now. */
  const sheetsSeenRef = useRef<Map<string, boolean> | null>(null);
  // A consistency check set to run on its own starts when a take finishes its free checks.
  useEffect(() => {
    if (takesState.isLoading) return;
    const seen = sheetsSeenRef.current;
    sheetsSeenRef.current = new Map(
      takes.map((take) => [take.id, Boolean(take.contactSheetBlobKey)])
    );
    if (!seen) return;
    for (const take of takes)
      if (
        take.contactSheetBlobKey &&
        seen.get(take.id) === false &&
        take.status === 'ready' &&
        take.tier !== 'preview' &&
        !take.deletedAt &&
        !take.checks?.consistency
      )
        requestCheckRef.current(take, true);
  }, [takes, takesState.isLoading]);

  if (workspaceError)
    return (
      <CenteredMessage title="Movie Maker is unavailable">
        <p>{workspaceError} Your chats were not changed.</p>
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      </CenteredMessage>
    );
  if (movie.status === 'missing' || (data && !story))
    return (
      <CenteredMessage title="This story does not exist">
        <p>It may have been deleted, or the link is wrong.</p>
        <Button asChild variant="outline" size="sm">
          <Link to={universeId ? `/movie/${universeId}/stories` : '/movie'}>Back to stories</Link>
        </Button>
      </CenteredMessage>
    );
  if (movie.status === 'error' || takesState.error)
    return (
      <CenteredMessage title="This story could not be loaded">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void movie.reload();
            void takesState.reload();
          }}>
          Try again
        </Button>
      </CenteredMessage>
    );
  if (!isReady || !data || !story || takesState.isLoading) return <Loading />;

  const { universe } = data;
  const behaviour = resolveAiBehaviour(universe, story);
  const aiSettings = mergeAiSettings(universe.ai, story.aiOverride);
  const draftDurations =
    movieVideoModels.find(({ name }) => name === universe.defaults.draftModel)?.videoCapabilities
      ?.durations ?? [];

  const runConsistencyCheck = async ({
    take,
    subjects,
    request,
    estimate,
    model,
  }: PendingCheck) => {
    setChecking((current) => new Set(current).add(take.id));
    try {
      const outcome = await runMovieAssist({
        request,
        model,
        apiKey,
        price: getTextPrice(model),
        estimatedCost: estimate.usd,
        takeId: take.id,
      });
      const result =
        outcome.output === undefined
          ? null
          : parseConsistency(outcome.output, subjects, data.world);
      const call: MovieAiCall =
        outcome.output !== undefined && !result
          ? { ...outcome.call, status: 'invalid' }
          : outcome.call;
      if (call.status !== 'failed')
        await movie.updateStory(story.id, (current) => ({
          ...current,
          aiCalls: [...(current.aiCalls ?? []), call],
        }));
      if (!result) {
        toast.error('The consistency check did not finish', {
          description: outcome.error ?? 'The answer had nothing usable in it.',
        });
        return;
      }
      const cost = call.actualCost ?? call.estimatedCost;
      await takesState.updateTake(take.id, (current) => ({
        ...current,
        checks: {
          ...current.checks,
          consistency: {
            model,
            ...(cost !== undefined ? { cost } : {}),
            checkedAt: Date.now(),
            ...result,
          },
        },
      }));
    } catch (error) {
      reportMovieError(error, 'Could not save the consistency check');
    } finally {
      setChecking((current) => {
        const next = new Set(current);
        next.delete(take.id);
        return next;
      });
    }
  };

  /**
   * Builds the check and shows its cost, or runs it now when the spend rules allow. Started on
   * its own, it runs only within the auto-confirm limit and never asks.
   */
  const requestConsistencyCheck = (take: MovieTake, automatic = false) => {
    const scene = data.scenes.find(({ id }) => id === take.sceneId);
    if (!scene || !take.contactSheetBlobKey || checking.has(take.id)) return;
    if (automatic && !canRunAutomatically(behaviour, 'consistencyCheck')) return;
    const say = (message: string) => {
      if (!automatic) toast.error(message);
    };
    const model = aiSettings.visionModel;
    const blocked = assistBlockedReason(
      'consistencyCheck',
      { universe, world: data.world, story, scenes },
      { model, hasApiKey: Boolean(apiKey) }
    );
    if (blocked || !model) return say(blocked ?? 'Choose a checking model for this universe.');
    const subjects = consistencySubjects(scene, take, data.world);
    if (!subjects.length) return say('This scene has no cast to check.');
    const request = buildConsistencyRequest({
      universe,
      world: data.world,
      scene,
      subjects,
      contactSheetBlobKey: take.contactSheetBlobKey,
      temperature: creativityTemperature(behaviour.creativity.consistencyCheck),
    });
    const estimate = estimateAssistCost(request, getTextPrice(model));
    if (estimate.usd === undefined)
      return say(`${estimate.reason} Choose a checking model with a published price.`);
    if (story.budget !== undefined && spend.spent + estimate.usd > story.budget)
      return say(
        `This check could take the story over its ${formatUsd(story.budget)} budget. Raise the budget to continue.`
      );
    const check = { take, subjects, request, estimate: { ...estimate, usd: estimate.usd }, model };
    if (shouldAutoConfirm(behaviour, 'assist', estimate.usd)) void runConsistencyCheck(check);
    else if (!automatic) setPendingCheck(check);
  };
  requestCheckRef.current = requestConsistencyCheck;
  const editingScene = editing ? data.scenes.find(({ id }) => id === editing.sceneId) : undefined;

  const openScene = (sceneId: string, tab: SceneEditorTab = 'script') => {
    setEditing({ sceneId, tab, session: Date.now() });
    setEditorOpen(true);
  };
  /** Shows another scene in the open editor, without closing and reopening the sheet. */
  const stepToScene = (sceneId: string, tab: SceneEditorTab) =>
    setEditing((current) => current && { ...current, sceneId, tab });
  const sceneLink = (index: number) => {
    const scene = scenes[index];
    return scene ? { id: scene.id, number: index + 1, title: scene.title } : undefined;
  };
  const editingIndex = editingScene ? scenes.findIndex(({ id }) => id === editingScene.id) : -1;

  const addScene = async () => {
    const previous = scenes.at(-1);
    const scene: MovieScene = {
      id: crypto.randomUUID(),
      storyId: story.id,
      type: 'generated',
      title: `Scene ${scenes.length + 1}`,
      action: '',
      camera: '',
      dialogue: [],
      audioNotes: '',
      durationSec: previous?.durationSec ?? 8,
      cast: story.cast.length ? [...story.cast] : (previous?.cast ?? []),
      locationId: story.locationIds[0] ?? previous?.locationId,
      assetIds: [],
      chainFromPrevious: false,
      aiDecisions: [],
    };
    try {
      await movie.saveScene(scene);
      openScene(scene.id);
    } catch (error) {
      reportMovieError(error, 'Could not add the scene');
    }
  };

  /** Stores the take first, then starts it, so a reload always finds the job. */
  const startRender = async (
    scene: MovieScene,
    plan: PendingRender['plan'],
    overridden: boolean
  ) => {
    if (!plan.settings.model || plan.estimate.usd === undefined) return;
    const { seed, sceneSeed } = resolveTakeSeed(scene, behaviour.seedMode, Math.random);
    const now = Date.now();
    const take: MovieTake = {
      id: crypto.randomUUID(),
      sceneId: scene.id,
      tier: plan.tier,
      model: plan.settings.model,
      settings: {
        durationSec: plan.settings.durationSec,
        resolution: plan.settings.resolution,
        aspectRatio: plan.settings.aspectRatio,
        generateAudio: plan.settings.generateAudio,
        seed,
      },
      assembledPrompt: plan.prompt,
      references: plan.references,
      droppedReferences: plan.dropped,
      status: 'submitting',
      estimatedCost: plan.estimate.usd,
      aiDecisions: overridden
        ? [
            {
              id: crypto.randomUUID(),
              source: 'gap-fill',
              field: 'readiness',
              value: `Rendered with "Decide for me" despite: ${plan.issues
                .filter(({ level }) => level === 'error')
                .map(({ message }) => message)
                .join(' ')}`,
              createdAt: now,
            },
          ]
        : [],
      createdAt: now,
    };
    try {
      await takesState.addTake(take);
      if (sceneSeed !== scene.seed) await movie.updateScene(scene.id, { seed: sceneSeed });
      startMovieRender(take, {
        storyId: story.id,
        universeId: universe.id,
        accountId,
        references: plan.references.flatMap(({ assetId, role }) => {
          const asset = assets.get(assetId);
          return asset?.blobKey
            ? [{ assetId, blobKey: asset.blobKey, name: asset.name, role }]
            : [];
        }),
      });
    } catch (error) {
      reportMovieError(error, 'Could not start the render');
    }
  };

  const seedNote = (scene: MovieScene) =>
    behaviour.seedMode === 'locked'
      ? scene.seed !== undefined
        ? `Locked at ${scene.seed}, so a retake changes only your edits. Some models ignore seeds.`
        : 'A new seed, then locked for retakes. Some models ignore seeds.'
      : 'A new seed for every take.';

  /** Readiness and spend rules decide whether this asks first, renders now, or does nothing. */
  const requestRender = (
    scene: MovieScene,
    tier: MovieTakeTier,
    { decideForMe }: { decideForMe: boolean }
  ) => {
    const plan = planFor(scene, tier);
    const rules = decideForMe ? resolveAiBehaviour(universe, story, 'auto') : behaviour;
    const gate = readinessGate(plan.issues, rules.readiness);
    if (gate === 'blocked') {
      toast.error('This scene is not ready to render', {
        description: plan.issues.find(({ level }) => level !== 'warning')?.message,
      });
      return;
    }
    const overridden = gate === 'override';
    if (shouldAutoConfirm(rules, 'render', plan.estimate.usd)) {
      toast.success(`Rendering ${tier} for ${formatEstimate(plan.estimate)}`, {
        description: `Confirmed automatically: within your ${formatUsd(rules.autoConfirmLimit)} limit.`,
      });
      void startRender(scene, plan, overridden);
      return;
    }
    setPending({
      scene,
      sceneTitle: scene.title || 'Untitled scene',
      plan,
      seedNote: seedNote(scene),
      overridden,
    });
  };

  const approvedTakeOf = (scene: MovieScene) => {
    const take = takes.find(({ id }) => id === scene.approvedTakeId);
    return take && !take.deletedAt ? take : undefined;
  };
  /** Scenes with a take of this tier that is done or on its way. */
  const scenesWithTier = (tier: BatchTier) =>
    new Set(
      takes
        .filter(
          (take) =>
            take.tier === tier &&
            !take.deletedAt &&
            ['ready', 'submitting', 'generating'].includes(take.status)
        )
        .map(({ sceneId }) => sceneId)
    );
  const drafted = scenesWithTier('draft');
  const finaled = scenesWithTier('final');
  /**
   * Drafts go to scenes with none yet; finals to scenes whose approved take is a draft and that
   * have no final yet. Each list runs up the story spend in order, so the budget stop is exact.
   */
  const batchRowsFor = (tier: BatchTier): BatchRow[] => {
    let running = spend.spent;
    return scenes.flatMap((scene, index) => {
      if (scene.type !== 'generated') return [];
      if (tier === 'draft' && drafted.has(scene.id)) return [];
      if (tier === 'final' && (finaled.has(scene.id) || approvedTakeOf(scene)?.tier !== 'draft'))
        return [];
      const plan = planFor(scene, tier);
      const gate = readinessGate(plan.issues, behaviour.readiness);
      const blocking = plan.issues.find(
        ({ level }) => level === 'hard' || (level === 'error' && gate === 'blocked')
      );
      let skipReason = gate === 'blocked' ? blocking?.message : undefined;
      if (
        !skipReason &&
        story.budget !== undefined &&
        plan.estimate.usd !== undefined &&
        running + plan.estimate.usd > story.budget
      )
        skipReason = 'Over the story budget.';
      if (!skipReason && plan.estimate.usd !== undefined) running += plan.estimate.usd;
      return [{ scene, number: index + 1, estimate: plan.estimate, skipReason }];
    });
  };
  const batchRows = { draft: batchRowsFor('draft'), final: batchRowsFor('final') };
  const renderable = (tier: BatchTier) => batchRows[tier].filter((row) => !row.skipReason).length;
  /**
   * What the batch button offers next: drafts while any can render, then finals. When nothing can
   * render, it still opens on the tier with scenes waiting, to show what stops them.
   */
  const nextBatchTier: BatchTier | undefined = renderable('draft')
    ? 'draft'
    : renderable('final')
      ? 'final'
      : batchRows.draft.length
        ? 'draft'
        : batchRows.final.length
          ? 'final'
          : undefined;
  const openBatch = () => {
    setBatchTier(nextBatchTier ?? 'draft');
    setPanel('batch');
  };

  const runBatch = async (tier: BatchTier) => {
    setPanel(null);
    for (const row of batchRows[tier]) {
      if (row.skipReason) continue;
      const plan = planFor(row.scene, tier);
      await startRender(
        row.scene,
        plan,
        readinessGate(plan.issues, behaviour.readiness) === 'override'
      );
    }
    toast.success(tier === 'draft' ? 'Drafts queued' : 'Finals queued', {
      description: 'Two render at a time. You can leave this page.',
    });
  };

  const moveScene = (sceneId: string, toIndex: number) =>
    movie
      .moveScene(story.id, sceneId, toIndex)
      .catch((error) => reportMovieError(error, 'Could not move the scene'));

  const onDrop = (event: DragEvent, targetIndex: number) => {
    event.preventDefault();
    if (dragId) void moveScene(dragId, targetIndex);
    setDragId(null);
  };

  const takeActions = {
    onApprove: (take: MovieTake) =>
      void movie
        .updateScene(take.sceneId, { approvedTakeId: take.id })
        .catch((error) => reportMovieError(error, 'Could not approve the take')),
    onRegenerate: (take: MovieTake) => {
      const scene = data.scenes.find(({ id }) => id === take.sceneId);
      if (scene) requestRender(scene, take.tier, { decideForMe: false });
    },
    onDelete: async (take: MovieTake) => {
      try {
        await takesState.deleteTake(take.id);
        const scene = data.scenes.find(({ id }) => id === take.sceneId);
        if (scene?.approvedTakeId === take.id)
          await movie.updateScene(scene.id, { approvedTakeId: undefined });
      } catch (error) {
        reportMovieError(error, 'Could not delete the take');
      }
    },
    onCancel: (take: MovieTake) => cancelMovieRender(take.id),
    onCheckAgain: (take: MovieTake) =>
      checkMovieTakeAgain(take, { storyId: story.id, universeId: universe.id, accountId }),
    onCheckConsistency: (take: MovieTake) => requestConsistencyCheck(take),
    consistencyChecking: checking,
  };

  const playerItems = scenes.map((scene, index) => {
    const image = assets.get(scene.insert?.assetId ?? '');
    const sound = assets.get(scene.insert?.soundAssetId ?? '');
    return {
      scene,
      number: index + 1,
      take: approvedTakeOf(scene),
      ...(scene.type === 'insert' && image?.blobKey
        ? { insert: { imageBlobKey: image.blobKey, soundBlobKey: sound?.blobKey } }
        : {}),
    };
  });
  const approvedCount = playerItems.filter(
    ({ take, insert }) => insert || (take?.status === 'ready' && take.tier !== 'preview')
  ).length;
  const exportPlan = planStoryExport(scenes, takes, data.world.assets);
  const canExport = exportPlan.segments.length > 0 && exportPlan.missing.length === 0;

  /** Keeps the export as an asset of this universe and links it to the story. */
  /** A re-export becomes the next version of the story's export, so old cuts stay grouped. */
  const saveExport = async (result: MovieExportResult) => {
    const info = {
      kind: 'video' as const,
      mediaType: 'video/mp4',
      size: result.blob.size,
      width: result.width,
      height: result.height,
      durationSec: result.durationSec,
    };
    const previous = data.world.assets.find(({ id }) => id === story.finalExportAssetId);
    const asset = previous
      ? await movie.saveAssetVersion(previous.id, {}, { blob: result.blob, info })
      : (
          await movie.addAssets([
            { blob: result.blob, info, name: `${story.title} (export)`, origin: 'export' },
          ])
        )[0];
    if (asset) await movie.saveStory({ ...story, finalExportAssetId: asset.id });
  };
  const budgetShare = story.budget ? Math.min(1, spend.spent / story.budget) : 0;
  const latestCut = assets.get(story.finalExportAssetId ?? '');

  return (
    <GenerateImageProvider universe={universe} imageModels={movieImageModels} movie={movie}>
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 pt-4 pb-6 sm:px-6 sm:pt-6">
          <div className="flex flex-col gap-3">
            <Link
              to={`/movie/${universe.id}/stories`}
              className="-ml-1 flex w-fit items-center gap-1 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <ChevronLeftIcon className="size-4" aria-hidden="true" />
              {universe.name}
            </Link>
            <header className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-2xl leading-tight font-semibold tracking-tight break-words">
                  {story.title}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{storyKindLabels[story.kind]}</Badge>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {scenes.length} {scenes.length === 1 ? 'scene' : 'scenes'} - {approvedCount}{' '}
                    approved
                  </span>
                </div>
                {story.logline && (
                  <p className="mt-2 max-w-prose text-sm text-muted-foreground">{story.logline}</p>
                )}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-10 shrink-0"
                    aria-label="Story actions">
                    <MoreHorizontalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setPanel('details')}>
                    <PencilIcon />
                    Title, logline and budget
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPanel('setup')}>
                    <UsersIcon />
                    Cast, places and canon
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPanel('script')}>
                    <ScrollTextIcon />
                    Script
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPanel('spend')}>
                    <WalletIcon />
                    Spend
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={openBatch}>
                    <ClapperboardIcon />
                    Render in a batch
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPanel('export')}>
                    <DownloadIcon />
                    Export movie
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPanel('wrapup')}>
                    <BookCheckIcon />
                    Wrap up story
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </header>
          </div>

          {latestCut?.blobKey && (
            <button
              type="button"
              onClick={() => setPanel('cut')}
              className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition-[border-color,scale] duration-150 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99] motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/25">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <PlayIcon className="size-4 translate-x-px" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">Watch the latest cut</span>
                <span className="truncate text-xs text-muted-foreground tabular-nums">
                  {latestCut.durationSec ? `${formatDuration(latestCut.durationSec)} - ` : ''}
                  exported {formatDistanceToNow(latestCut.createdAt, { addSuffix: true })}
                </span>
              </span>
              <ChevronRightIcon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </button>
          )}

          <button
            type="button"
            onClick={() => setPanel('spend')}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium tabular-nums">
                {formatUsd(spend.spent)} spent
                {story.budget !== undefined && (
                  <span className="text-muted-foreground"> of {formatUsd(story.budget)}</span>
                )}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {spend.wasted > 0 ? `${formatUsd(spend.wasted)} wasted` : 'No waste'}
                {spend.pending > 0 && ` - ${formatUsd(spend.pending)} rendering`}
              </span>
            </span>
            {story.budget !== undefined && (
              <span
                className="h-1.5 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label="Budget used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(budgetShare * 100)}>
                <span
                  className={cn(
                    'block h-full origin-left rounded-full',
                    budgetShare >= 0.9 ? 'bg-destructive' : 'bg-primary'
                  )}
                  style={{ transform: `scaleX(${budgetShare})` }}
                />
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setPanel('script')}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition-[border-color] duration-150 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/25">
            <ScrollTextIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium">Script</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {story.script?.trim()
                  ? story.script.trim()
                  : 'Write the story out, or draft it with AI, then split it into scenes.'}
              </span>
            </span>
            <ChevronRightIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </button>

          {story.speakerSlots.length > 0 && (
            <Alert>
              <UsersIcon className="size-4" />
              <AlertTitle>
                {story.speakerSlots.length} speaker{' '}
                {story.speakerSlots.length === 1 ? 'slot' : 'slots'} to fill
              </AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-3">
                <p>This story came from a template. Choose which character speaks each part.</p>
                <Button type="button" size="sm" onClick={() => setPanel('slots')}>
                  Fill speaker slots
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {scenes.length > 0 && (
            <section aria-label="Timeline" className="-mx-4 sm:-mx-6">
              <ol
                {...timelineDrag}
                className="flex snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 select-none [scrollbar-width:none] data-[dragging=true]:cursor-grabbing data-[dragging=true]:snap-none sm:scroll-px-6 sm:px-6 [@media(hover:hover)_and_(pointer:fine)]:cursor-grab [&::-webkit-scrollbar]:hidden">
                {scenes.map((scene, index) => {
                  const approved = approvedTakeOf(scene);
                  const latest = takes
                    .filter((take) => take.sceneId === scene.id && !take.deletedAt)
                    .sort((a, b) => b.createdAt - a.createdAt)[0];
                  const thumbnail = (approved ?? latest)?.thumbnail;
                  const isRendering = takes.some(
                    (take) =>
                      take.sceneId === scene.id &&
                      !take.deletedAt &&
                      (take.status === 'submitting' ||
                        (take.status === 'generating' && !take.error))
                  );
                  return (
                    <li key={scene.id} className="w-28 shrink-0 snap-start">
                      <button
                        type="button"
                        className="group flex w-full flex-col gap-1.5 text-left focus-visible:outline-none"
                        onClick={() => openScene(scene.id, approved || latest ? 'takes' : 'script')}
                        aria-label={`Scene ${index + 1}: ${scene.title || 'Untitled scene'}`}>
                        <span
                          className={cn(
                            'relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-muted ring-offset-background transition-[box-shadow] group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2',
                            approved && 'ring-2 ring-primary/60'
                          )}>
                          {thumbnail ? (
                            <img src={thumbnail} alt="" className="size-full object-cover" />
                          ) : scene.type === 'insert' ? (
                            <LayoutListIcon
                              className="size-5 text-muted-foreground"
                              aria-hidden="true"
                            />
                          ) : (
                            <FilmIcon className="size-5 text-muted-foreground" aria-hidden="true" />
                          )}
                          {isRendering && (
                            <span className="absolute inset-0 flex items-center justify-center bg-background/50">
                              <LoaderCircleIcon
                                className="size-4 animate-spin motion-reduce:animate-none"
                                aria-hidden="true"
                              />
                            </span>
                          )}
                          <span className="absolute top-1 left-1 rounded bg-background/85 px-1 text-[10px] font-semibold tabular-nums">
                            {index + 1}
                          </span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {scene.title || 'Untitled scene'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <section className="flex flex-col gap-3" aria-labelledby="story-scenes">
            <div className="flex items-center justify-between gap-2">
              <h2 id="story-scenes" className="text-lg font-semibold tracking-tight">
                Scenes
              </h2>
              {scenes.length > 0 && (
                <Button type="button" variant="outline" onClick={() => void addScene()}>
                  <PlusIcon />
                  Add scene
                </Button>
              )}
            </div>
            {scenes.length === 0 ? (
              <EmptyState
                icon={<ClapperboardIcon />}
                title="No scenes yet"
                description="Add a scene for each shot, or write the script and split it into scenes. Each scene starts with the story's cast and first location."
                actions={
                  <>
                    <Button type="button" variant="outline" onClick={() => setPanel('setup')}>
                      <UsersIcon />
                      Story setup
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setPanel('script')}>
                      <ScrollTextIcon />
                      Script
                    </Button>
                    <Button type="button" onClick={() => void addScene()}>
                      <PlusIcon />
                      Add scene
                    </Button>
                  </>
                }
              />
            ) : (
              <ol className="flex flex-col gap-2">
                {scenes.map((scene, index) => {
                  const plan = scene.type === 'generated' ? planFor(scene, 'draft') : undefined;
                  const gate = plan ? readinessGate(plan.issues, behaviour.readiness) : undefined;
                  const toFix = plan?.issues.filter(({ level }) => level !== 'warning').length ?? 0;
                  const sceneTakes = takes.filter(
                    (take) => take.sceneId === scene.id && !take.deletedAt
                  );
                  const approved = sceneTakes.find(({ id }) => id === scene.approvedTakeId);
                  const cast = scene.cast
                    .map(
                      ({ characterId }) =>
                        data.world.characters.find(({ id }) => id === characterId)?.name
                    )
                    .filter(Boolean);
                  return (
                    <li
                      key={scene.id}
                      draggable
                      onDragStart={() => setDragId(scene.id)}
                      onDragEnd={() => setDragId(null)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => onDrop(event, index)}
                      className={cn(
                        'flex items-stretch gap-1 rounded-xl border border-border bg-card shadow-sm transition-opacity',
                        dragId === scene.id && 'opacity-50'
                      )}>
                      <span
                        className="hidden w-6 shrink-0 cursor-grab items-center justify-center text-muted-foreground active:cursor-grabbing md:flex"
                        aria-hidden="true">
                        <GripVerticalIcon className="size-4" />
                      </span>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 flex-col gap-1.5 py-3 pl-3 text-left focus-visible:outline-none md:pl-0 [&:focus-visible>span:first-child]:underline"
                        onClick={() => openScene(scene.id)}>
                        <span className="flex items-baseline gap-2">
                          <span className="text-sm text-muted-foreground tabular-nums">
                            {index + 1}.
                          </span>
                          <span className="truncate font-medium">
                            {scene.title || 'Untitled scene'}
                          </span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {scene.type === 'insert'
                            ? 'Insert, built at export'
                            : [`${scene.durationSec}s`, cast.join(', ') || 'No cast'].join(' - ')}
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {approved ? (
                            <Badge
                              variant="outline"
                              className="gap-1 border-primary/50 text-primary">
                              <CheckCircle2Icon className="size-3" aria-hidden="true" />
                              {approved.tier === 'final' ? 'Final approved' : 'Draft approved'}
                            </Badge>
                          ) : gate === 'ready' ? (
                            <Badge variant="secondary">Ready</Badge>
                          ) : plan ? (
                            <Badge
                              variant="outline"
                              className={
                                gate === 'blocked'
                                  ? 'border-amber-500/50 text-amber-700 dark:text-amber-400'
                                  : ''
                              }>
                              {toFix} to fix
                            </Badge>
                          ) : null}
                          {sceneTakes.length > 0 && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {sceneTakes.length} {sceneTakes.length === 1 ? 'take' : 'takes'}
                            </span>
                          )}
                        </span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="m-1.5 size-10 shrink-0"
                            aria-label={`Actions for scene ${index + 1}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={index === 0}
                            onSelect={() => void moveScene(scene.id, index - 1)}>
                            <ArrowUpIcon />
                            Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={index === scenes.length - 1}
                            onSelect={() => void moveScene(scene.id, index + 1)}>
                            <ArrowDownIcon />
                            Move down
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleteScene(scene)}>
                            <Trash2Icon />
                            Delete scene
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>

        {scenes.length > 0 && (
          <div className="pointer-events-none sticky bottom-0 z-10 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-6">
            <div className="pointer-events-auto mx-auto flex max-w-3xl gap-2 rounded-2xl border border-border bg-background/85 p-2 shadow-lg backdrop-blur-md [@media(prefers-reduced-transparency:reduce)]:bg-background">
              {nextBatchTier && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 flex-1 flex-col gap-0 px-2 leading-tight"
                  onClick={openBatch}>
                  <span>Render {nextBatchTier}s</span>
                  <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                    {renderable(nextBatchTier)
                      ? `${renderable(nextBatchTier)} ${renderable(nextBatchTier) === 1 ? 'scene' : 'scenes'}`
                      : `${batchRows[nextBatchTier].length} not ready`}
                  </span>
                </Button>
              )}
              <Button
                type="button"
                variant={canExport ? 'outline' : 'default'}
                className="h-11 flex-1 px-2"
                disabled={!approvedCount}
                onClick={() => setPanel('player')}>
                <PlayIcon />
                Play
              </Button>
              <Button
                type="button"
                variant={canExport ? 'default' : 'outline'}
                className="h-11 flex-1 px-2"
                onClick={() => setPanel('export')}>
                <DownloadIcon />
                Export
              </Button>
            </div>
          </div>
        )}
      </div>

      {editing && editingScene && (
        <SceneEditorWithGenerate
          key={editing.session}
          open={isEditorOpen}
          onClose={() => setEditorOpen(false)}
          scene={editingScene}
          sceneNumber={editingIndex + 1}
          previousScene={sceneLink(editingIndex - 1)}
          nextScene={sceneLink(editingIndex + 1)}
          onOpenScene={stepToScene}
          onOpenStoryDetails={() => setPanel('details')}
          initialTab={editing.tab}
          data={data}
          story={story}
          takes={takes}
          movie={movie}
          videoModels={movieVideoModels}
          planFor={planFor}
          readinessPolicy={behaviour.readiness}
          onRender={requestRender}
          takeActions={takeActions}
          onCompare={setComparison}
        />
      )}

      <RenderConfirm
        pending={pending}
        story={story}
        assets={assets}
        onOpenChange={(open) => !open && setPending(null)}
        onConfirm={(confirmed) => {
          setPending(null);
          void startRender(confirmed.scene, confirmed.plan, confirmed.overridden);
        }}
      />
      <TakeComparison takes={comparison} onOpenChange={(open) => !open && setComparison(null)} />
      <StoryPlayer
        open={panel === 'player'}
        onOpenChange={(open) => setPanel(open ? 'player' : null)}
        items={playerItems}
        aspectRatio={universe.defaults.aspectRatio}
        onExport={canExport ? () => setPanel('export') : undefined}
      />
      {panel === 'export' && (
        <ExportSheet
          open
          onOpenChange={(open) => !open && setPanel(null)}
          plan={exportPlan}
          story={story}
          universe={universe}
          onExported={saveExport}
          onWrapUp={() => setPanel('wrapup')}
        />
      )}
      <ExportViewer
        asset={panel === 'cut' ? latestCut : undefined}
        title={story.title}
        onOpenChange={(open) => !open && setPanel(null)}
      />
      {panel === 'wrapup' && (
        <WrapUpSheet
          open
          onClose={() => setPanel(null)}
          story={story}
          data={data}
          movie={movie}
          scenes={scenes}
          spent={spend.spent}
          apiKey={apiKey}
          getPrice={getTextPrice}
        />
      )}
      {panel === 'script' && (
        <ScriptSheet
          open
          onOpenChange={(open) => !open && setPanel(null)}
          story={story}
          scenes={scenes}
          data={data}
          movie={movie}
          spent={spend.spent}
          apiKey={apiKey}
          getPrice={getTextPrice}
          durations={draftDurations}
        />
      )}
      <AssistConfirmSheet
        pending={pendingCheck}
        title="Check consistency"
        description="An AI model compares 10 frames of the take with each character's reference image. Nothing is sent until you confirm."
        spent={spend.spent}
        budget={story.budget}
        onOpenChange={(open) => !open && setPendingCheck(null)}
        onConfirm={() => {
          if (!pendingCheck) return;
          setPendingCheck(null);
          void runConsistencyCheck(pendingCheck);
        }}
      />
      <SpendSheet
        open={panel === 'spend'}
        onOpenChange={(open) => setPanel(open ? 'spend' : null)}
        spend={spend}
        story={story}
        scenes={scenes}
      />
      <BatchRenderSheet
        open={panel === 'batch'}
        onOpenChange={(open) => setPanel(open ? 'batch' : null)}
        tier={batchTier}
        onTierChange={setBatchTier}
        rows={batchRows}
        onConfirm={() => void runBatch(batchTier)}
      />
      {panel === 'setup' && (
        <StorySetupSheet
          open
          onClose={() => setPanel(null)}
          story={story}
          data={data}
          movie={movie}
        />
      )}
      {panel === 'slots' && (
        <FillSlotsSheet
          open
          onClose={() => setPanel(null)}
          story={story}
          data={data}
          movie={movie}
        />
      )}
      {panel === 'details' && (
        <StorySheet
          open
          story={story}
          isNew={false}
          data={data}
          movie={movie}
          onClose={() => setPanel(null)}
          onDeleted={() => navigate(`/movie/${universe.id}/stories`, { replace: true })}
        />
      )}

      <AlertDialog
        open={Boolean(deleteScene)}
        onOpenChange={(open) => !open && setDeleteScene(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteScene?.title || 'this scene'}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its takes and their media are removed from this device. What they cost stays in the
              story spend.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleteScene) return;
                takes
                  .filter((take) => take.sceneId === deleteScene.id && getRenderState(take.id))
                  .forEach((take) => cancelMovieRender(take.id));
                try {
                  await movie.removeScene(deleteScene.id);
                  await takesState.reload();
                } catch (error) {
                  reportMovieError(error, 'Could not delete the scene');
                }
              }}>
              Delete scene
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </GenerateImageProvider>
  );
};

/** The scene editor, with the AI image dialog wired to its prop picker. */
const SceneEditorWithGenerate = (
  props: Omit<React.ComponentProps<typeof SceneEditor>, 'onGenerateReference'>
) => {
  const generate = useSceneGenerate(props.data.universe);
  return <SceneEditor {...props} onGenerateReference={generate} />;
};

export default MovieStoryPage;
