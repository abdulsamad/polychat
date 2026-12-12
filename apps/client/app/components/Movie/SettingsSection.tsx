import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useLocation } from 'react-router';
import { ChevronDownIcon, KeyRoundIcon, LoaderCircleIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import {
  applyAiLevel,
  DEFAULT_MOVIE_NEGATIVES,
  languages,
  matchAiLevel,
  movieAiFeatures,
  type MovieAiFeature,
  type MovieAiLevel,
  type MovieAiSettings,
  type MovieUniverse,
  type supportedLanguagesType,
} from 'utils';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useOpenOpenRouterKey } from '@/hooks/useOpenRouterKey';
import type { MovieUniverseData, MovieUniverseState } from '@/hooks/useMovieUniverse';
import { getVideoSettingOptions } from '@/utils/video-settings';
import { withVideoPrices } from '@/utils/movie-models';
import { ModelCombobox } from '@/components/ModelCombobox';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ChoiceCards, Field, reportMovieError, SectionHeader, type ChoiceOption } from './shared';

const levelOptions: ChoiceOption<MovieAiLevel>[] = [
  {
    value: 'manual',
    label: 'Manual',
    description:
      'AI runs only when you click. Vague requests get questions first. Problems block renders. Every call asks you to confirm its cost.',
  },
  {
    value: 'assisted',
    label: 'Assisted',
    description:
      'AI asks only about blocking gaps and fills small ones, showing what it chose. Problems warn. Assists under your limit skip the confirm.',
  },
  {
    value: 'autopilot',
    label: 'Autopilot',
    description:
      'AI fills every gap and runs enabled assists on its own, then summarises its choices. Calls under your limit skip the confirm.',
  },
];

const featureLabels: Record<MovieAiFeature, string> = {
  scriptDraft: 'Script draft from a logline',
  sceneSplit: 'Split a story into scenes',
  canonSuggest: 'Suggest canon and arc updates',
  consistencyCheck: 'Check takes for consistency',
};

const SettingsGroup = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) => (
  <section className="grid gap-5 border-t border-border pt-6 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-10">
    <div>
      <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
    </div>
    <div className="flex min-w-0 flex-col gap-5">{children}</div>
  </section>
);

const OptionSelect = <T extends string>({
  id,
  value,
  options,
  onChange,
  label,
}: {
  id?: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
  label?: string;
}) => (
  <Select value={value} onValueChange={(next) => onChange(next as T)}>
    <SelectTrigger id={id} aria-label={label}>
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      {options.map(([optionValue, optionLabel]) => (
        <SelectItem key={optionValue} value={optionValue}>
          {optionLabel}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

/** A number typed as text so partial input like "0." is not rejected while typing. */
const NumberField = ({
  label,
  hint,
  value,
  onChange,
  min = 0,
  prefix,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  prefix?: string;
}) => {
  const parsed = Number(value);
  const invalid = value.trim() === '' || !Number.isFinite(parsed) || parsed < min;
  return (
    <Field label={label} hint={invalid ? `Enter a number of at least ${min}.` : hint}>
      {(id, hintId) => (
        <div className="relative">
          {prefix && (
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
              {prefix}
            </span>
          )}
          <Input
            id={id}
            inputMode="decimal"
            aria-describedby={hintId}
            aria-invalid={invalid}
            className={prefix ? 'pl-7 tabular-nums' : 'tabular-nums'}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      )}
    </Field>
  );
};

const toText = (universe: MovieUniverse) => ({
  autoConfirmLimit: String(universe.ai.autoConfirmLimit),
  minActionWords: String(universe.readinessConfig.minActionWords),
  wordsPerSecond: String(universe.readinessConfig.wordsPerSecond),
  speakerChangePauseSec: String(universe.readinessConfig.speakerChangePauseSec),
});

const SettingsSection = ({
  data,
  movie,
  videoModels,
  imageModels,
  textModels,
  hasVideoKey,
}: {
  data: MovieUniverseData;
  movie: MovieUniverseState;
  videoModels: readonly ModelOption[];
  imageModels: readonly ModelOption[];
  /** OpenRouter chat models for AI assists. */
  textModels: readonly ModelOption[];
  hasVideoKey: boolean;
}) => {
  const [draft, setDraft] = useState(data.universe);
  const [numbers, setNumbers] = useState(() => toText(data.universe));
  const [saving, setSaving] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const openKeySettings = useOpenOpenRouterKey();
  const { hash } = useLocation();
  const renderingRef = useRef<HTMLDivElement>(null);
  const draftModelLabel = useId();
  const finalModelLabel = useId();
  const imageModelLabel = useId();
  const textModelLabel = useId();
  const visionModelLabel = useId();
  const visionModels = textModels.filter(({ supportsVision }) => supportsVision);

  /** updatedAt changes on every save, so it never counts as an edit. */
  const comparable = (universe: MovieUniverse) => JSON.stringify({ ...universe, updatedAt: 0 });
  const storedKey = comparable(data.universe);
  const parsedNumbers = {
    autoConfirmLimit: Number(numbers.autoConfirmLimit),
    minActionWords: Number(numbers.minActionWords),
    wordsPerSecond: Number(numbers.wordsPerSecond),
    speakerChangePauseSec: Number(numbers.speakerChangePauseSec),
  };
  const numbersValid =
    Object.values(numbers).every((value) => value.trim() !== '') &&
    Object.values(parsedNumbers).every((value) => Number.isFinite(value) && value >= 0) &&
    parsedNumbers.wordsPerSecond > 0;
  const next: MovieUniverse = {
    ...draft,
    ai: { ...draft.ai, autoConfirmLimit: parsedNumbers.autoConfirmLimit },
    readinessConfig: {
      minActionWords: Math.round(parsedNumbers.minActionWords),
      wordsPerSecond: parsedNumbers.wordsPerSecond,
      speakerChangePauseSec: parsedNumbers.speakerChangePauseSec,
    },
  };
  const dirty =
    comparable(draft) !== storedKey ||
    JSON.stringify(numbers) !== JSON.stringify(toText(data.universe));
  const canSave = dirty && numbersValid && Boolean(next.name.trim());

  // Follow saves made elsewhere while there are no local edits. Runs only when the stored copy changes.
  useEffect(() => {
    if (!dirty) {
      setDraft(data.universe);
      setNumbers(toText(data.universe));
    }
  }, [storedKey]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname
  );

  const updateAi = (fields: Partial<MovieAiSettings>) =>
    setDraft({ ...draft, ai: { ...draft.ai, ...fields } });
  const updateDefaults = (fields: Partial<MovieUniverse['defaults']>) =>
    setDraft({ ...draft, defaults: { ...draft.defaults, ...fields } });
  const matchedLevel = matchAiLevel(draft.ai);
  const capabilities = videoModels.find(
    ({ name }) => name === (draft.defaults.draftModel ?? draft.defaults.finalModel)
  )?.videoCapabilities;
  const videoOptions = getVideoSettingOptions(capabilities);
  const pricedVideoModels = useMemo(
    () =>
      withVideoPrices(videoModels, {
        resolution: draft.defaults.resolution,
        generateAudio: draft.defaults.generateAudio,
      }),
    [draft.defaults.generateAudio, draft.defaults.resolution, videoModels]
  );

  // A render blocker's "Choose model" lands here, on the Rendering group. scrollIntoView would
  // also scroll the app shell, so only the page's own scroller moves.
  useEffect(() => {
    const anchor = renderingRef.current;
    const scroller = anchor?.closest<HTMLElement>('.overflow-y-auto');
    if (hash !== '#rendering' || !anchor || !scroller) return;
    const margin = parseFloat(getComputedStyle(anchor).scrollMarginTop) || 0;
    scroller.scrollTop +=
      anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
  }, [hash]);
  const withCurrent = (values: readonly string[], current: string) =>
    values.includes(current) ? values : [current, ...values];

  const save = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      const saved = await movie.saveUniverse({ ...next, name: next.name.trim() });
      setDraft(saved.universe);
      setNumbers(toText(saved.universe));
    } catch (error) {
      reportMovieError(error, 'Could not save the settings');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setDraft(data.universe);
    setNumbers(toText(data.universe));
  };

  return (
    <form
      className="flex flex-col gap-6 pb-24"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}>
      <SectionHeader
        title="Settings"
        description="Defaults for every story in this universe. A story can override the AI settings."
      />

      <SettingsGroup title="Universe" description="The look and language every scene starts from.">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                required
              />
            )}
          </Field>
          <Field label="Dialogue language">
            {(id) => (
              <Select
                value={draft.language}
                onValueChange={(language) =>
                  setDraft({ ...draft, language: language as supportedLanguagesType })
                }>
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {languages.map(({ code, text }) => (
                    <SelectItem key={code} value={code}>
                      {text}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <Field label="Description">
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          )}
        </Field>
        <Field label="Style" hint="Global look and tone, sent first with every scene.">
          {(id, hint) => (
            <Textarea
              id={id}
              aria-describedby={hint}
              rows={3}
              value={draft.styleBlock}
              placeholder="Stylized 3D animated superhero film, bold comic-book colors, cinematic lighting."
              onChange={(event) => setDraft({ ...draft, styleBlock: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="Always avoid"
          hint={
            draft.negativesLine === DEFAULT_MOVIE_NEGATIVES ? (
              'Sent last with every scene.'
            ) : (
              <>
                Sent last with every scene.{' '}
                <button
                  type="button"
                  className="font-medium text-foreground underline underline-offset-2"
                  onClick={() => setDraft({ ...draft, negativesLine: DEFAULT_MOVIE_NEGATIVES })}>
                  Reset to default
                </button>
              </>
            )
          }>
          {(id, hint) => (
            <Textarea
              id={id}
              aria-describedby={hint}
              rows={2}
              value={draft.negativesLine}
              onChange={(event) => setDraft({ ...draft, negativesLine: event.target.value })}
            />
          )}
        </Field>
      </SettingsGroup>

      <div ref={renderingRef} id="rendering" className="-mt-6 scroll-mt-16" />
      <SettingsGroup
        title="Rendering"
        description="Drafts use a cheaper model to find the shot; finals use a stronger one. Prices are per second at the resolution and audio below. Scenes can override these.">
        {!hasVideoKey && (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground">
              Video models are listed once your OpenRouter key is added.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-10 sm:h-8"
              onClick={openKeySettings}>
              <KeyRoundIcon />
              Add key
            </Button>
          </div>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          {(
            [
              ['draftModel', 'Draft model', draftModelLabel],
              ['finalModel', 'Final model', finalModelLabel],
            ] as const
          ).map(([key, label, labelId]) => (
            <div
              key={key}
              className="flex min-w-0 flex-col gap-1.5"
              role="group"
              aria-labelledby={labelId}>
              <span id={labelId} className="text-sm font-medium">
                {label}
              </span>
              <ModelCombobox
                models={pricedVideoModels}
                value={draft.defaults[key] ?? ''}
                placeholder="Choose a video model"
                disabled={!videoModels.length}
                className="w-full"
                onValueChange={(model) => updateDefaults({ [key]: model })}
              />
            </div>
          ))}
        </div>
        <div
          className="flex min-w-0 flex-col gap-1.5"
          role="group"
          aria-labelledby={imageModelLabel}>
          <span id={imageModelLabel} className="text-sm font-medium">
            Preview and reference image model
          </span>
          <ModelCombobox
            models={imageModels}
            value={draft.defaults.imageModel ?? ''}
            placeholder="Choose an image model"
            disabled={!imageModels.length}
            className="w-full"
            onValueChange={(model) => updateDefaults({ imageModel: model })}
          />
          <p className="text-xs text-muted-foreground">
            Draws preview frames, which cost cents and show the framing before you pay for video.
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Aspect ratio">
            {(id) => (
              <OptionSelect
                id={id}
                value={draft.defaults.aspectRatio}
                options={withCurrent(videoOptions.aspectRatios, draft.defaults.aspectRatio).map(
                  (value) => [value, value]
                )}
                onChange={(aspectRatio) => updateDefaults({ aspectRatio })}
              />
            )}
          </Field>
          <Field label="Resolution">
            {(id) => (
              <OptionSelect
                id={id}
                value={draft.defaults.resolution}
                options={withCurrent(videoOptions.resolutions, draft.defaults.resolution).map(
                  (value) => [value, value]
                )}
                onChange={(resolution) => updateDefaults({ resolution })}
              />
            )}
          </Field>
        </div>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={draft.defaults.generateAudio}
            onCheckedChange={(value) => updateDefaults({ generateAudio: value === true })}
          />
          <span>
            <span className="font-medium">Generate audio</span>
            <span className="block text-muted-foreground">
              Dialogue and sound need a model that supports audio.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={draft.requireDraftBeforeFinal}
            onCheckedChange={(value) =>
              setDraft({ ...draft, requireDraftBeforeFinal: value === true })
            }
          />
          <span>
            <span className="font-medium">Approve a draft before a final render</span>
            <span className="block text-muted-foreground">
              Pay for the expensive render only once a cheap draft looks right.
            </span>
          </span>
        </label>
      </SettingsGroup>

      <SettingsGroup
        title="AI help"
        description="How much the AI does for you. Budgets and technical limits apply at every level.">
        <ChoiceCards
          legend="AI level"
          name="ai-level"
          value={matchedLevel === 'custom' ? null : matchedLevel}
          options={levelOptions}
          onChange={(level) => setDraft({ ...draft, ai: applyAiLevel(draft.ai, level) })}
        />
        {matchedLevel === 'custom' && (
          <p className="text-sm text-muted-foreground">
            Custom: fine-tuned from{' '}
            {levelOptions.find(({ value }) => value === draft.ai.aiLevel)?.label}. Pick a level to
            reset the advanced settings.
          </p>
        )}
        <NumberField
          label="Auto-confirm limit"
          prefix="$"
          hint="Calls the level allows to skip the confirm click must cost at most this. 0 means you always confirm."
          value={numbers.autoConfirmLimit}
          onChange={(autoConfirmLimit) => setNumbers({ ...numbers, autoConfirmLimit })}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <div
            className="flex min-w-0 flex-col gap-1.5"
            role="group"
            aria-labelledby={textModelLabel}>
            <span id={textModelLabel} className="text-sm font-medium">
              Writing model
            </span>
            <ModelCombobox
              models={textModels}
              value={draft.ai.textModel ?? ''}
              placeholder="Choose a chat model"
              disabled={!textModels.length}
              className="w-full"
              onValueChange={(model) => updateAi({ textModel: model })}
            />
            <p className="text-xs text-muted-foreground">
              Drafts scripts, splits them into scenes and suggests canon updates.
            </p>
          </div>
          <div
            className="flex min-w-0 flex-col gap-1.5"
            role="group"
            aria-labelledby={visionModelLabel}>
            <span id={visionModelLabel} className="text-sm font-medium">
              Checking model
            </span>
            <ModelCombobox
              models={visionModels}
              value={draft.ai.visionModel ?? ''}
              placeholder="Choose a model that reads images"
              disabled={!visionModels.length}
              className="w-full"
              onValueChange={(model) => updateAi({ visionModel: model })}
            />
            <p className="text-xs text-muted-foreground">
              Compares finished takes with each character's reference image.
            </p>
          </div>
        </div>
        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="-ml-3 self-start">
              <ChevronDownIcon
                className="transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none data-[open=true]:rotate-180"
                data-open={advancedOpen}
              />
              Advanced
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="flex flex-col gap-5 pt-3">
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[30rem] text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Assist
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Runs
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Creativity
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {movieAiFeatures.map((feature) => (
                      <tr key={feature}>
                        <th scope="row" className="px-3 py-2 text-left font-normal">
                          {featureLabels[feature]}
                        </th>
                        <td className="px-3 py-2">
                          <OptionSelect
                            label={`${featureLabels[feature]} runs`}
                            value={draft.ai.aiAssist[feature]}
                            options={[
                              ['manual', 'On click'],
                              ['auto', 'Automatically'],
                            ]}
                            onChange={(mode) =>
                              updateAi({ aiAssist: { ...draft.ai.aiAssist, [feature]: mode } })
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <OptionSelect
                            label={`${featureLabels[feature]} creativity`}
                            value={draft.ai.creativity[feature]}
                            options={[
                              ['precise', 'Precise'],
                              ['balanced', 'Balanced'],
                              ['creative', 'Creative'],
                            ]}
                            onChange={(creativity) =>
                              updateAi({
                                creativity: { ...draft.ai.creativity, [feature]: creativity },
                              })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Vague requests">
                  {(id) => (
                    <OptionSelect
                      id={id}
                      value={draft.ai.clarify}
                      options={[
                        ['ask', 'Ask clarifying questions'],
                        ['blocking-only', 'Ask only about blocking gaps'],
                        ['fill', 'Fill every gap and summarise'],
                      ]}
                      onChange={(clarify) => updateAi({ clarify })}
                    />
                  )}
                </Field>
                <Field label="Readiness problems">
                  {(id) => (
                    <OptionSelect
                      id={id}
                      value={draft.ai.readiness}
                      options={[
                        ['block', 'Block rendering'],
                        ['warn', 'Warn, allow override'],
                      ]}
                      onChange={(readiness) => updateAi({ readiness })}
                    />
                  )}
                </Field>
                <Field label="Spend confirmation">
                  {(id) => (
                    <OptionSelect
                      id={id}
                      value={draft.ai.spend}
                      options={[
                        ['confirm-all', 'Confirm every call'],
                        ['auto-assists-under-limit', 'Skip for assists under the limit'],
                        ['auto-all-under-limit', 'Skip for any call under the limit'],
                      ]}
                      onChange={(spend) => updateAi({ spend })}
                    />
                  )}
                </Field>
                <Field label="Video seed" hint="Some models ignore the seed.">
                  {(id, hint) => (
                    <Select
                      value={draft.ai.seedMode}
                      onValueChange={(seedMode) =>
                        updateAi({ seedMode: seedMode as MovieAiSettings['seedMode'] })
                      }>
                      <SelectTrigger id={id} aria-describedby={hint}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="locked">
                          Locked: a retake changes only your edits
                        </SelectItem>
                        <SelectItem value="new">New: a fresh seed for every take</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </SettingsGroup>

      <SettingsGroup title="Readiness checks" description="Free checks that run before any render.">
        <div className="grid gap-5 sm:grid-cols-3">
          <NumberField
            label="Minimum action words"
            value={numbers.minActionWords}
            onChange={(minActionWords) => setNumbers({ ...numbers, minActionWords })}
          />
          <NumberField
            label="Words per second"
            hint="Speaking rate used to check dialogue fits the clip."
            value={numbers.wordsPerSecond}
            min={0.1}
            onChange={(wordsPerSecond) => setNumbers({ ...numbers, wordsPerSecond })}
          />
          <NumberField
            label="Pause per speaker change"
            hint="Seconds."
            value={numbers.speakerChangePauseSec}
            onChange={(speakerChangePauseSec) => setNumbers({ ...numbers, speakerChangePauseSec })}
          />
        </div>
      </SettingsGroup>

      <AnimatePresence>
        {dirty && (
          <motion.div
            key="save-bar"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(8px)' }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0px)' }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(8px)' }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="sticky bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-10 flex items-center justify-between gap-3 rounded-xl border border-border bg-background/90 p-3 pl-4 shadow-lg backdrop-blur-md supports-[backdrop-filter]:bg-background/75">
            <span className="text-sm font-medium" role="status">
              {numbersValid ? 'Unsaved changes' : 'Fix the highlighted numbers to save'}
            </span>
            <span className="flex gap-2">
              <Button type="button" variant="ghost" onClick={discard}>
                Discard
              </Button>
              <Button type="submit" disabled={!canSave || saving}>
                {saving && <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />}
                Save
              </Button>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <AlertDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => !open && blocker.reset?.()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your settings changes have not been saved and will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Stay</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => blocker.proceed?.()}>
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
};

export default SettingsSection;
