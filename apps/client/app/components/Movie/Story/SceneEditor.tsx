import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CloudIcon,
  FrameIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';

import {
  readinessGate,
  type MovieCharacter,
  type MovieLocation,
  type MovieReadinessIssue,
  type MovieRenderPlan,
  type MovieScene,
  type MovieStory,
  type MovieTake,
  type MovieTakeTier,
} from 'utils';
import { toast } from 'sonner';
import { cn } from '@/utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { useOpenOpenRouterKey } from '@/hooks/useOpenRouterKey';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { getVideoSettingOptions } from '@/utils/video-settings';
import { withVideoPrices } from '@/utils/movie-models';
import { getRenderState } from '@/utils/movie-runner';
import { ModelCombobox } from '@/components/ModelCombobox';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { AssetThumb, ReferencePicker } from '../AssetMedia';
import { CharacterSheet, newCharacter } from '../CharactersSection';
import { LocationSheet, newLocation } from '../LocationsSection';
import { Field, formatEstimate, reportMovieError, useEditor } from '../shared';
import InsertCanvas from './InsertCanvas';
import TakeCard, { tierLabels, type TakeCardActions } from './TakeCard';

const editableKeys = [
  'title',
  'type',
  'action',
  'camera',
  'dialogue',
  'audioNotes',
  'durationSec',
  'cast',
  'locationId',
  'assetIds',
  'chainFromPrevious',
  'chainStart',
  'promptOverride',
  'renderOverride',
  'insert',
] as const satisfies ReadonlyArray<keyof MovieScene>;

type EditableScene = Pick<MovieScene, (typeof editableKeys)[number]>;

/** The fields the editor owns. Seed and approval are written elsewhere and never overwritten. */
const editable = (scene: MovieScene): EditableScene =>
  Object.fromEntries(editableKeys.map((key) => [key, scene[key]])) as EditableScene;

export type SceneEditorTab = 'script' | 'prompt' | 'takes';
const tabs: Array<{ id: SceneEditorTab; label: string }> = [
  { id: 'script', label: 'Script' },
  { id: 'prompt', label: 'Prompt' },
  { id: 'takes', label: 'Takes' },
];

const DEFAULT = 'default';
const NONE = 'none';
/** The location menu's last item, which opens the location editor instead of choosing. */
const NEW = 'new';

/** A fix offered beside a readiness issue, so the issue can be solved where it is shown. */
interface IssueAction {
  label: string;
  run: () => void;
}

const IssueActionButton = ({ action }: { action: IssueAction }) => (
  <Button
    type="button"
    size="sm"
    variant="outline"
    className="-my-0.5 h-8 shrink-0 bg-background px-2.5 pointer-coarse:h-10"
    onClick={action.run}>
    {action.label}
  </Button>
);

const IssueList = ({
  plan,
  policy,
  actionFor,
}: {
  plan: MovieRenderPlan;
  policy: 'block' | 'warn';
  actionFor: (issue: MovieReadinessIssue) => IssueAction | undefined;
}) => {
  const gate = readinessGate(plan.issues, policy);
  if (!plan.issues.length)
    return (
      <p className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2.5 text-sm font-medium">
        <CheckCircle2Icon
          className="size-4 text-emerald-600 dark:text-emerald-400"
          aria-hidden="true"
        />
        Ready to render
      </p>
    );
  return (
    <section
      className="flex flex-col gap-2 rounded-lg bg-muted/60 px-3 py-2.5"
      aria-label="Before you render">
      <p className="text-sm font-medium">
        {gate === 'ready'
          ? 'Ready, with notes'
          : gate === 'override'
            ? 'Can render, but check these first'
            : 'Fix these before rendering'}
      </p>
      <ul className="flex flex-col gap-1.5">
        {plan.issues.map((issue) => {
          const action = actionFor(issue);
          return (
            <li key={issue.code + issue.message} className="flex items-start gap-2 text-sm">
              {issue.level === 'warning' ? (
                <TriangleAlertIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : (
                <CircleAlertIcon
                  className={cn(
                    'mt-0.5 size-4 shrink-0',
                    issue.level === 'hard'
                      ? 'text-destructive'
                      : 'text-amber-600 dark:text-amber-400'
                  )}
                  aria-hidden="true"
                />
              )}
              <span className={cn('flex-1', issue.level === 'warning' && 'text-muted-foreground')}>
                {issue.message}
              </span>
              {action && <IssueActionButton action={action} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const Group = ({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) => (
  <section className="flex flex-col gap-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

interface SceneEditorProps {
  open: boolean;
  onClose: () => void;
  scene: MovieScene;
  sceneNumber: number;
  initialTab: SceneEditorTab;
  data: MovieUniverseData;
  story: MovieStory;
  takes: readonly MovieTake[];
  movie: MovieUniverseState;
  videoModels: readonly ModelOption[];
  planFor: (scene: MovieScene, tier: MovieTakeTier) => MovieRenderPlan;
  readinessPolicy: 'block' | 'warn';
  onRender: (scene: MovieScene, tier: MovieTakeTier, options: { decideForMe: boolean }) => void;
  takeActions: TakeCardActions;
  onCompare: (takes: [MovieTake, MovieTake]) => void;
  onGenerateReference: (onCreated: (assetId: string) => void) => void;
  /** The scenes either side in story order, for stepping through without closing. */
  previousScene?: SceneLink;
  nextScene?: SceneLink;
  onOpenScene: (sceneId: string, tab: SceneEditorTab) => void;
  /** Opens the story's title, logline and budget, to raise a budget a render would pass. */
  onOpenStoryDetails: () => void;
}

export interface SceneLink {
  id: string;
  number: number;
  title: string;
}

interface SceneEditorBodyProps extends Omit<SceneEditorProps, 'open'> {
  /** 1 or -1 when this scene was reached by stepping forward or back, 0 when opened directly. */
  enterFrom: 1 | -1 | 0;
  /** Where the sheet finds this scene's close, which saves first. */
  closeRef: MutableRefObject<() => Promise<void>>;
}

/**
 * Everything about one scene. Edits save on their own, so renders always use what you see. The
 * sheet stays open while you step between scenes; only the scene inside it changes.
 */
const SceneEditor = ({ open, ...props }: SceneEditorProps) => {
  const { scene, sceneNumber, onClose } = props;
  const closeRef = useRef<() => Promise<void>>(async () => onClose());
  const lastRef = useRef({ id: scene.id, number: sceneNumber });
  const enterFrom: 1 | -1 | 0 =
    lastRef.current.id === scene.id ? 0 : sceneNumber > lastRef.current.number ? 1 : -1;
  useEffect(() => {
    lastRef.current = { id: scene.id, number: sceneNumber };
  });

  return (
    <Sheet open={open} onOpenChange={(next) => !next && void closeRef.current()}>
      <SheetContent
        className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl [&>button]:hidden"
        onOpenAutoFocus={(event) => event.preventDefault()}>
        <SceneEditorBody key={scene.id} {...props} enterFrom={enterFrom} closeRef={closeRef} />
      </SheetContent>
    </Sheet>
  );
};

const SceneEditorBody = ({
  onClose,
  scene,
  sceneNumber,
  initialTab,
  data,
  story,
  takes,
  movie,
  videoModels,
  planFor,
  readinessPolicy,
  onRender,
  takeActions,
  onCompare,
  onGenerateReference,
  previousScene,
  nextScene,
  onOpenScene,
  onOpenStoryDetails,
  enterFrom,
  closeRef,
}: SceneEditorBodyProps) => {
  const [tab, setTab] = useState<SceneEditorTab>(initialTab);
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const openKeySettings = useOpenOpenRouterKey();
  const keyStatus = useProviderKeyStatus()('openrouter');
  const locationEditor = useEditor<MovieLocation>();
  const characterEditor = useEditor<MovieCharacter>();
  const [draft, setDraft] = useState<EditableScene>(() => editable(scene));
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [promptTier, setPromptTier] = useState<MovieTakeTier>('draft');
  const [compare, setCompare] = useState<string[]>([]);
  /** Non-zero while the insert preview plays; a new value restarts it. */
  const [previewSession, setPreviewSession] = useState(0);
  const savedRef = useRef(JSON.stringify(editable(scene)));
  // Cast first, then the story cast, then everyone else; fixed for the session so rows never jump.
  const [characterOrder] = useState(() => {
    const ranked = [
      ...scene.cast.map(({ characterId }) => characterId),
      ...story.cast.map(({ characterId }) => characterId),
      ...data.world.characters.map(({ id }) => id),
    ];
    return ranked.filter((id, index) => ranked.indexOf(id) === index);
  });
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const { world } = data;
  const live: MovieScene = useMemo(() => ({ ...scene, ...draft }), [scene, draft]);
  const update = (fields: Partial<EditableScene>) =>
    setDraft((current) => ({ ...current, ...fields }));

  const flush = async () => {
    const patch = draftRef.current;
    const serialized = JSON.stringify(patch);
    if (serialized === savedRef.current) return true;
    savedRef.current = serialized;
    setSaveState('saving');
    try {
      await movie.updateScene(scene.id, patch);
      setSaveState('saved');
      return true;
    } catch (error) {
      savedRef.current = '';
      setSaveState('error');
      reportMovieError(error, 'Could not save the scene');
      return false;
    }
  };

  useEffect(() => {
    if (JSON.stringify(draft) === savedRef.current) return;
    setSaveState('saving');
    const timer = setTimeout(() => void flush(), 500);
    return () => clearTimeout(timer);
    // flush reads the latest draft through a ref.
  }, [draft]);

  const close = async () => {
    await flush();
    onClose();
  };
  useEffect(() => {
    closeRef.current = close;
  });

  /** Saves, then shows another scene in the same sheet, on the same tab. */
  const openScene = async (target: SceneLink) => {
    if (await flush()) onOpenScene(target.id, tab);
  };

  const addCharacter = (character: MovieCharacter) =>
    update({
      cast: [
        ...draftRef.current.cast,
        { characterId: character.id, lookId: character.looks[0]?.id ?? '' },
      ],
    });

  /** Draft and final renders start on this preview's image, so the opening framing is locked. */
  const chooseStartFrame = (take: MovieTake) => {
    if (!take.mediaBlobKey) return;
    movie
      .setSceneStartFrame(scene.id, {
        blobKey: take.mediaBlobKey,
        name: `Start frame of ${scene.title.trim() || 'an untitled scene'}`,
      })
      .then(() =>
        toast.success('Start frame set', {
          description: 'Draft and final renders now start on this image.',
        })
      )
      .catch((error) => reportMovieError(error, 'Could not set the start frame'));
  };
  const clearStartFrame = () =>
    void movie
      .setSceneStartFrame(scene.id)
      .catch((error) => reportMovieError(error, 'Could not clear the start frame'));

  /** The fix for an issue, offered where the issue is shown. */
  const actionFor = ({ code }: MovieReadinessIssue): IssueAction | undefined => {
    switch (code) {
      case 'start-frame-missing':
        return { label: 'Clear start frame', run: clearStartFrame };
      case 'no-key':
        return {
          label: keyStatus === 'locked' ? 'Unlock key' : 'Add key',
          run: openKeySettings,
        };
      case 'no-model':
      case 'no-price':
        return {
          label: 'Choose model',
          run: () =>
            void flush().then(
              (saved) => saved && navigate(`/movie/${data.universe.id}/settings#rendering`)
            ),
        };
      case 'over-budget':
        return { label: 'Raise budget', run: onOpenStoryDetails };
      case 'draft-required':
        return { label: 'Go to takes', run: () => setTab('takes') };
      case 'no-location':
        return data.world.locations.length
          ? undefined
          : {
              label: 'New location',
              run: () => locationEditor.edit(newLocation(data.universe.id), true),
            };
      case 'no-cast':
        return data.world.characters.length
          ? undefined
          : {
              label: 'New character',
              run: () => characterEditor.edit(newCharacter(data.universe.id), true),
            };
      default:
        return undefined;
    }
  };

  const sceneTakes = takes
    .filter((take) => take.sceneId === scene.id && !take.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt);
  const approved = takes.find(({ id }) => id === scene.approvedTakeId);
  const primaryTier: MovieTakeTier = approved && !approved.deletedAt ? 'final' : 'draft';
  const secondaryTier: MovieTakeTier = primaryTier === 'final' ? 'draft' : 'final';
  const plans = {
    draft: planFor(live, 'draft'),
    final: planFor(live, 'final'),
    preview: planFor(live, 'preview'),
  };
  const primaryPlan = plans[primaryTier];
  const gateFor = (plan: MovieRenderPlan) => readinessGate(plan.issues, readinessPolicy);
  const primaryGate = gateFor(primaryPlan);
  const canDecideForMe =
    primaryGate === 'blocked' && readinessGate(primaryPlan.issues, 'warn') === 'override';
  const blockingIssue = primaryPlan.issues.find(
    ({ level }) => level === 'hard' || (level === 'error' && primaryGate === 'blocked')
  );
  const blockingAction = blockingIssue && actionFor(blockingIssue);

  const render = async (tier: MovieTakeTier, decideForMe = false) => {
    if (!(await flush())) return;
    onRender({ ...scene, ...draftRef.current }, tier, { decideForMe });
    setTab('takes');
  };

  const renderSettings = primaryPlan.settings;
  const modelCapabilities = videoModels.find(
    ({ name }) => name === renderSettings.model
  )?.videoCapabilities;
  const durations = getVideoSettingOptions(modelCapabilities).durations.filter(
    (value) => value > 0
  );
  const durationOptions = durations.includes(draft.durationSec)
    ? durations
    : [draft.durationSec, ...durations].filter((value) => value > 0);
  const options = getVideoSettingOptions(modelCapabilities);
  const pricedVideoModels = withVideoPrices(videoModels, {
    resolution: renderSettings.resolution,
    generateAudio: renderSettings.generateAudio,
  });
  const castIds = draft.cast.map(({ characterId }) => characterId);
  const characters = [...world.characters].sort(
    (a, b) => characterOrder.indexOf(a.id) - characterOrder.indexOf(b.id)
  );
  const speakers = [
    ...draft.cast.flatMap(({ characterId }) => {
      const character = world.characters.find(({ id }) => id === characterId);
      return character ? [{ value: `character:${character.id}`, label: character.name }] : [];
    }),
    ...story.speakerSlots.map((slot) => ({ value: `slot:${slot.id}`, label: slot.label })),
  ];
  const activeCanon = world.canon.filter(({ status }) => status === 'active');
  const insertImage = world.assets.find(({ id }) => id === draft.insert?.assetId);
  const insertSound = world.assets.find(({ id }) => id === draft.insert?.soundAssetId);
  const promptPlan = plans[promptTier];
  const assets = new Map(world.assets.map((asset) => [asset.id, asset]));
  const startFrame = assets.get(scene.startFrameAssetId ?? '');
  const sceneTakeActions: TakeCardActions = { ...takeActions, onUseAsStartFrame: chooseStartFrame };

  const toggleCast = (characterId: string, on: boolean) => {
    const character = world.characters.find(({ id }) => id === characterId);
    if (!character) return;
    const storyLook = story.cast.find((member) => member.characterId === characterId)?.lookId;
    update({
      cast: on
        ? [...draft.cast, { characterId, lookId: storyLook ?? character.looks[0]?.id ?? '' }]
        : draft.cast.filter((member) => member.characterId !== characterId),
    });
  };

  const moveLine = (index: number, to: number) => {
    const dialogue = [...draft.dialogue];
    const [line] = dialogue.splice(index, 1);
    dialogue.splice(to, 0, line);
    update({ dialogue });
  };

  const setOverride = (fields: Partial<NonNullable<MovieScene['renderOverride']>>) => {
    const next = { ...draft.renderOverride, ...fields };
    for (const key of Object.keys(next) as Array<keyof typeof next>)
      if (next[key] === undefined) delete next[key];
    update({ renderOverride: Object.keys(next).length ? next : undefined });
  };

  const stepButton = (target: SceneLink | undefined, direction: 'previous' | 'next') => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-10"
      disabled={!target}
      aria-label={
        target
          ? `${direction === 'previous' ? 'Previous' : 'Next'} scene: ${target.number}. ${target.title || 'Untitled scene'}`
          : `No ${direction} scene`
      }
      onClick={() => target && void openScene(target)}>
      {direction === 'previous' ? <ChevronLeftIcon /> : <ChevronRightIcon />}
    </Button>
  );
  const isApproved = Boolean(approved && !approved.deletedAt);

  return (
    <>
      <header className="flex items-start gap-1 border-b border-border px-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 sm:px-6">
        <div className="min-w-0 flex-1 pr-2">
          <SheetTitle className="truncate text-base tracking-tight">
            <span className="text-muted-foreground tabular-nums">{sceneNumber}.</span>{' '}
            {draft.title || 'Untitled scene'}
          </SheetTitle>
          <SheetDescription className="flex items-center gap-1.5 text-xs" aria-live="polite">
            {saveState === 'saving' ? (
              <>
                <LoaderCircleIcon
                  className="size-3 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                Saving
              </>
            ) : saveState === 'error' ? (
              <span className="text-destructive">Not saved. Edit again to retry.</span>
            ) : (
              <>
                <CloudIcon className="size-3" aria-hidden="true" />
                Saved on this device
              </>
            )}
          </SheetDescription>
        </div>
        {(previousScene || nextScene) && (
          <div className="flex shrink-0" role="group" aria-label="Scenes">
            {stepButton(previousScene, 'previous')}
            {stepButton(nextScene, 'next')}
          </div>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="-mr-2 size-10"
          aria-label="Close scene"
          onClick={() => void close()}>
          <XIcon />
        </Button>
      </header>

      <div className="border-b border-border px-4 py-2 sm:px-6">
        <div
          className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
          role="group"
          aria-label="Scene sections">
          {tabs.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              variant="ghost"
              aria-pressed={tab === id}
              className="h-9 aria-pressed:bg-background aria-pressed:shadow-sm"
              onClick={() => setTab(id)}>
              {label}
              {id === 'takes' && sceneTakes.length > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {sceneTakes.length}
                </span>
              )}
            </Button>
          ))}
        </div>
      </div>

      {/* Stepping to another scene slides its content in from that side; the chrome stays put. */}
      <motion.div
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6"
        initial={enterFrom ? { opacity: 0, x: reduceMotion ? 0 : enterFrom * 8 } : false}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
        {tab === 'script' && (
          <>
            {draft.type === 'generated' && (
              <IssueList plan={primaryPlan} policy={readinessPolicy} actionFor={actionFor} />
            )}
            <Field label="Title">
              {(id) => (
                <Input
                  id={id}
                  value={draft.title}
                  placeholder="Riya meets Bulwark"
                  onChange={(event) => update({ title: event.target.value })}
                />
              )}
            </Field>
            <div
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
              role="group"
              aria-label="Scene type">
              {(['generated', 'insert'] as const).map((type) => (
                <Button
                  key={type}
                  type="button"
                  variant="ghost"
                  aria-pressed={draft.type === type}
                  className="h-9 aria-pressed:bg-background aria-pressed:shadow-sm"
                  onClick={() =>
                    update(
                      type === 'insert'
                        ? { type, insert: draft.insert ?? { layout: 'phone-screen' } }
                        : { type }
                    )
                  }>
                  {type === 'generated' ? 'AI video' : 'Insert'}
                </Button>
              ))}
            </div>

            {draft.type === 'insert' ? (
              <Group title="Insert">
                <p className="text-sm text-muted-foreground">
                  An insert shows one of your images exactly as designed, such as a news alert on a
                  phone screen. It is built at export and never sent to a model.
                </p>
                <Field label="Image">
                  {(id) => (
                    <Select
                      value={draft.insert?.assetId ?? NONE}
                      onValueChange={(assetId) =>
                        update({
                          insert: {
                            layout: 'phone-screen',
                            ...draft.insert,
                            assetId: assetId === NONE ? undefined : assetId,
                          },
                        })
                      }>
                      <SelectTrigger id={id}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Choose an image</SelectItem>
                        {world.assets
                          .filter(
                            ({ kind, blobKey, origin }) =>
                              kind === 'image' && blobKey && origin !== 'frame'
                          )
                          .map((asset) => (
                            <SelectItem key={asset.id} value={asset.id}>
                              {asset.name} v{asset.version}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label="Layout">
                  {(id) => (
                    <Select
                      value={draft.insert?.layout ?? 'phone-screen'}
                      onValueChange={(layout) =>
                        update({
                          insert: {
                            ...draft.insert,
                            layout: layout as 'phone-screen' | 'full-frame',
                          },
                        })
                      }>
                      <SelectTrigger id={id}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="phone-screen">On a phone screen, slow zoom</SelectItem>
                        <SelectItem value="full-frame">Full frame, slow zoom</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label="Sound" hint="Optional. Trimmed or padded to the scene length.">
                  {(id, hint) => (
                    <Select
                      value={draft.insert?.soundAssetId ?? NONE}
                      onValueChange={(soundAssetId) =>
                        update({
                          insert: {
                            layout: 'phone-screen',
                            ...draft.insert,
                            soundAssetId: soundAssetId === NONE ? undefined : soundAssetId,
                          },
                        })
                      }>
                      <SelectTrigger id={id} aria-describedby={hint}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Silent</SelectItem>
                        {world.assets
                          .filter(({ kind, blobKey }) => kind === 'audio' && blobKey)
                          .map((asset) => (
                            <SelectItem key={asset.id} value={asset.id}>
                              {asset.name} v{asset.version}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label="Duration">
                  {(id) => (
                    <Select
                      value={String(draft.durationSec)}
                      onValueChange={(value) => update({ durationSec: Number(value) })}>
                      <SelectTrigger id={id} className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[...new Set([2, 3, 4, 5, 6, 8, draft.durationSec])]
                          .filter((value) => value > 0)
                          .sort((a, b) => a - b)
                          .map((value) => (
                            <SelectItem key={value} value={String(value)}>
                              {value} seconds
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                {insertImage?.blobKey && (
                  <div className="flex flex-col items-center gap-2">
                    <InsertCanvas
                      key={previewSession}
                      imageBlobKey={insertImage.blobKey}
                      soundBlobKey={insertSound?.blobKey}
                      layout={draft.insert?.layout ?? 'phone-screen'}
                      durationSec={draft.durationSec}
                      aspectRatio={
                        draft.renderOverride?.aspectRatio ?? data.universe.defaults.aspectRatio
                      }
                      playing={previewSession > 0}
                      onEnded={() => setPreviewSession(0)}
                      className="max-h-[50dvh] w-auto max-w-full"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewSession(Date.now())}>
                      <PlayIcon />
                      Play preview
                    </Button>
                  </div>
                )}
              </Group>
            ) : (
              <>
                <Group
                  title="Cast"
                  action={
                    characters.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:h-10"
                        onClick={() => characterEditor.edit(newCharacter(data.universe.id), true)}>
                        <PlusIcon />
                        New character
                      </Button>
                    )
                  }>
                  {characters.length ? (
                    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
                      {characters.map((character) => {
                        const index = castIds.indexOf(character.id);
                        const member = draft.cast[index];
                        const look =
                          character.looks.find(({ id }) => id === member?.lookId) ??
                          character.looks[0];
                        return (
                          <li key={character.id} className="flex items-center gap-3 p-2.5">
                            <label className="flex min-w-0 flex-1 items-center gap-3">
                              <Checkbox
                                checked={index !== -1}
                                onCheckedChange={(value) =>
                                  toggleCast(character.id, value === true)
                                }
                              />
                              <AssetThumb
                                asset={assets.get(look?.referenceAssetIds[0] ?? '')}
                                className="w-9"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium">
                                  {character.name}
                                </span>
                                {index !== -1 && (
                                  <span className="block text-xs text-muted-foreground tabular-nums">
                                    Character {index + 1}
                                  </span>
                                )}
                              </span>
                            </label>
                            {index !== -1 && character.looks.length > 0 && (
                              <Select
                                value={member?.lookId}
                                onValueChange={(lookId) =>
                                  update({
                                    cast: draft.cast.map((entry) =>
                                      entry.characterId === character.id
                                        ? { ...entry, lookId }
                                        : entry
                                    ),
                                  })
                                }>
                                <SelectTrigger
                                  className="h-9 w-36 shrink-0 text-sm [&>span]:truncate"
                                  aria-label={`${character.name}'s look`}>
                                  <SelectValue placeholder="Look" />
                                </SelectTrigger>
                                <SelectContent>
                                  {character.looks.map((option) => (
                                    <SelectItem key={option.id} value={option.id}>
                                      {option.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-4">
                      <p className="text-sm text-muted-foreground">
                        This universe has no characters yet. Add one here and it joins the scene.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => characterEditor.edit(newCharacter(data.universe.id), true)}>
                        <PlusIcon />
                        New character
                      </Button>
                    </div>
                  )}
                </Group>

                <Field label="Location">
                  {(id) => (
                    <Select
                      value={draft.locationId ?? NONE}
                      onValueChange={(locationId) => {
                        if (locationId === NEW) {
                          locationEditor.edit(newLocation(data.universe.id), true);
                          return;
                        }
                        update({ locationId: locationId === NONE ? undefined : locationId });
                      }}>
                      <SelectTrigger id={id}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>No location</SelectItem>
                        {world.locations.map((location) => (
                          <SelectItem key={location.id} value={location.id}>
                            {location.name}
                          </SelectItem>
                        ))}
                        <SelectItem value={NEW}>
                          <span className="flex items-center gap-2">
                            <PlusIcon className="size-4" aria-hidden="true" />
                            New location
                          </span>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>

                <Field label="Action" hint="What happens on screen. Sent word for word.">
                  {(id, hint) => (
                    <Textarea
                      id={id}
                      aria-describedby={hint}
                      rows={4}
                      value={draft.action}
                      placeholder="Riya brakes hard on the bridge as a violet crack tears open in the sky."
                      onChange={(event) => update({ action: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Camera">
                  {(id) => (
                    <Textarea
                      id={id}
                      rows={2}
                      value={draft.camera}
                      placeholder="Low angle, slow push in."
                      onChange={(event) => update({ camera: event.target.value })}
                    />
                  )}
                </Field>

                <Group
                  title="Dialogue"
                  action={
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!speakers.length}
                      onClick={() => {
                        const [first] = speakers;
                        if (!first) return;
                        const [type, id] = first.value.split(':');
                        update({
                          dialogue: [
                            ...draft.dialogue,
                            {
                              id: crypto.randomUUID(),
                              speaker:
                                type === 'slot'
                                  ? { type: 'slot', slotId: id }
                                  : { type: 'character', characterId: id },
                              line: '',
                              delivery: '',
                            },
                          ],
                        });
                      }}>
                      <PlusIcon />
                      Add line
                    </Button>
                  }>
                  {draft.dialogue.length ? (
                    <ol className="flex flex-col gap-3">
                      {draft.dialogue.map((line, index) => {
                        const value =
                          line.speaker.type === 'slot'
                            ? `slot:${line.speaker.slotId}`
                            : `character:${line.speaker.characterId}`;
                        const known = speakers.some((option) => option.value === value);
                        const missingName =
                          line.speaker.type === 'character'
                            ? (world.characters.find(
                                ({ id }) =>
                                  id === (line.speaker as { characterId: string }).characterId
                              )?.name ?? 'Unknown')
                            : 'Unassigned';
                        return (
                          <li
                            key={line.id}
                            className="flex flex-col gap-2 rounded-xl border border-border p-3">
                            <div className="flex items-center gap-2">
                              <Select
                                value={value}
                                onValueChange={(next) => {
                                  const [type, id] = next.split(':');
                                  update({
                                    dialogue: draft.dialogue.map((entry) =>
                                      entry.id === line.id
                                        ? {
                                            ...entry,
                                            speaker:
                                              type === 'slot'
                                                ? { type: 'slot', slotId: id }
                                                : { type: 'character', characterId: id },
                                          }
                                        : entry
                                    ),
                                  });
                                }}>
                                <SelectTrigger
                                  className="h-9 flex-1 text-sm"
                                  aria-label={`Speaker of line ${index + 1}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {!known && (
                                    <SelectItem value={value}>
                                      {missingName} (not in scene)
                                    </SelectItem>
                                  )}
                                  {speakers.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>
                                      {option.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-9"
                                    aria-label={`Options for line ${index + 1}`}>
                                    <MoreHorizontalIcon />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {index > 0 && (
                                    <DropdownMenuItem onSelect={() => moveLine(index, index - 1)}>
                                      <ArrowUpIcon />
                                      Move up
                                    </DropdownMenuItem>
                                  )}
                                  {index < draft.dialogue.length - 1 && (
                                    <DropdownMenuItem onSelect={() => moveLine(index, index + 1)}>
                                      <ArrowDownIcon />
                                      Move down
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    onSelect={() =>
                                      update({
                                        dialogue: draft.dialogue.filter(({ id }) => id !== line.id),
                                      })
                                    }>
                                    <XIcon />
                                    Remove line
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                            <Textarea
                              rows={2}
                              aria-label={`Line ${index + 1}`}
                              value={line.line}
                              placeholder="What they say, in the dialogue language"
                              onChange={(event) =>
                                update({
                                  dialogue: draft.dialogue.map((entry) =>
                                    entry.id === line.id
                                      ? { ...entry, line: event.target.value }
                                      : entry
                                  ),
                                })
                              }
                            />
                            <Input
                              aria-label={`Delivery of line ${index + 1}`}
                              value={line.delivery}
                              placeholder="Delivery, such as slow and menacing"
                              onChange={(event) =>
                                update({
                                  dialogue: draft.dialogue.map((entry) =>
                                    entry.id === line.id
                                      ? { ...entry, delivery: event.target.value }
                                      : entry
                                  ),
                                })
                              }
                            />
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {speakers.length
                        ? 'No dialogue. Add a line for each speaker in order.'
                        : 'Add a character to the cast to give them lines.'}
                    </p>
                  )}
                </Group>

                <Field label="Sound" hint="Music, ambience and effects.">
                  {(id, hint) => (
                    <Textarea
                      id={id}
                      aria-describedby={hint}
                      rows={2}
                      value={draft.audioNotes}
                      onChange={(event) => update({ audioNotes: event.target.value })}
                    />
                  )}
                </Field>

                <Field label="Duration">
                  {(id) => (
                    <Select
                      value={String(draft.durationSec)}
                      onValueChange={(value) => update({ durationSec: Number(value) })}>
                      <SelectTrigger id={id} className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {durationOptions.map((value) => (
                          <SelectItem key={value} value={String(value)}>
                            {value} seconds
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>

                {startFrame ? (
                  <div className="flex items-center gap-3 rounded-lg border border-border p-2">
                    <AssetThumb asset={startFrame} className="aspect-video w-28" />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-medium">Start frame</p>
                      <p className="text-muted-foreground">
                        Draft and final renders start on this image.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="pointer-coarse:h-10"
                      onClick={clearStartFrame}>
                      Clear
                    </Button>
                  </div>
                ) : (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <FrameIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    To lock the opening shot, render a preview frame, then choose Use as start
                    frame.
                  </p>
                )}

                <label className="flex items-start gap-3 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={draft.chainFromPrevious}
                    onCheckedChange={(value) => update({ chainFromPrevious: value === true })}
                  />
                  <span>
                    <span className="font-medium">Continue from the previous scene</span>
                    <span className="block text-muted-foreground">
                      {startFrame
                        ? 'Previews only: the start frame decides how the video begins.'
                        : "Uses the last frame of the previous scene's approved take."}
                    </span>
                  </span>
                </label>
                {draft.chainFromPrevious && (
                  <fieldset className="-mt-3 ml-7 flex flex-col gap-2">
                    <legend className="sr-only">How to use the previous frame</legend>
                    {(
                      [
                        [
                          'reference',
                          'As a reference image',
                          'Keeps character references too. Recommended.',
                        ],
                        [
                          'exact',
                          'Start exactly on that frame',
                          'Sends only the frame; character references are not sent.',
                        ],
                      ] as const
                    ).map(([value, label, description]) => (
                      <label key={value} className="flex items-start gap-3 text-sm">
                        <input
                          type="radio"
                          name={`chain-start-${scene.id}`}
                          value={value}
                          checked={(draft.chainStart ?? 'reference') === value}
                          onChange={() =>
                            update({ chainStart: value === 'reference' ? undefined : value })
                          }
                          className="mt-1 size-4 accent-primary"
                        />
                        <span>
                          <span className="font-medium">{label}</span>
                          <span className="block text-muted-foreground">{description}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}

                <ReferencePicker
                  label="Extra references and props"
                  hint="Sent after the cast and location"
                  showPrimary={false}
                  assets={world.assets}
                  value={draft.assetIds}
                  onChange={(assetIds) => update({ assetIds })}
                  addAssets={movie.addAssets}
                  onGenerate={() =>
                    onGenerateReference((assetId) =>
                      update({ assetIds: [...draftRef.current.assetIds, assetId] })
                    )
                  }
                />

                <Collapsible>
                  <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-semibold tracking-tight focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <ChevronDownIcon
                      className="size-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                    Models and format for this scene
                    {draft.renderOverride && (
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        (changed)
                      </span>
                    )}
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-3 flex flex-col gap-4">
                    {(['draftModel', 'finalModel'] as const).map((key) => (
                      <div key={key} className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">
                          {key === 'draftModel' ? 'Draft model' : 'Final model'}
                        </span>
                        <ModelCombobox
                          models={pricedVideoModels}
                          value={draft.renderOverride?.[key] ?? data.universe.defaults[key] ?? ''}
                          placeholder="Universe default"
                          disabled={!videoModels.length}
                          className="w-full"
                          onValueChange={(model) =>
                            setOverride({
                              [key]: model === data.universe.defaults[key] ? undefined : model,
                            })
                          }
                        />
                      </div>
                    ))}
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Aspect ratio">
                        {(id) => (
                          <Select
                            value={draft.renderOverride?.aspectRatio ?? DEFAULT}
                            onValueChange={(value) =>
                              setOverride({ aspectRatio: value === DEFAULT ? undefined : value })
                            }>
                            <SelectTrigger id={id}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={DEFAULT}>
                                Default ({data.universe.defaults.aspectRatio})
                              </SelectItem>
                              {options.aspectRatios.map((value) => (
                                <SelectItem key={value} value={value}>
                                  {value}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </Field>
                      <Field label="Resolution">
                        {(id) => (
                          <Select
                            value={draft.renderOverride?.resolution ?? DEFAULT}
                            onValueChange={(value) =>
                              setOverride({ resolution: value === DEFAULT ? undefined : value })
                            }>
                            <SelectTrigger id={id}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={DEFAULT}>
                                Default ({data.universe.defaults.resolution})
                              </SelectItem>
                              {options.resolutions.map((value) => (
                                <SelectItem key={value} value={value}>
                                  {value}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </Field>
                    </div>
                    <Field label="Audio">
                      {(id) => (
                        <Select
                          value={
                            draft.renderOverride?.generateAudio === undefined
                              ? DEFAULT
                              : draft.renderOverride.generateAudio
                                ? 'on'
                                : 'off'
                          }
                          onValueChange={(value) =>
                            setOverride({
                              generateAudio: value === DEFAULT ? undefined : value === 'on',
                            })
                          }>
                          <SelectTrigger id={id} className="w-56">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={DEFAULT}>
                              Default ({data.universe.defaults.generateAudio ? 'on' : 'off'})
                            </SelectItem>
                            <SelectItem value="on">On</SelectItem>
                            <SelectItem value="off">Off</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                    {draft.renderOverride && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="self-start"
                        onClick={() => update({ renderOverride: undefined })}>
                        Use universe defaults
                      </Button>
                    )}
                  </CollapsibleContent>
                </Collapsible>

                {story.canonMode === 'current' && activeCanon.length > 0 && (
                  <Collapsible>
                    <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-semibold tracking-tight focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                      <ChevronDownIcon
                        className="size-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                      Canon ({activeCanon.length})
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-2">
                      <p className="mb-2 text-xs text-muted-foreground">
                        For reference while you write. Never sent to the video model.
                      </p>
                      <ul className="flex flex-col gap-1.5 text-sm">
                        {activeCanon.map((fact) => (
                          <li key={fact.id} className="rounded-lg bg-muted/60 px-3 py-2">
                            {fact.text}
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </>
            )}
          </>
        )}

        {tab === 'prompt' && (
          <>
            <div
              className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
              role="group"
              aria-label="Which render">
              {(['preview', 'draft', 'final'] as const).map((tier) => (
                <Button
                  key={tier}
                  type="button"
                  variant="ghost"
                  aria-pressed={promptTier === tier}
                  className="h-9 aria-pressed:bg-background aria-pressed:shadow-sm"
                  onClick={() => setPromptTier(tier)}>
                  {tier === 'preview' ? 'Preview' : tierLabels[tier]}
                </Button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground tabular-nums">
              {promptPlan.settings.model ?? 'No model chosen'} -{' '}
              {formatEstimate(promptPlan.estimate)}
            </p>
            <Group
              title={
                promptPlan.references[0]?.role === 'first-frame'
                  ? 'Start frame - the video begins on this exact image'
                  : promptPlan.references.length
                    ? 'Reference images, in the order sent'
                    : 'No reference images'
              }>
              {promptPlan.references.length > 0 && (
                <ol className="flex flex-wrap gap-2">
                  {promptPlan.references.map((reference, index) => (
                    <li key={reference.assetId} className="relative w-16">
                      <AssetThumb asset={assets.get(reference.assetId)} className="w-16" />
                      <span className="absolute top-1 left-1 rounded bg-background/85 px-1 text-[10px] font-semibold tabular-nums">
                        {index + 1}
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                        {assets.get(reference.assetId)?.name}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {promptPlan.dropped.length > 0 && (
                <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                  <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  Left out by the model's limit:{' '}
                  {promptPlan.dropped
                    .map(({ assetId }) => assets.get(assetId)?.name ?? 'an image')
                    .join(', ')}
                </p>
              )}
            </Group>
            <Group
              title={
                draft.promptOverride !== undefined
                  ? 'Your prompt (sent exactly)'
                  : 'Prompt (assembled, read only)'
              }
              action={
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={draft.promptOverride !== undefined}
                    onCheckedChange={(value) =>
                      update({ promptOverride: value === true ? promptPlan.prompt : undefined })
                    }
                  />
                  Write my own
                </label>
              }>
              {draft.promptOverride !== undefined ? (
                <Textarea
                  aria-label="Your prompt"
                  rows={14}
                  className="font-mono text-xs leading-relaxed"
                  value={draft.promptOverride}
                  onChange={(event) => update({ promptOverride: event.target.value })}
                />
              ) : (
                <pre className="overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                  {promptPlan.prompt}
                </pre>
              )}
              <p className="text-xs text-muted-foreground tabular-nums">
                {promptPlan.prompt.length.toLocaleString()} of 4,000 characters
              </p>
            </Group>
          </>
        )}

        {tab === 'takes' && (
          <>
            {compare.length === 2 && (
              <Button
                type="button"
                variant="secondary"
                className="sticky top-0 z-10 shadow-sm"
                onClick={() => {
                  const pair = compare.flatMap((id) => sceneTakes.filter((take) => take.id === id));
                  if (pair.length === 2) onCompare([pair[0], pair[1]]);
                }}>
                Compare 2 takes side by side
              </Button>
            )}
            {sceneTakes.length ? (
              <ul className="flex flex-col gap-4">
                {sceneTakes.map((take) => (
                  <li key={take.id}>
                    <TakeCard
                      take={take}
                      isApproved={take.id === scene.approvedTakeId}
                      isStartFrame={
                        take.tier === 'preview' &&
                        Boolean(take.mediaBlobKey) &&
                        take.mediaBlobKey === startFrame?.blobKey
                      }
                      runState={getRenderState(take.id)}
                      assets={assets}
                      isCompareSelected={compare.includes(take.id)}
                      onCompareChange={(selected) =>
                        setCompare((current) =>
                          selected
                            ? [...current.filter((id) => id !== take.id), take.id].slice(-2)
                            : current.filter((id) => id !== take.id)
                        )
                      }
                      actions={sceneTakeActions}
                      characters={data.world.characters}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No takes yet. Try a preview frame first: it costs a few cents and shows the framing.
              </p>
            )}
            {isApproved && nextScene && (
              <Button
                type="button"
                variant="outline"
                className="h-11 justify-between sm:h-10"
                onClick={() => void openScene(nextScene)}>
                <span className="truncate">
                  Next: {nextScene.number}. {nextScene.title || 'Untitled scene'}
                </span>
                <ChevronRightIcon />
              </Button>
            )}
          </>
        )}
      </motion.div>

      {draft.type === 'generated' && (
        <footer className="flex flex-col gap-2 border-t border-border bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-6">
          {blockingIssue && primaryGate === 'blocked' && (
            <div className="flex items-center gap-2">
              <p className="line-clamp-2 flex-1 text-xs text-muted-foreground">
                {blockingIssue.message}
              </p>
              {blockingAction && <IssueActionButton action={blockingAction} />}
            </div>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1 flex-col gap-0 px-2 leading-tight sm:h-10"
              disabled={gateFor(plans.preview) !== 'ready'}
              onClick={() => void render('preview')}>
              <span>Preview frame</span>
              <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                {formatEstimate(plans.preview.estimate)}
              </span>
            </Button>
            <Button
              type="button"
              className="h-11 flex-[1.4] flex-col gap-0 px-2 leading-tight sm:h-10"
              disabled={primaryGate === 'blocked'}
              onClick={() => void render(primaryTier)}>
              <span>{primaryGate === 'override' ? 'Render anyway' : `Render ${primaryTier}`}</span>
              <span className="text-[11px] font-normal opacity-80 tabular-nums">
                {formatEstimate(primaryPlan.estimate)}
              </span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-11 w-11 shrink-0 sm:h-10 sm:w-10"
                  aria-label="More render options">
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top">
                <DropdownMenuItem
                  disabled={gateFor(plans[secondaryTier]) === 'blocked'}
                  onSelect={() => void render(secondaryTier)}>
                  Render {secondaryTier} - {formatEstimate(plans[secondaryTier].estimate)}
                </DropdownMenuItem>
                {canDecideForMe && (
                  <DropdownMenuItem onSelect={() => void render(primaryTier, true)}>
                    <SparklesIcon />
                    Decide for me: render {primaryTier} with open issues
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </footer>
      )}

      {locationEditor.item && (
        <LocationSheet
          key={locationEditor.session}
          open={locationEditor.open}
          location={locationEditor.item}
          isNew
          data={data}
          movie={movie}
          onClose={locationEditor.close}
          onSaved={(location) => update({ locationId: location.id })}
        />
      )}
      {characterEditor.item && (
        <CharacterSheet
          key={characterEditor.session}
          open={characterEditor.open}
          character={characterEditor.item}
          isNew
          data={data}
          movie={movie}
          onClose={characterEditor.close}
          onSaved={addCharacter}
        />
      )}
    </>
  );
};

export default SceneEditor;
